import { NextResponse } from 'next/server';
import {
  GIWA_SEPOLIA_RPC_URL,
  decodeAbiString,
  decodeAddress,
  decodeUint256,
  encodeCurveRead,
  encodeDecimals,
  encodeName,
  encodeSymbol,
} from '@/lib/ammora-onchain-encoder';
import type { DiscoveredLaunch } from '@/lib/discover-giwa-launches';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const LAUNCH_FACTORY_ADDRESS = '0x35353a2Dab7426EcCAe6f5FB267702a542ab68fA';
/**
 * Official verified Keccak-256 topic0 for:
 * LaunchCreated(address indexed token, address indexed curve, address indexed creator,
 *               uint256 configId, bytes32 configHash, uint16 protocolVersion, string metadataURI)
 */
const LAUNCH_CREATED_TOPIC0 =
  '0x0d8c51804d67b6aa256e855176d3b6f5d0cc3657138b63947cc9eb5a1908d00a';
const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000';
const LIBERTY_CONFIG_ID = (process.env.NEXT_PUBLIC_AMMORA_CONFIG_ID || '288').trim();

const CACHE_TTL_MS = 20_000;
const SCAN_BLOCKS = 30_000n;
const PRIMARY_CHUNK = 10_000n;
const FALLBACK_CHUNK = 2_500n;
const MAX_CURVES = 80;
const VERIFY_CONCURRENCY = 6;
const RPC_TIMEOUT_MS = 8_000;
const SCAN_BUDGET_MS = 12_000;

interface CachedResponse {
  fetchedAt: number;
  launches: DiscoveredLaunch[];
  libertyCount: number;
}

interface RawLog {
  topics?: ReadonlyArray<string>;
  data?: string;
  blockNumber?: string;
}

interface ParsedCandidate {
  addr: `0x${string}`;
  blockNumber: number;
  creator?: string;
  configId?: string;
}

let cachedPayload: CachedResponse | null = null;
let cachedAt = 0;
let inFlightRefresh: Promise<CachedResponse> | null = null;

function toHexBlock(n: bigint): `0x${string}` {
  return `0x${n.toString(16)}` as `0x${string}`;
}

function topicToAddress(topic: string | undefined): `0x${string}` | null {
  if (!topic || !/^0x0{24}[0-9a-fA-F]{40}$/i.test(topic)) return null;
  return `0x${topic.slice(26).toLowerCase()}` as `0x${string}`;
}

function parseLaunchCreatedLog(log: RawLog, factoryLower: string): ParsedCandidate | null {
  const topics = log.topics;
  if (!topics || topics.length < 4) return null;
  const topic0 = topics[0];
  if (!topic0 || topic0.toLowerCase() !== LAUNCH_CREATED_TOPIC0) return null;

  const curveAddr = topicToAddress(topics[2]);
  if (!curveAddr || curveAddr === ZERO_ADDRESS || curveAddr === factoryLower) return null;

  const creatorAddr = topicToAddress(topics[3]);
  const creator = creatorAddr && creatorAddr !== ZERO_ADDRESS ? creatorAddr : undefined;

  let configId: string | undefined;
  const data = log.data ?? '';
  if (data.startsWith('0x') && data.length >= 66) {
    const word0 = data.slice(2, 66);
    if (/^[0-9a-fA-F]{64}$/.test(word0)) {
      try {
        configId = BigInt(`0x${word0}`).toString(10);
      } catch {
        configId = undefined;
      }
    }
  }

  const bn = log.blockNumber ? Number.parseInt(log.blockNumber, 16) : 0;
  return {
    addr: curveAddr,
    blockNumber: Number.isFinite(bn) ? bn : 0,
    creator,
    configId,
  };
}

async function rpcPost<T>(method: string, params: unknown[], rpcUrl: string): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), RPC_TIMEOUT_MS);
  try {
    const res = await fetch(rpcUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      signal: controller.signal,
      cache: 'no-store',
    });
    if (!res.ok) throw new Error(`RPC HTTP ${res.status}`);
    const json = (await res.json()) as { result?: T; error?: { message?: string } };
    if (json.error) throw new Error(json.error.message || 'RPC error');
    return json.result as T;
  } finally {
    clearTimeout(timer);
  }
}

async function batchEthCalls(
  calls: ReadonlyArray<{ to: `0x${string}`; data: `0x${string}` }>,
  rpcUrl: string,
): Promise<Array<`0x${string}` | null>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), RPC_TIMEOUT_MS);
  try {
    const payload = calls.map((c, idx) => ({
      jsonrpc: '2.0',
      id: idx + 1,
      method: 'eth_call',
      params: [{ to: c.to, data: c.data }, 'latest'],
    }));
    const res = await fetch(rpcUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
      cache: 'no-store',
    });
    if (!res.ok) return calls.map(() => null);
    const json = (await res.json()) as unknown;
    if (!Array.isArray(json)) return calls.map(() => null);
    const byId = new Map<number, `0x${string}` | null>();
    for (const item of json) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as { id?: number; result?: string; error?: unknown };
      if (typeof rec.id === 'number') {
        byId.set(
          rec.id,
          !rec.error && typeof rec.result === 'string' && rec.result.startsWith('0x')
            ? (rec.result as `0x${string}`)
            : null,
        );
      }
    }
    return calls.map((_, idx) => byId.get(idx + 1) ?? null);
  } catch {
    return calls.map(() => null);
  } finally {
    clearTimeout(timer);
  }
}

async function fetchLogsChunk(
  fromBlock: bigint,
  toBlock: bigint,
  rpcUrl: string,
): Promise<RawLog[]> {
  try {
    const logs = await rpcPost<RawLog[]>(
      'eth_getLogs',
      [
        {
          address: LAUNCH_FACTORY_ADDRESS,
          topics: [LAUNCH_CREATED_TOPIC0],
          fromBlock: toHexBlock(fromBlock),
          toBlock: toHexBlock(toBlock),
        },
      ],
      rpcUrl,
    );
    return Array.isArray(logs) ? logs : [];
  } catch {
    const out: RawLog[] = [];
    let cursor = toBlock;
    while (cursor >= fromBlock) {
      const subFrom = cursor >= FALLBACK_CHUNK ? cursor - FALLBACK_CHUNK + 1n : 0n;
      const bounded = subFrom < fromBlock ? fromBlock : subFrom;
      try {
        const sub = await rpcPost<RawLog[]>(
          'eth_getLogs',
          [
            {
              address: LAUNCH_FACTORY_ADDRESS,
              topics: [LAUNCH_CREATED_TOPIC0],
              fromBlock: toHexBlock(bounded),
              toBlock: toHexBlock(cursor),
            },
          ],
          rpcUrl,
        );
        if (Array.isArray(sub)) out.push(...sub);
      } catch {
        // skip failing sub-chunk cleanly
      }
      if (bounded === 0n) break;
      cursor = bounded - 1n;
    }
    return out;
  }
}

async function verifyCurve(cand: ParsedCandidate, rpcUrl: string): Promise<DiscoveredLaunch | null> {
  const curveRes = await batchEthCalls(
    [
      { to: cand.addr, data: encodeCurveRead('status') },
      { to: cand.addr, data: encodeCurveRead('baseToken') },
      { to: cand.addr, data: encodeCurveRead('quoteReserve') },
      { to: cand.addr, data: encodeCurveRead('migrationQuoteThreshold') },
    ],
    rpcUrl,
  );
  const statusHex = curveRes[0] ?? null;
  if (!statusHex || statusHex === '0x') return null;
  const status = Number(decodeUint256(statusHex));
  if (!(status === 1 || status === 2 || status === 3)) return null;

  const baseTokenHex = curveRes[1] ?? null;
  if (!baseTokenHex || baseTokenHex === '0x') return null;
  const tokenAddress = decodeAddress(baseTokenHex);
  if (tokenAddress.toLowerCase() === ZERO_ADDRESS) return null;

  const quoteResHex = curveRes[2] ?? ('0x0' as `0x${string}`);
  const migQuoteHex = curveRes[3] ?? ('0x0' as `0x${string}`);

  const metaRes = await batchEthCalls(
    [
      { to: tokenAddress, data: encodeSymbol() },
      { to: tokenAddress, data: encodeName() },
      { to: tokenAddress, data: encodeDecimals() },
    ],
    rpcUrl,
  );
  const symHex = metaRes[0] ?? ('0x' as `0x${string}`);
  const nameHex = metaRes[1] ?? ('0x' as `0x${string}`);
  const decHex = metaRes[2] ?? ('0x' as `0x${string}`);

  const decRaw = Number(decodeUint256(decHex));
  const baseDecimals = Number.isInteger(decRaw) && decRaw >= 0 && decRaw <= 18 ? decRaw : 9;
  const symbol = decodeAbiString(symHex) || 'TOKEN';
  const name = decodeAbiString(nameHex) || symbol;

  return {
    curveAddress: cand.addr,
    tokenAddress,
    symbol,
    name,
    status,
    baseDecimals,
    quoteReserve: decodeUint256(quoteResHex).toString(),
    migrationQuoteThreshold: decodeUint256(migQuoteHex).toString(),
    blockNumber: cand.blockNumber,
    ...(cand.creator ? { creator: cand.creator } : {}),
    ...(cand.configId !== undefined ? { configId: cand.configId } : {}),
  };
}

async function scanLaunchesServer(): Promise<CachedResponse> {
  const rpcUrl = process.env.NEXT_PUBLIC_GIWA_SEPOLIA_RPC_URL || GIWA_SEPOLIA_RPC_URL;
  const startedAt = Date.now();

  const latestHex = await rpcPost<string>('eth_blockNumber', [], rpcUrl);
  if (!latestHex || !/^0x[0-9a-fA-F]+$/.test(latestHex)) {
    throw new Error('Invalid block number from GIWA Sepolia RPC');
  }
  const latestBlock = BigInt(latestHex);
  const floorBlock = latestBlock > SCAN_BLOCKS ? latestBlock - SCAN_BLOCKS : 0n;
  const factoryLower = LAUNCH_FACTORY_ADDRESS.toLowerCase();

  // Collect all LaunchCreated candidates across the window (prioritizing Liberty configId === 288)
  const candMap = new Map<string, ParsedCandidate>();
  let cursor = latestBlock;
  while (cursor >= floorBlock && Date.now() - startedAt < SCAN_BUDGET_MS / 2) {
    const chunkFrom = cursor >= PRIMARY_CHUNK ? cursor - PRIMARY_CHUNK + 1n : 0n;
    const bounded = chunkFrom < floorBlock ? floorBlock : chunkFrom;
    const logs = await fetchLogsChunk(bounded, cursor, rpcUrl);
    for (const log of logs) {
      const parsed = parseLaunchCreatedLog(log, factoryLower);
      if (!parsed) continue;
      const key = parsed.addr.toLowerCase();
      const prev = candMap.get(key);
      if (!prev || parsed.blockNumber > prev.blockNumber) {
        candMap.set(key, parsed);
      }
    }
    if (bounded === 0n) break;
    cursor = bounded - 1n;
  }

  const ordered = Array.from(candMap.values())
    .sort((a, b) => {
      const aLib = a.configId === LIBERTY_CONFIG_ID ? 1 : 0;
      const bLib = b.configId === LIBERTY_CONFIG_ID ? 1 : 0;
      if (bLib !== aLib) return bLib - aLib;
      return b.blockNumber - a.blockNumber;
    })
    .slice(0, MAX_CURVES);

  const verified: DiscoveredLaunch[] = [];
  for (let i = 0; i < ordered.length && Date.now() - startedAt < SCAN_BUDGET_MS; i += VERIFY_CONCURRENCY) {
    const batch = ordered.slice(i, i + VERIFY_CONCURRENCY);
    const settled = await Promise.allSettled(batch.map((c) => verifyCurve(c, rpcUrl)));
    for (const res of settled) {
      if (res.status === 'fulfilled' && res.value) {
        verified.push(res.value);
      }
    }
  }

  verified.sort((a, b) => b.blockNumber - a.blockNumber);
  const libertyCount = verified.filter((l) => l.configId === LIBERTY_CONFIG_ID).length;
  return {
    fetchedAt: Date.now(),
    launches: verified,
    libertyCount,
  };
}

export async function GET() {
  const now = Date.now();
  if (cachedPayload && cachedPayload.launches.length > 0 && now - cachedAt < CACHE_TTL_MS) {
    return NextResponse.json(cachedPayload, {
      status: 200,
      headers: {
        'Cache-Control': 'public, s-maxage=15, stale-while-revalidate=60',
      },
    });
  }

  if (!inFlightRefresh) {
    inFlightRefresh = scanLaunchesServer()
      .then((fresh) => {
        if (fresh.launches.length > 0) {
          cachedPayload = fresh;
          cachedAt = Date.now();
        }
        return fresh;
      })
      .finally(() => {
        inFlightRefresh = null;
      });
  }

  try {
    const data = await inFlightRefresh;
    if (data.launches.length === 0 && cachedPayload && cachedPayload.launches.length > 0) {
      return NextResponse.json(
        { ...cachedPayload, stale: true },
        {
          status: 200,
          headers: {
            'Cache-Control': 'public, s-maxage=10, stale-while-revalidate=60',
          },
        },
      );
    }
    return NextResponse.json(data, {
      status: 200,
      headers: {
        'Cache-Control': 'public, s-maxage=15, stale-while-revalidate=60',
      },
    });
  } catch {
    const fallback: CachedResponse & { stale: true } = cachedPayload
      ? { ...cachedPayload, stale: true }
      : { fetchedAt: Date.now(), launches: [], libertyCount: 0, stale: true };
    return NextResponse.json(fallback, {
      status: 200,
      headers: {
        'Cache-Control': 'public, s-maxage=5, stale-while-revalidate=30',
      },
    });
  }
}
