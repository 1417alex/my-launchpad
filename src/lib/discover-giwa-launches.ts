/**
 * Automatic live on-chain discovery of Ammora V4 bonding curve launches on GIWA Sepolia.
 *
 * Key guarantees:
 * - Single module-level in-flight promise + pub/sub snapshot shared across Ticker, Discover,
 *   Pulse, Leaderboard, Swap, and Liquidity (zero duplicate RPC scans).
 * - Always queries GIWA Sepolia public RPC (`preferPublicRpc = true`) so a connected wallet
 *   on another network (e.g., Ethereum Mainnet) can never return empty `0x` curve reads.
 * - Hydrates instantly from /api/launches Edge cache with smooth browser eth_getLogs fallback.
 * - Never swallows total RPC failure or poisons cache with empty `[]` when chunks fail.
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
  priorityEthCall,
  queuedRpcPost,
} from '@/lib/ammora-onchain-encoder';
import { BRAND_CONFIG } from '@/config/brand';
import { AMMORA_DEPLOYMENT_PROFILE } from '@/config/chain';
import { decodeAbiStringFromData, resolveImageUrlFromMetadataUri } from '@/lib/token-metadata';

export const GIWA_LAUNCH_FACTORY_ADDRESS =
  '0x35353a2Dab7426EcCAe6f5FB267702a542ab68fA' as `0x${string}`;

const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000';
/**
 * Official verified Keccak-256 topic0 for:
 * LaunchCreated(address indexed token, address indexed curve, address indexed creator,
 *               uint256 configId, bytes32 configHash, uint16 protocolVersion, string metadataURI)
 */
const LAUNCH_CREATED_TOPIC0 =
  '0x0d8c51804d67b6aa256e855176d3b6f5d0cc3657138b63947cc9eb5a1908d00a';
// Bumped to v3 so old cached items without metadataURI/imageUrl are refreshed automatically.
const CACHE_STORAGE_KEY = 'my_launchpad_discovered_launches_cache_v3';
const CACHE_TTL_MS = 300_000; // 5 minutes
const DEFAULT_SCAN_BLOCKS = 25_000n;
const CREATOR_SCAN_BLOCKS = 500_000n; // ~6 days on 1s GIWA Sepolia blocks
const CREATOR_CHUNK_SIZE = 50_000n;
const MID_FALLBACK_CHUNK_SIZE = 10_000n;
const PRIMARY_CHUNK_SIZE = 10_000n;
const FALLBACK_CHUNK_SIZE = 2_500n;
const MAX_DISCOVERED_CURVES = 100;
const MAX_CONSECUTIVE_CHUNK_FAILURES = 3;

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
  /** Optional on-chain creator address (populated only when verified from ABI/receipt). */
  creator?: string;
  /** Optional on-chain Ammora configId string (populated only when verified from ABI/receipt). */
  configId?: string;
  /** Optional raw metadataURI decoded from LaunchCreated event data word 3. */
  metadataURI?: string;
  /** Optional resolved token image URL extracted from metadataURI. */
  imageUrl?: string;
}

export interface DiscoverySnapshot {
  launches: DiscoveredLaunch[];
  loading: boolean;
  error: string | null;
  scannedBlocks: number;
  latestBlock: number;
  fetchedAt: number;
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

type DiscoveryListener = (snapshot: DiscoverySnapshot) => void;

let memoryCache: CachePayload | null = null;
let inFlightDiscovery: Promise<DiscoveredLaunch[]> | null = null;
let inFlightBackfill = false;
let currentSnapshot: DiscoverySnapshot = {
  launches: [],
  loading: false,
  error: null,
  scannedBlocks: 0,
  latestBlock: 0,
  fetchedAt: 0,
};

const listeners = new Set<DiscoveryListener>();

/**
 * Single non-shrinking merge helper keyed by lowercase curveAddress.
 * - Never downgrades status (e.g. Migrated 3 -> Active 1).
 * - Never overwrites a non-zero quoteReserve with '0' at the same status.
 * - Never drops configId, creator, metadataURI, or imageUrl when incoming omits them.
 */
export function mergeLaunches(
  existing: ReadonlyArray<DiscoveredLaunch>,
  incoming: ReadonlyArray<DiscoveredLaunch>,
): DiscoveredLaunch[] {
  const map = new Map<string, DiscoveredLaunch>();
  for (const item of existing) {
    if (item && item.curveAddress) {
      map.set(item.curveAddress.toLowerCase(), item);
    }
  }
  for (const next of incoming) {
    if (!next || !next.curveAddress) continue;
    const key = next.curveAddress.toLowerCase();
    const prev = map.get(key);
    if (!prev) {
      map.set(key, next);
      continue;
    }
    let keepReserve = next.quoteReserve;
    let keepStatus = next.status;
    try {
      const inRes = BigInt(next.quoteReserve || '0');
      const prevRes = BigInt(prev.quoteReserve || '0');
      if (inRes === 0n && prevRes > 0n && next.status === prev.status) {
        keepReserve = prev.quoteReserve;
      }
      if (prev.status > next.status) {
        keepStatus = prev.status;
      }
    } catch {
      // keep next
    }
    map.set(key, {
      ...next,
      status: keepStatus,
      quoteReserve: keepReserve,
      blockNumber: Math.max(prev.blockNumber, next.blockNumber),
      creator: next.creator || prev.creator,
      configId: next.configId !== undefined && next.configId !== '' ? next.configId : prev.configId,
      metadataURI: next.metadataURI || prev.metadataURI,
      imageUrl: next.imageUrl || prev.imageUrl,
    });
  }
  return Array.from(map.values()).sort((a, b) => b.blockNumber - a.blockNumber);
}

function emitSnapshot(partial: Partial<DiscoverySnapshot>): void {
  const mergedPartial = partial.launches
    ? { ...partial, launches: mergeLaunches(currentSnapshot.launches, partial.launches) }
    : partial;
  currentSnapshot = { ...currentSnapshot, ...mergedPartial };
  for (const listener of listeners) {
    try {
      listener(currentSnapshot);
    } catch {
      // isolate subscriber errors
    }
  }
}

export function getDiscoverySnapshot(): DiscoverySnapshot {
  if (currentSnapshot.launches.length === 0) {
    const cached = readLocalCache(true);
    if (cached && cached.launches.length > 0) {
      currentSnapshot = {
        ...currentSnapshot,
        launches: cached.launches,
        fetchedAt: cached.fetchedAt,
      };
    }
  }
  return currentSnapshot;
}

/**
 * Synchronously hydrates the shared discovery store from SSR initial data.
 * Never shrinks existing entries or downgrades status / non-zero reserves.
 */
export function seedDiscoveryLaunches(launches: ReadonlyArray<DiscoveredLaunch>): void {
  if (!launches || launches.length === 0) return;
  const sorted = mergeLaunches(currentSnapshot.launches, launches);
  const now = Date.now();
  memoryCache = { fetchedAt: now, launches: sorted };
  emitSnapshot({
    launches: sorted,
    fetchedAt: now,
    loading: false,
    error: null,
  });
}

export function subscribeDiscoveryState(listener: DiscoveryListener): () => void {
  listeners.add(listener);
  listener(getDiscoverySnapshot());
  return () => {
    listeners.delete(listener);
  };
}

function toHexBlock(n: bigint): `0x${string}` {
  return `0x${n.toString(16)}` as `0x${string}`;
}

interface ParsedCandidate {
  addr: `0x${string}`;
  blockNumber: number;
  creator?: string;
  configId?: string;
  metadataURI?: string;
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

  const metadataURI = data.startsWith('0x') ? decodeAbiStringFromData(data, 3) : undefined;
  const blockNumber = log.blockNumber ? Number.parseInt(log.blockNumber, 16) : 0;
  return {
    addr: curveAddr,
    blockNumber: Number.isFinite(blockNumber) ? blockNumber : 0,
    creator,
    configId,
    metadataURI,
  };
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

function readLocalCache(allowStale = false): CachePayload | null {
  if (memoryCache && (allowStale || Date.now() - memoryCache.fetchedAt < CACHE_TTL_MS)) {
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
      (allowStale || Date.now() - parsed.fetchedAt < CACHE_TTL_MS)
    ) {
      memoryCache = parsed;
      return parsed;
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

function slimLaunchForStorage(item: DiscoveredLaunch, dropInlineImages = false): DiscoveredLaunch {
  const out: DiscoveredLaunch = { ...item };
  if (out.metadataURI) {
    const lower = out.metadataURI.toLowerCase();
    if (out.metadataURI.length > 512 || lower.includes('base64,') || (out.imageUrl && lower.startsWith('data:'))) {
      delete out.metadataURI;
    }
  }
  if (dropInlineImages && out.imageUrl && out.imageUrl.toLowerCase().startsWith('data:') && out.imageUrl.length > 2_048) {
    delete out.imageUrl;
  }
  return out;
}

function writeLocalCache(payload: CachePayload): void {
  const merged = mergeLaunches(memoryCache?.launches ?? [], payload.launches);
  const safePayload: CachePayload = { fetchedAt: payload.fetchedAt, launches: merged };
  memoryCache = safePayload;
  if (typeof window === 'undefined') return;
  const slimPayload: CachePayload = {
    fetchedAt: payload.fetchedAt,
    launches: merged.map((item) => slimLaunchForStorage(item, false)),
  };
  try {
    window.localStorage.setItem(CACHE_STORAGE_KEY, JSON.stringify(slimPayload));
  } catch {
    // Retry without large inline base64 data URIs on QuotaExceededError
    try {
      const compactPayload: CachePayload = {
        fetchedAt: payload.fetchedAt,
        launches: merged.map((item) => slimLaunchForStorage(item, true)),
      };
      window.localStorage.setItem(CACHE_STORAGE_KEY, JSON.stringify(compactPayload));
    } catch {
      // ignore if storage is completely unavailable
    }
  }
}

const VERIFY_CONCURRENCY = 4;
const FAST_FIRST_CHUNK = 5_000n;
const BATCH_TIMEOUT_MS = 10_000;

async function batchEthCalls(
  calls: ReadonlyArray<{ to: `0x${string}`; data: `0x${string}` }>,
  rpcUrl: string,
): Promise<Array<`0x${string}` | null>> {
  if (calls.length === 0) return [];
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), BATCH_TIMEOUT_MS);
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
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = (await res.json()) as unknown;
    if (!Array.isArray(json)) throw new Error('Batch RPC not supported');
    const byId = new Map<number, `0x${string}` | null>();
    for (const item of json) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as { id?: number; result?: unknown; error?: unknown };
      if (typeof obj.id !== 'number') continue;
      if (typeof obj.result === 'string' && obj.result.startsWith('0x')) {
        byId.set(obj.id, obj.result as `0x${string}`);
      } else {
        byId.set(obj.id, null);
      }
    }
    return calls.map((_, idx) => byId.get(idx + 1) ?? null);
  } catch {
    // Graceful fallback to individual ethCall reads if endpoint rejects batch arrays
    return Promise.all(
      calls.map((c) => ethCall(c.to, c.data, rpcUrl, true).catch(() => null)),
    );
  } finally {
    clearTimeout(timer);
  }
}

async function verifyCandidateCurve(
  cand: ParsedCandidate,
  rpcUrl: string,
): Promise<DiscoveredLaunch | null> {
  // Batch 1: read all 4 curve state fields in ONE HTTP round-trip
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
  if (!(status === 1 || status === 2 || status === 3)) {
    return null;
  }

  const baseTokenHex = curveRes[1] ?? null;
  if (!baseTokenHex || baseTokenHex === '0x') return null;
  const tokenAddress = decodeAddress(baseTokenHex);
  if (tokenAddress.toLowerCase() === ZERO_ADDRESS) {
    return null;
  }

  const quoteResHex = curveRes[2] ?? ('0x0' as `0x${string}`);
  const migQuoteHex = curveRes[3] ?? ('0x0' as `0x${string}`);

  // Batch 2: read ERC-20 metadata in ONE HTTP round-trip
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
  const imageUrl = cand.metadataURI
    ? await resolveImageUrlFromMetadataUri(cand.metadataURI, 2_500)
    : undefined;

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
    ...(cand.metadataURI ? { metadataURI: cand.metadataURI } : {}),
    ...(imageUrl ? { imageUrl } : {}),
  };
}

async function fetchLogsForRange(
  fromBlock: bigint,
  toBlock: bigint,
  rpcUrl: string,
  topics: ReadonlyArray<string | null> = [LAUNCH_CREATED_TOPIC0],
): Promise<{ logs: RawLog[]; okCount: number; errCount: number; lastError: string | null }> {
  try {
    const logs = await queuedRpcPost<RawLog[]>(
      'eth_getLogs',
      [
        {
          address: GIWA_LAUNCH_FACTORY_ADDRESS,
          topics,
          fromBlock: toHexBlock(fromBlock),
          toBlock: toHexBlock(toBlock),
        },
      ],
      rpcUrl,
    );
    return { logs: Array.isArray(logs) ? logs : [], okCount: 1, errCount: 0, lastError: null };
  } catch (err) {
    const primaryMsg = err instanceof Error ? err.message : 'eth_getLogs failed';
    const span = toBlock - fromBlock + 1n;
    const step = span > MID_FALLBACK_CHUNK_SIZE ? MID_FALLBACK_CHUNK_SIZE : FALLBACK_CHUNK_SIZE;
    const subLogsAll: RawLog[] = [];
    let okCount = 0;
    let errCount = 0;
    let lastError: string | null = primaryMsg;
    let subCursor = toBlock;

    while (subCursor >= fromBlock) {
      const subFrom = subCursor >= step ? subCursor - step + 1n : 0n;
      const boundedSubFrom = subFrom < fromBlock ? fromBlock : subFrom;
      try {
        const subLogs = await queuedRpcPost<RawLog[]>(
          'eth_getLogs',
          [
            {
              address: GIWA_LAUNCH_FACTORY_ADDRESS,
              topics,
              fromBlock: toHexBlock(boundedSubFrom),
              toBlock: toHexBlock(subCursor),
            },
          ],
          rpcUrl,
        );
        if (Array.isArray(subLogs)) {
          subLogsAll.push(...subLogs);
        }
        okCount += 1;
      } catch (subErr) {
        if (step > FALLBACK_CHUNK_SIZE) {
          let innerCursor = subCursor;
          while (innerCursor >= boundedSubFrom) {
            const innerFrom =
              innerCursor >= FALLBACK_CHUNK_SIZE
                ? innerCursor - FALLBACK_CHUNK_SIZE + 1n
                : 0n;
            const innerBounded = innerFrom < boundedSubFrom ? boundedSubFrom : innerFrom;
            try {
              const innerLogs = await queuedRpcPost<RawLog[]>(
                'eth_getLogs',
                [
                  {
                    address: GIWA_LAUNCH_FACTORY_ADDRESS,
                    topics,
                    fromBlock: toHexBlock(innerBounded),
                    toBlock: toHexBlock(innerCursor),
                  },
                ],
                rpcUrl,
              );
              if (Array.isArray(innerLogs)) {
                subLogsAll.push(...innerLogs);
              }
              okCount += 1;
            } catch (innerErr) {
              errCount += 1;
              lastError = innerErr instanceof Error ? innerErr.message : primaryMsg;
            }
            if (innerBounded === 0n) break;
            innerCursor = innerBounded - 1n;
          }
        } else {
          errCount += 1;
          lastError = subErr instanceof Error ? subErr.message : primaryMsg;
        }
      }
      if (boundedSubFrom === 0n) break;
      subCursor = boundedSubFrom - 1n;
    }

    return { logs: subLogsAll, okCount, errCount, lastError };
  }
}

async function fetchLogsChunked(
  fromBlock: bigint,
  toBlock: bigint,
  rpcUrl: string,
  topics: ReadonlyArray<string | null>,
  chunkSize: bigint = CREATOR_CHUNK_SIZE,
): Promise<RawLog[]> {
  const allLogs: RawLog[] = [];
  let cursor = toBlock;
  let consecutiveFailures = 0;

  while (cursor >= fromBlock && consecutiveFailures < MAX_CONSECUTIVE_CHUNK_FAILURES) {
    const chunkFrom = cursor >= chunkSize ? cursor - chunkSize + 1n : 0n;
    const boundedFrom = chunkFrom < fromBlock ? fromBlock : chunkFrom;
    const { logs, okCount, errCount } = await fetchLogsForRange(
      boundedFrom,
      cursor,
      rpcUrl,
      topics,
    );
    if (logs.length > 0) {
      allLogs.push(...logs);
    }
    if (okCount === 0 && errCount > 0) {
      consecutiveFailures += 1;
    } else {
      consecutiveFailures = 0;
    }
    if (boundedFrom === 0n) break;
    cursor = boundedFrom - 1n;
  }

  return allLogs;
}

async function fetchServerCachedLaunches(
  force = false,
  backfill = false,
  beforeBlock?: number,
): Promise<{
  fetchedAt: number;
  launches: DiscoveredLaunch[];
  needsBackfill: boolean;
  nextBeforeBlock?: number;
} | null> {
  if (typeof window === 'undefined') return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), backfill ? 15_000 : 12_000);
  try {
    const endpoint = backfill
      ? `/api/launches?backfill=1${beforeBlock && beforeBlock > 0 ? `&before=${Math.floor(beforeBlock)}` : ''}`
      : force
        ? '/api/launches?fresh=1'
        : '/api/launches';
    const res = await fetch(endpoint, {
      signal: controller.signal,
      cache: force || backfill ? 'no-store' : 'default',
    });
    if (!res.ok) return null;
    const json = (await res.json()) as {
      fetchedAt?: number;
      launches?: DiscoveredLaunch[];
      needsBackfill?: boolean;
      nextBeforeBlock?: number;
    };
    if (Array.isArray(json.launches) && json.launches.length > 0) {
      return {
        fetchedAt: typeof json.fetchedAt === 'number' ? json.fetchedAt : Date.now(),
        launches: json.launches,
        needsBackfill: Boolean(json.needsBackfill),
        nextBeforeBlock:
          typeof json.nextBeforeBlock === 'number' && json.nextBeforeBlock > 0
            ? Math.floor(json.nextBeforeBlock)
            : undefined,
      };
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function runDiscoveryScan(
  scanBlocks: bigint,
  rpcUrl: string,
  force = false,
): Promise<DiscoveredLaunch[]> {
  emitSnapshot({ loading: true, error: null, scannedBlocks: 0 });

  const factoryLower = GIWA_LAUNCH_FACTORY_ADDRESS.toLowerCase();
  const discoveredMap = new Map<string, DiscoveredLaunch>();
  const checkedCandidates = new Set<string>();
  let serverSucceeded = false;

  // Seed with any existing cached launches so UI stays populated while updating
  for (const existing of getDiscoverySnapshot().launches) {
    discoveredMap.set(existing.curveAddress.toLowerCase(), existing);
  }

  const mergeEntry = (incoming: DiscoveredLaunch): DiscoveredLaunch => {
    const key = incoming.curveAddress.toLowerCase();
    const prev = discoveredMap.get(key);
    if (!prev) return incoming;
    let keepReserve = incoming.quoteReserve;
    let keepStatus = incoming.status;
    try {
      const inRes = BigInt(incoming.quoteReserve || '0');
      const prevRes = BigInt(prev.quoteReserve || '0');
      if (inRes === 0n && prevRes > 0n && incoming.status === prev.status) {
        keepReserve = prev.quoteReserve;
      }
      if (prev.status > incoming.status) {
        keepStatus = prev.status;
      }
    } catch {
      // keep incoming
    }
    return {
      ...incoming,
      status: keepStatus,
      quoteReserve: keepReserve,
      blockNumber: Math.max(prev.blockNumber, incoming.blockNumber),
      ...(incoming.creator ? {} : prev.creator ? { creator: prev.creator } : {}),
      ...(incoming.configId !== undefined ? {} : prev.configId !== undefined ? { configId: prev.configId } : {}),
      ...(incoming.metadataURI ? {} : prev.metadataURI ? { metadataURI: prev.metadataURI } : {}),
      ...(incoming.imageUrl ? {} : prev.imageUrl ? { imageUrl: prev.imageUrl } : {}),
    };
  };

  const pushVerified = (entry: DiscoveredLaunch) => {
    const merged = mergeEntry(entry);
    discoveredMap.set(merged.curveAddress.toLowerCase(), merged);
    const sorted = Array.from(discoveredMap.values()).sort((a, b) => b.blockNumber - a.blockNumber);
    emitSnapshot({ launches: sorted });
    // Persist progressively every 5 curves or on first few curves so reload/navigation is instant
    if (sorted.length <= 6 || sorted.length % 5 === 0) {
      writeLocalCache({ fetchedAt: Date.now(), launches: sorted });
    }
  };

  // Race /api/launches in PARALLEL with the fast client first-pass chunk (never block first paint!)
  const serverPromise = fetchServerCachedLaunches(force).then((serverCached) => {
    if (serverCached && serverCached.launches.length > 0) {
      serverSucceeded = true;
      for (const incoming of serverCached.launches) {
        const merged = mergeEntry(incoming);
        discoveredMap.set(merged.curveAddress.toLowerCase(), merged);
      }
      const sorted = Array.from(discoveredMap.values()).sort((a, b) => b.blockNumber - a.blockNumber);
      writeLocalCache({ fetchedAt: serverCached.fetchedAt, launches: sorted });
      emitSnapshot({
        launches: sorted,
        fetchedAt: serverCached.fetchedAt,
        error: null,
        loading: false,
      });
      // Non-blocking, deferred background backward backfill (up to 3 slices) so initial paint stays instant
      if (serverCached.needsBackfill && !inFlightBackfill) {
        inFlightBackfill = true;
        void (async () => {
          try {
            await new Promise<void>((resolve) => setTimeout(resolve, 800));
            let cursor: number | undefined = serverCached.nextBeforeBlock;
            for (let step = 0; step < 3; step++) {
              const bg = await fetchServerCachedLaunches(false, true, cursor);
              if (!bg || bg.launches.length === 0) break;
              const prevSize = discoveredMap.size;
              for (const row of bg.launches) {
                const mergedRow = mergeEntry(row);
                discoveredMap.set(mergedRow.curveAddress.toLowerCase(), mergedRow);
              }
              const updated = Array.from(discoveredMap.values()).sort(
                (a, b) => b.blockNumber - a.blockNumber,
              );
              writeLocalCache({ fetchedAt: bg.fetchedAt, launches: updated });
              emitSnapshot({
                launches: updated,
                fetchedAt: bg.fetchedAt,
                error: null,
                loading: false,
              });
              if (!bg.needsBackfill || !bg.nextBeforeBlock || bg.nextBeforeBlock === cursor) break;
              if (step > 0 && updated.length === prevSize) break;
              cursor = bg.nextBeforeBlock;
            }
          } finally {
            inFlightBackfill = false;
          }
        })();
      }
      return sorted;
    }
    return null;
  });

  // Give /api/launches (Supabase) a 3.5s head start before firing browser RPC log scans
  // so both warm AND cold-start Supabase responses return the full catalog cleanly.
  await Promise.race([
    serverPromise.catch(() => null),
    new Promise<void>((resolve) => setTimeout(resolve, 3_500)),
  ]);
  if (serverSucceeded || (!force && currentSnapshot.launches.length > 0)) {
    return mergeLaunches(currentSnapshot.launches, Array.from(discoveredMap.values()));
  }

  // Fallback: start client discovery only when store is genuinely empty and /api/launches didn't respond within 3.5s (serverPromise continues merging in background)
  const latestHex = await queuedRpcPost<string>('eth_blockNumber', [], rpcUrl).catch(() => null);
  if (!latestHex || !/^0x[0-9a-fA-F]+$/.test(latestHex)) {
    const serverRes = await serverPromise;
    if (serverRes && serverRes.length > 0) return serverRes;
    throw new Error('GIWA Sepolia RPC returned an invalid block number.');
  }
  if (serverSucceeded) {
    return Array.from(discoveredMap.values()).sort((a, b) => b.blockNumber - a.blockNumber);
  }
  const latestBlock = BigInt(latestHex);
  emitSnapshot({ latestBlock: Number(latestBlock) });

  // 1. Check any BRAND_CONFIG.pinnedCurves first so featured curves show up immediately
  for (const pinned of BRAND_CONFIG.pinnedCurves) {
    const cleaned = pinned.curveAddress.trim();
    if (!/^0x[0-9a-fA-F]{40}$/.test(cleaned)) continue;
    const key = cleaned.toLowerCase();
    if (checkedCandidates.has(key)) continue;
    checkedCandidates.add(key);
    try {
      const verified = await verifyCandidateCurve({ addr: cleaned as `0x${string}`, blockNumber: 0 }, rpcUrl);
      if (verified) pushVerified(verified);
    } catch {
      // skip invalid/unreachable pinned curve
    }
  }

  // 2. Progressive backward factory log scan (recent blocks first, streaming curves as found)
  const minBlock = latestBlock > scanBlocks ? latestBlock - scanBlocks : 0n;
  let cursor = latestBlock;
  let totalOkChunks = 0;
  let totalErrChunks = 0;
  let consecutiveFailures = 0;
  let lastError: string | null = null;
  let scannedSoFar = 0n;
  let chunkIndex = 0;

  while (cursor > minBlock && !serverSucceeded && discoveredMap.size < MAX_DISCOVERED_CURVES) {
    const stepSize = chunkIndex === 0 ? FAST_FIRST_CHUNK : PRIMARY_CHUNK_SIZE;
    chunkIndex += 1;
    const fromPrimary = cursor >= stepSize ? cursor - stepSize + 1n : 0n;
    const clampedFrom = fromPrimary < minBlock ? minBlock : fromPrimary;

    const { logs, okCount, errCount, lastError: chunkErr } = await fetchLogsForRange(
      clampedFrom,
      cursor,
      rpcUrl,
    );
    totalOkChunks += okCount;
    totalErrChunks += errCount;
    if (chunkErr) lastError = chunkErr;

    if (okCount === 0 && errCount > 0) {
      consecutiveFailures += 1;
    } else {
      consecutiveFailures = 0;
      scannedSoFar += cursor - clampedFrom + 1n;
      emitSnapshot({ scannedBlocks: Number(scannedSoFar) });
    }

    if (logs.length > 0) {
      // Collect verified LaunchCreated candidates (exact on-chain creator & configId, zero extra RPC calls)
      const chunkCandidates = new Map<string, ParsedCandidate>();
      for (const log of logs) {
        const parsed = parseLaunchCreatedLog(log, factoryLower);
        if (parsed) {
          const key = parsed.addr.toLowerCase();
          if (checkedCandidates.has(key)) continue;
          const prev = chunkCandidates.get(key);
          if (!prev || parsed.blockNumber > prev.blockNumber) {
            chunkCandidates.set(key, parsed);
          }
          continue;
        }
        const bn = log.blockNumber ? Number.parseInt(log.blockNumber, 16) : 0;
        for (const addr of extractCandidatesFromLog(log, factoryLower)) {
          const key = addr.toLowerCase();
          if (checkedCandidates.has(key)) continue;
          const prev = chunkCandidates.get(key);
          if (!prev || bn > prev.blockNumber) {
            chunkCandidates.set(key, { addr, blockNumber: bn });
          }
        }
      }

      const libertyConfigId = (AMMORA_DEPLOYMENT_PROFILE.configId || '357').trim();
      const libertyConfigIds = new Set([libertyConfigId, '357', '288']);
      const sortedChunk = Array.from(chunkCandidates.values()).sort((a, b) => {
        // Verify Liberty (active + legacy configs #357 & #288) curves FIRST before third-party Ammora curves
        const aLib = a.configId && libertyConfigIds.has(a.configId.trim()) ? 1 : 0;
        const bLib = b.configId && libertyConfigIds.has(b.configId.trim()) ? 1 : 0;
        if (bLib !== aLib) return bLib - aLib;
        return b.blockNumber - a.blockNumber;
      });
      for (let i = 0; i < sortedChunk.length; i += VERIFY_CONCURRENCY) {
        if (serverSucceeded || discoveredMap.size >= MAX_DISCOVERED_CURVES) {
          break;
        }
        const batch = sortedChunk.slice(i, i + VERIFY_CONCURRENCY);
        for (const cand of batch) {
          checkedCandidates.add(cand.addr.toLowerCase());
        }
        const settled = await Promise.allSettled(
          batch.map((cand) => verifyCandidateCurve(cand, rpcUrl)),
        );
        if (serverSucceeded) break;
        for (const res of settled) {
          if (res.status === 'fulfilled' && res.value) {
            if (serverSucceeded || discoveredMap.size >= MAX_DISCOVERED_CURVES) break;
            pushVerified(res.value);
          }
        }
      }
    }

    if (discoveredMap.size >= MAX_DISCOVERED_CURVES) {
      break;
    }
    if (consecutiveFailures >= MAX_CONSECUTIVE_CHUNK_FAILURES) {
      break;
    }
    if (clampedFrom === 0n) break;
    cursor = clampedFrom - 1n;
  }

  // Wait briefly for in-flight /api/launches if it hasn't already merged all 400k-block launches
  if (!serverSucceeded) {
    await serverPromise.catch(() => null);
  }

  const finalLaunches = Array.from(discoveredMap.values()).sort(
    (a, b) => b.blockNumber - a.blockNumber,
  );

  if (serverSucceeded) {
    return finalLaunches;
  }

  // If every single eth_getLogs chunk failed, surface the real error clearly and do NOT poison cache
  if (totalOkChunks === 0 && totalErrChunks > 0) {
    const msg = lastError
      ? `GIWA Sepolia log scan failed: ${lastError}`
      : 'GIWA Sepolia RPC rejected eth_getLogs across all chunks.';
    emitSnapshot({ launches: finalLaunches, error: msg, loading: false });
    throw new Error(msg);
  }

  const fetchedAt = Date.now();
  const partialError =
    totalErrChunks > 0 && finalLaunches.length === 0
      ? `Partial RPC error while scanning GIWA Sepolia (${totalErrChunks} chunk${totalErrChunks === 1 ? '' : 's'} failed${lastError ? `: ${lastError}` : ''}).`
      : null;

  // Never poison cache with an empty result when RPC chunks errored
  if (finalLaunches.length > 0 || totalErrChunks === 0) {
    writeLocalCache({ fetchedAt, launches: finalLaunches });
  }

  emitSnapshot({
    launches: finalLaunches,
    fetchedAt,
    error: partialError,
    loading: false,
  });

  return finalLaunches;
}

export async function discoverGiwaLaunches(options?: {
  force?: boolean;
  silent?: boolean;
  scanBlocks?: bigint;
  rpcUrl?: string;
}): Promise<DiscoveredLaunch[]> {
  const force = Boolean(options?.force);
  const silent = Boolean(options?.silent);
  const scanBlocks = options?.scanBlocks ?? DEFAULT_SCAN_BLOCKS;
  const rpcUrl = options?.rpcUrl ?? GIWA_SEPOLIA_RPC_URL;

  // Quiet SSR refresh: never flip loading=true or run browser eth_getLogs when cards are already painted
  if (silent && !force) {
    if (inFlightDiscovery) return inFlightDiscovery;
    void fetchServerCachedLaunches(false).then((serverCached) => {
      if (serverCached && serverCached.launches.length > 0) {
        seedDiscoveryLaunches(serverCached.launches);
        if (serverCached.needsBackfill && !inFlightBackfill) {
          inFlightBackfill = true;
          void (async () => {
            try {
              await new Promise<void>((resolve) => setTimeout(resolve, 800));
              let cursor: number | undefined = serverCached.nextBeforeBlock;
              for (let step = 0; step < 3; step++) {
                const bg = await fetchServerCachedLaunches(false, true, cursor);
                if (!bg || bg.launches.length === 0) break;
                const prevSize = currentSnapshot.launches.length;
                seedDiscoveryLaunches(bg.launches);
                if (!bg.needsBackfill || !bg.nextBeforeBlock || bg.nextBeforeBlock === cursor) break;
                if (step > 0 && currentSnapshot.launches.length === prevSize) break;
                cursor = bg.nextBeforeBlock;
              }
            } finally {
              inFlightBackfill = false;
            }
          })();
        }
      }
    });
    return currentSnapshot.launches;
  }

  if (!force) {
    const cached = readLocalCache(false);
    if (cached && cached.launches.length > 0) {
      emitSnapshot({
        launches: cached.launches,
        fetchedAt: cached.fetchedAt,
        loading: false,
        error: null,
      });
      // If cached snapshot looks partial (e.g., from a cold-start RPC fallback),
      // silently hydrate the full catalog from CDN-cached /api/launches in the background.
      if (cached.launches.length < 100 && !inFlightDiscovery) {
        void fetchServerCachedLaunches(false).then((serverCached) => {
          if (serverCached && serverCached.launches.length > 0) {
            seedDiscoveryLaunches(serverCached.launches);
            writeLocalCache({
              fetchedAt: serverCached.fetchedAt,
              launches: mergeLaunches(currentSnapshot.launches, serverCached.launches),
            });
          }
        });
      }
      return cached.launches;
    }
  }

  // Share one single in-flight promise across Ticker, Discover, Swap, Liquidity & StrictMode mounts
  if (inFlightDiscovery) {
    return inFlightDiscovery;
  }

  inFlightDiscovery = runDiscoveryScan(scanBlocks, rpcUrl, force)
    .catch((err) => {
      const msg = err instanceof Error ? err.message : 'Failed to discover GIWA Sepolia launches.';
      emitSnapshot({ error: msg, loading: false });
      throw err;
    })
    .finally(() => {
      inFlightDiscovery = null;
    });

  return inFlightDiscovery;
}

function padTopicAddress(addr: string): `0x${string}` {
  const clean = addr.trim().toLowerCase().replace(/^0x/, '');
  return `0x${clean.padStart(64, '0')}` as `0x${string}`;
}

function mergeLaunchesIntoSnapshot(incoming: ReadonlyArray<DiscoveredLaunch>): void {
  if (incoming.length === 0) return;
  const map = new Map<string, DiscoveredLaunch>();
  for (const item of currentSnapshot.launches) {
    map.set(item.curveAddress.toLowerCase(), item);
  }
  for (const entry of incoming) {
    const key = entry.curveAddress.toLowerCase();
    const prev = map.get(key);
    if (prev) {
      map.set(key, {
        ...entry,
        blockNumber: Math.max(prev.blockNumber, entry.blockNumber),
        ...(entry.creator ? {} : prev.creator ? { creator: prev.creator } : {}),
        ...(entry.configId !== undefined ? {} : prev.configId !== undefined ? { configId: prev.configId } : {}),
        ...(entry.metadataURI ? {} : prev.metadataURI ? { metadataURI: prev.metadataURI } : {}),
        ...(entry.imageUrl ? {} : prev.imageUrl ? { imageUrl: prev.imageUrl } : {}),
      });
    } else {
      map.set(key, entry);
    }
  }
  const sorted = Array.from(map.values()).sort((a, b) => b.blockNumber - a.blockNumber);
  emitSnapshot({ launches: sorted });
  writeLocalCache({ fetchedAt: Date.now(), launches: sorted });
}

async function verifyCurvePriority(
  cand: ParsedCandidate,
  rpcUrl: string,
): Promise<DiscoveredLaunch | null> {
  const [statusHex, baseTokenHex, quoteResHex, migQuoteHex] = await Promise.all([
    priorityEthCall(cand.addr, encodeCurveRead('status'), rpcUrl, 8_000).catch(() => null),
    priorityEthCall(cand.addr, encodeCurveRead('baseToken'), rpcUrl, 8_000).catch(() => null),
    priorityEthCall(cand.addr, encodeCurveRead('quoteReserve'), rpcUrl, 8_000).catch(() => null),
    priorityEthCall(cand.addr, encodeCurveRead('migrationQuoteThreshold'), rpcUrl, 8_000).catch(() => null),
  ]);
  if (!statusHex || statusHex === '0x' || !baseTokenHex || baseTokenHex === '0x') return null;
  const status = Number(decodeUint256(statusHex));
  if (!(status === 1 || status === 2 || status === 3)) return null;
  const tokenAddress = decodeAddress(baseTokenHex);
  if (tokenAddress.toLowerCase() === ZERO_ADDRESS) return null;

  const [symHex, nameHex, decHex] = await Promise.all([
    priorityEthCall(tokenAddress, encodeSymbol(), rpcUrl, 8_000).catch(() => null),
    priorityEthCall(tokenAddress, encodeName(), rpcUrl, 8_000).catch(() => null),
    priorityEthCall(tokenAddress, encodeDecimals(), rpcUrl, 8_000).catch(() => null),
  ]);
  const decRaw = decHex ? Number(decodeUint256(decHex)) : 9;
  const baseDecimals = Number.isInteger(decRaw) && decRaw >= 0 && decRaw <= 18 ? decRaw : 9;
  const symbol = (symHex ? decodeAbiString(symHex) : '') || 'TOKEN';
  const name = (nameHex ? decodeAbiString(nameHex) : '') || symbol;
  const imageUrl = cand.metadataURI
    ? await resolveImageUrlFromMetadataUri(cand.metadataURI, 2_500)
    : undefined;

  return {
    curveAddress: cand.addr,
    tokenAddress,
    symbol,
    name,
    status,
    baseDecimals,
    quoteReserve: quoteResHex ? decodeUint256(quoteResHex).toString() : '0',
    migrationQuoteThreshold: migQuoteHex ? decodeUint256(migQuoteHex).toString() : '0',
    blockNumber: cand.blockNumber,
    ...(cand.creator ? { creator: cand.creator } : {}),
    ...(cand.configId !== undefined ? { configId: cand.configId } : {}),
    ...(cand.metadataURI ? { metadataURI: cand.metadataURI } : {}),
    ...(imageUrl ? { imageUrl } : {}),
  };
}

/**
 * Best-effort lookup of a curve's LaunchCreated log by indexed topics[2] = curveAddress
 * so directly searched curves receive verified on-chain creator, configId, and blockNumber.
 */
async function fetchCurveLaunchMetadata(
  curveAddress: string,
  rpcUrl: string,
): Promise<ParsedCandidate | null> {
  try {
    const latestHex = await queuedRpcPost<string>('eth_blockNumber', [], rpcUrl);
    if (!latestHex || !/^0x[0-9a-fA-F]+$/.test(latestHex)) return null;
    const latestBlock = BigInt(latestHex);
    const fromBlock = latestBlock > CREATOR_SCAN_BLOCKS ? latestBlock - CREATOR_SCAN_BLOCKS : 0n;
    const logs = await fetchLogsChunked(
      fromBlock,
      latestBlock,
      rpcUrl,
      [LAUNCH_CREATED_TOPIC0, null, padTopicAddress(curveAddress)],
      CREATOR_CHUNK_SIZE,
    );
    const factoryLower = GIWA_LAUNCH_FACTORY_ADDRESS.toLowerCase();
    for (const log of logs) {
      const parsed = parseLaunchCreatedLog(log, factoryLower);
      if (parsed) return parsed;
    }
  } catch {
    // best-effort enrichment only
  }
  return null;
}

/**
 * Fast direct lookup for a pasted 0x address using priorityEthCall (bypasses FIFO queue).
 * 1) Tries the address directly as an ALCSegmentedPoolV4 bonding curve and best-effort
 *    enriches creator/configId via LaunchCreated topics[2] = curveAddress.
 * 2) Otherwise queries LaunchCreated logs with indexed topics[1] = token address.
 */
export async function lookupLaunchByAddress(
  rawAddress: string,
  rpcUrl: string = GIWA_SEPOLIA_RPC_URL,
): Promise<DiscoveredLaunch | null> {
  const cleaned = rawAddress.trim();
  if (!/^0x[0-9a-fA-F]{40}$/.test(cleaned)) return null;
  const addr = cleaned as `0x${string}`;
  const lower = cleaned.toLowerCase();

  // Check in-memory snapshot first
  const existing = currentSnapshot.launches.find(
    (l) => l.curveAddress.toLowerCase() === lower || l.tokenAddress.toLowerCase() === lower,
  );
  if (existing) {
    if (!existing.creator || existing.configId === undefined || !existing.imageUrl) {
      const meta = await fetchCurveLaunchMetadata(existing.curveAddress, rpcUrl);
      if (meta) {
        const metaUri = meta.metadataURI ?? existing.metadataURI;
        const resolvedImg = existing.imageUrl ?? (metaUri ? await resolveImageUrlFromMetadataUri(metaUri, 2_500) : undefined);
        const enriched: DiscoveredLaunch = {
          ...existing,
          blockNumber: Math.max(existing.blockNumber, meta.blockNumber),
          ...(meta.creator ? { creator: meta.creator } : {}),
          ...(meta.configId !== undefined ? { configId: meta.configId } : {}),
          ...(metaUri ? { metadataURI: metaUri } : {}),
          ...(resolvedImg ? { imageUrl: resolvedImg } : {}),
        };
        mergeLaunchesIntoSnapshot([enriched]);
        return enriched;
      }
    }
    return existing;
  }

  // 1. Direct curve check (fastest: ~0.3-0.8s via priorityEthCall)
  const direct = await verifyCurvePriority({ addr, blockNumber: 0 }, rpcUrl);
  if (direct) {
    // Best-effort attach real creator/configId/metadataURI/imageUrl/blockNumber from LaunchCreated log
    const meta = await fetchCurveLaunchMetadata(addr, rpcUrl);
    let enriched: DiscoveredLaunch = direct;
    if (meta) {
      const resolvedImg = meta.metadataURI
        ? await resolveImageUrlFromMetadataUri(meta.metadataURI, 2_500)
        : undefined;
      enriched = {
        ...direct,
        blockNumber: Math.max(direct.blockNumber, meta.blockNumber),
        ...(meta.creator ? { creator: meta.creator } : {}),
        ...(meta.configId !== undefined ? { configId: meta.configId } : {}),
        ...(meta.metadataURI ? { metadataURI: meta.metadataURI } : {}),
        ...(resolvedImg ? { imageUrl: resolvedImg } : {}),
      };
    }
    mergeLaunchesIntoSnapshot([enriched]);
    return enriched;
  }

  // 2. Token address lookup via indexed topics[1] in LaunchCreated (last 500,000 blocks)
  try {
    const latestHex = await queuedRpcPost<string>('eth_blockNumber', [], rpcUrl);
    if (!latestHex || !/^0x[0-9a-fA-F]+$/.test(latestHex)) return null;
    const latestBlock = BigInt(latestHex);
    const fromBlock = latestBlock > CREATOR_SCAN_BLOCKS ? latestBlock - CREATOR_SCAN_BLOCKS : 0n;
    const logs = await fetchLogsChunked(
      fromBlock,
      latestBlock,
      rpcUrl,
      [LAUNCH_CREATED_TOPIC0, padTopicAddress(cleaned)],
      CREATOR_CHUNK_SIZE,
    );
    const factoryLower = GIWA_LAUNCH_FACTORY_ADDRESS.toLowerCase();
    for (const log of logs) {
      const parsed = parseLaunchCreatedLog(log, factoryLower);
      if (!parsed) continue;
      const verified = await verifyCurvePriority(parsed, rpcUrl);
      if (verified) {
        mergeLaunchesIntoSnapshot([verified]);
        return verified;
      }
    }
  } catch {
    // ignore transient lookup error
  }
  return null;
}

/**
 * Lightweight post-trade refresh for a single curve's live reserve and status.
 * Updates the shared discovery snapshot & localStorage cache immediately without re-scanning logs.
 */
export async function refreshSingleCurveReserve(
  curveAddress: string,
  rpcUrl: string = GIWA_SEPOLIA_RPC_URL,
): Promise<DiscoveredLaunch | null> {
  const cleaned = curveAddress.trim();
  if (!/^0x[0-9a-fA-F]{40}$/.test(cleaned)) return null;
  const addr = cleaned as `0x${string}`;
  const lower = cleaned.toLowerCase();

  try {
    const [statusHex, quoteResHex, migQuoteHex] = await Promise.all([
      priorityEthCall(addr, encodeCurveRead('status'), rpcUrl, 6_000).catch(() => null),
      priorityEthCall(addr, encodeCurveRead('quoteReserve'), rpcUrl, 6_000).catch(() => null),
      priorityEthCall(addr, encodeCurveRead('migrationQuoteThreshold'), rpcUrl, 6_000).catch(() => null),
    ]);
    if (!statusHex || statusHex === '0x') return null;
    const status = Number(decodeUint256(statusHex));
    if (!(status === 1 || status === 2 || status === 3)) return null;

    const existing = currentSnapshot.launches.find((l) => l.curveAddress.toLowerCase() === lower);
    if (!existing) {
      return lookupLaunchByAddress(cleaned, rpcUrl);
    }

    const updated: DiscoveredLaunch = {
      ...existing,
      status,
      quoteReserve: quoteResHex ? decodeUint256(quoteResHex).toString() : existing.quoteReserve,
      migrationQuoteThreshold: migQuoteHex
        ? decodeUint256(migQuoteHex).toString()
        : existing.migrationQuoteThreshold,
    };
    mergeLaunchesIntoSnapshot([updated]);
    return updated;
  } catch {
    return null;
  }
}

/**
 * Instant dedicated query for a connected wallet's created tokens using indexed topics[3] = creator.
 * Scans 500,000 blocks (~6 days on 1s GIWA Sepolia blocks) with adaptive chunk fallback.
 */
export async function discoverByCreator(
  creatorAddress: string,
  options?: { scanBlocks?: bigint; rpcUrl?: string },
): Promise<DiscoveredLaunch[]> {
  const cleaned = creatorAddress.trim();
  if (!/^0x[0-9a-fA-F]{40}$/.test(cleaned)) return [];
  const rpcUrl = options?.rpcUrl ?? GIWA_SEPOLIA_RPC_URL;
  const scanBlocks = options?.scanBlocks ?? CREATOR_SCAN_BLOCKS;
  try {
    const latestHex = await queuedRpcPost<string>('eth_blockNumber', [], rpcUrl);
    if (!latestHex || !/^0x[0-9a-fA-F]+$/.test(latestHex)) return [];
    const latestBlock = BigInt(latestHex);
    const fromBlock = latestBlock > scanBlocks ? latestBlock - scanBlocks : 0n;
    const logs = await fetchLogsChunked(
      fromBlock,
      latestBlock,
      rpcUrl,
      [LAUNCH_CREATED_TOPIC0, null, null, padTopicAddress(cleaned)],
      CREATOR_CHUNK_SIZE,
    );
    const factoryLower = GIWA_LAUNCH_FACTORY_ADDRESS.toLowerCase();
    const candidates: ParsedCandidate[] = [];
    const seen = new Set<string>();
    for (const log of logs) {
      const parsed = parseLaunchCreatedLog(log, factoryLower);
      if (!parsed) continue;
      const key = parsed.addr.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      candidates.push(parsed);
    }
    if (candidates.length === 0) return [];
    const settled = await Promise.allSettled(
      candidates.map((cand) => verifyCurvePriority(cand, rpcUrl)),
    );
    const found: DiscoveredLaunch[] = [];
    for (const res of settled) {
      if (res.status === 'fulfilled' && res.value) {
        found.push(res.value);
      }
    }
    if (found.length > 0) {
      mergeLaunchesIntoSnapshot(found);
    }
    return found;
  } catch {
    return [];
  }
}
