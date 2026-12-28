/**
 * Automatic live on-chain discovery of Ammora V4 bonding curve launches on GIWA Sepolia.
 * Scans `ALCSegmentedFactoryV4` logs via public RPC (zero external SDK deps, zero private keys).
 */

import {
  GIWA_SEPOLIA_RPC_URL,
  decodeAbiString,
  decodeAddress,
  decodeUint256,
  encodeCurveRead,
  encodeDecimals,
  encodeName,
  encodeSymbol,
  ethCall,
} from '@/lib/ammora-onchain-encoder';
import { upsertSavedCurve } from '@/lib/launched-tokens';

export const GIWA_LAUNCH_FACTORY_ADDRESS =
  '0x35353a2Dab7426EcCAe6f5FB267702a542ab68fA' as `0x${string}`;

const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000';
const CACHE_STORAGE_KEY = 'my_launchpad_discovered_launches_cache_v1';
const CACHE_TTL_MS = 60_000;
const DEFAULT_SCAN_BLOCKS = 100_000n;
const PRIMARY_CHUNK_SIZE = 10_000n;
const FALLBACK_CHUNK_SIZE = 2_000n;

export interface DiscoveredLaunch {
  curveAddress: `0x${string}`;
  tokenAddress: `0x${string}`;
  symbol: string;
  name: string;
  status: number;
  baseDecimals: number;
  quoteReserve: string; // bigint decimal string for JSON cache safety
  migrationQuoteThreshold: string; // bigint decimal string
  blockNumber: number;
}

interface RawLog {
  address?: string;
  topics?: ReadonlyArray<string>;
  data?: string;
  blockNumber?: string;
}

interface CachePayload {
  fetchedAt: number;
  launches: DiscoveredLaunch[];
}

let memoryCache: CachePayload | null = null;

async function rpcPost<T>(method: string, params: unknown[], rpcUrl: string): Promise<T> {
  const res = await fetch(rpcUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: Date.now() + Math.floor(Math.random() * 1000),
      method,
      params,
    }),
  });
  if (!res.ok) {
    throw new Error(`RPC HTTP ${res.status}`);
  }
  const json = (await res.json()) as { result?: T; error?: { message?: string } };
  if (json.error) {
    throw new Error(json.error.message || `RPC error in ${method}`);
  }
  return json.result as T;
}

function toHexBlock(n: bigint): `0x${string}` {
  return `0x${n.toString(16)}` as `0x${string}`;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function extractCandidatesFromLog(log: RawLog, factoryLower: string): `0x${string}`[] {
  const found: `0x${string}`[] = [];
  const seen = new Set<string>();
  const push = (addr: string) => {
    const cleaned = addr.trim();
    if (!/^0x[0-9a-fA-F]{40}$/.test(cleaned)) return;
    const lower = cleaned.toLowerCase();
    if (lower === ZERO_ADDRESS || lower === factoryLower || seen.has(lower)) return;
    seen.add(lower);
    found.push(cleaned as `0x${string}`);
  };

  for (const topic of (log.topics ?? []).slice(1)) {
    if (/^0x0{24}[0-9a-fA-F]{40}$/i.test(topic)) {
      push(`0x${topic.slice(26)}`);
    }
  }
  const data = log.data ?? '';
  if (data.startsWith('0x') && data.length >= 66) {
    const body = data.slice(2);
    for (let i = 0; i + 64 <= body.length; i += 64) {
      const word = body.slice(i, i + 64);
      if (/^0{24}[0-9a-fA-F]{40}$/i.test(word)) {
        push(`0x${word.slice(24)}`);
      }
    }
  }
  return found;
}

function readLocalCache(): CachePayload | null {
  if (memoryCache && Date.now() - memoryCache.fetchedAt < CACHE_TTL_MS) {
    return memoryCache;
  }
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(CACHE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachePayload;
    if (
      parsed &&
      typeof parsed.fetchedAt === 'number' &&
      Array.isArray(parsed.launches) &&
      Date.now() - parsed.fetchedAt < CACHE_TTL_MS
    ) {
      memoryCache = parsed;
      return parsed;
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

function writeLocalCache(payload: CachePayload): void {
  memoryCache = payload;
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(CACHE_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // ignore quota errors
  }
}

async function fetchFactoryLogsBackward(
  latestBlock: bigint,
  scanBlocks: bigint,
  rpcUrl: string,
): Promise<RawLog[]> {
  const minBlock = latestBlock > scanBlocks ? latestBlock - scanBlocks : 0n;
  const allLogs: RawLog[] = [];
  let cursor = latestBlock;

  while (cursor > minBlock) {
    const fromPrimary = cursor >= PRIMARY_CHUNK_SIZE ? cursor - PRIMARY_CHUNK_SIZE + 1n : 0n;
    const clampedFrom = fromPrimary < minBlock ? minBlock : fromPrimary;
    try {
      const logs = await rpcPost<RawLog[]>(
        'eth_getLogs',
        [
          {
            address: GIWA_LAUNCH_FACTORY_ADDRESS,
            fromBlock: toHexBlock(clampedFrom),
            toBlock: toHexBlock(cursor),
          },
        ],
        rpcUrl,
      );
      if (Array.isArray(logs)) {
        allLogs.push(...logs);
      }
      cursor = clampedFrom > 0n ? clampedFrom - 1n : 0n;
      await sleep(80);
    } catch {
      // Fallback to smaller 2,000-block chunks if RPC rejects range
      let subCursor = cursor;
      let anySucceeded = false;
      while (subCursor >= clampedFrom) {
        const subFrom = subCursor >= FALLBACK_CHUNK_SIZE ? subCursor - FALLBACK_CHUNK_SIZE + 1n : 0n;
        const boundedSubFrom = subFrom < clampedFrom ? clampedFrom : subFrom;
        try {
          const subLogs = await rpcPost<RawLog[]>(
            'eth_getLogs',
            [
              {
                address: GIWA_LAUNCH_FACTORY_ADDRESS,
                fromBlock: toHexBlock(boundedSubFrom),
                toBlock: toHexBlock(subCursor),
              },
            ],
            rpcUrl,
          );
          if (Array.isArray(subLogs)) {
            allLogs.push(...subLogs);
          }
          anySucceeded = true;
        } catch {
          // continue scanning remaining sub-chunks gracefully
        }
        if (boundedSubFrom === 0n) break;
        subCursor = boundedSubFrom - 1n;
        await sleep(60);
      }
      if (!anySucceeded && clampedFrom === minBlock) {
        break;
      }
      cursor = clampedFrom > 0n ? clampedFrom - 1n : 0n;
    }
  }
  return allLogs;
}

export async function discoverGiwaLaunches(options?: {
  force?: boolean;
  scanBlocks?: bigint;
  rpcUrl?: string;
}): Promise<DiscoveredLaunch[]> {
  const force = Boolean(options?.force);
  const scanBlocks = options?.scanBlocks ?? DEFAULT_SCAN_BLOCKS;
  const rpcUrl = options?.rpcUrl ?? GIWA_SEPOLIA_RPC_URL;

  if (!force) {
    const cached = readLocalCache();
    if (cached) {
      return cached.launches;
    }
  }

  const latestHex = await rpcPost<string>('eth_blockNumber', [], rpcUrl);
  const latestBlock = BigInt(latestHex);

  const logs = await fetchFactoryLogsBackward(latestBlock, scanBlocks, rpcUrl);
  const factoryLower = GIWA_LAUNCH_FACTORY_ADDRESS.toLowerCase();

  // Map each candidate address to its highest seen block number
  const candidateBlocks = new Map<string, { addr: `0x${string}`; blockNumber: number }>();
  for (const log of logs) {
    const bn = log.blockNumber ? Number.parseInt(log.blockNumber, 16) : 0;
    const candidates = extractCandidatesFromLog(log, factoryLower);
    for (const addr of candidates) {
      const key = addr.toLowerCase();
      const prev = candidateBlocks.get(key);
      if (!prev || bn > prev.blockNumber) {
        candidateBlocks.set(key, { addr, blockNumber: bn });
      }
    }
  }

  // Sort candidates newest block first before verifying
  const sortedCandidates = Array.from(candidateBlocks.values()).sort(
    (a, b) => b.blockNumber - a.blockNumber,
  );

  const discovered: DiscoveredLaunch[] = [];
  const seenCurves = new Set<string>();

  for (const cand of sortedCandidates) {
    if (seenCurves.has(cand.addr.toLowerCase())) continue;
    try {
      const [statusHex, baseTokenHex] = await Promise.all([
        ethCall(cand.addr, encodeCurveRead('status'), rpcUrl),
        ethCall(cand.addr, encodeCurveRead('baseToken'), rpcUrl),
      ]);
      const status = Number(decodeUint256(statusHex));
      const tokenAddress = decodeAddress(baseTokenHex);

      if (!(status === 1 || status === 2 || status === 3) || tokenAddress.toLowerCase() === ZERO_ADDRESS) {
        continue;
      }

      const [quoteResHex, migQuoteHex, symHex, nameHex, decHex] = await Promise.all([
        ethCall(cand.addr, encodeCurveRead('quoteReserve'), rpcUrl).catch(() => '0x0' as `0x${string}`),
        ethCall(cand.addr, encodeCurveRead('migrationQuoteThreshold'), rpcUrl).catch(
          () => '0x0' as `0x${string}`,
        ),
        ethCall(tokenAddress, encodeSymbol(), rpcUrl).catch(() => '0x' as `0x${string}`),
        ethCall(tokenAddress, encodeName(), rpcUrl).catch(() => '0x' as `0x${string}`),
        ethCall(tokenAddress, encodeDecimals(), rpcUrl).catch(() => '0x' as `0x${string}`),
      ]);

      const decRaw = Number(decodeUint256(decHex));
      const baseDecimals = Number.isInteger(decRaw) && decRaw >= 0 && decRaw <= 18 ? decRaw : 9;
      const symbol = decodeAbiString(symHex) || 'TOKEN';
      const name = decodeAbiString(nameHex) || symbol;

      const entry: DiscoveredLaunch = {
        curveAddress: cand.addr,
        tokenAddress,
        symbol,
        name,
        status,
        baseDecimals,
        quoteReserve: decodeUint256(quoteResHex).toString(),
        migrationQuoteThreshold: decodeUint256(migQuoteHex).toString(),
        blockNumber: cand.blockNumber,
      };

      seenCurves.add(cand.addr.toLowerCase());
      discovered.push(entry);

      // Persist into shared browser saved-curves list
      upsertSavedCurve({
        curveAddress: entry.curveAddress,
        tokenAddress: entry.tokenAddress,
        symbol: entry.symbol,
        name: entry.name,
        status: entry.status,
      });
    } catch {
      // candidate is not an ALCSegmentedPoolV4 curve contract
    }
  }

  discovered.sort((a, b) => b.blockNumber - a.blockNumber);
  writeLocalCache({ fetchedAt: Date.now(), launches: discovered });
  return discovered;
}
