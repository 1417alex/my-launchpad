/**
 * Automatic live on-chain discovery of Ammora V4 bonding curve launches on GIWA Sepolia.
 *
 * Key guarantees:
 * - Single module-level in-flight promise + pub/sub snapshot shared across Ticker, Discover,
 *   Pulse, Leaderboard, Swap, and Liquidity (zero duplicate RPC scans).
 * - Always queries GIWA Sepolia public RPC (`preferPublicRpc = true`) so a connected wallet
 *   on another network (e.g., Ethereum Mainnet) can never return empty `0x` curve reads.
 * - Progressive backward scan windows (5k -> 10k -> 20k -> 50k blocks) with 5,000-block primary
 *   chunks (2,000-block fallback) and immediate streaming updates as each curve verifies.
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
  queuedRpcPost,
} from '@/lib/ammora-onchain-encoder';
import { BRAND_CONFIG } from '@/config/brand';
import { upsertSavedCurve } from '@/lib/launched-tokens';

export const GIWA_LAUNCH_FACTORY_ADDRESS =
  '0x35353a2Dab7426EcCAe6f5FB267702a542ab68fA' as `0x${string}`;

const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000';
const CACHE_STORAGE_KEY = 'my_launchpad_discovered_launches_cache_v1';
const CACHE_TTL_MS = 300_000; // 5 minutes
const DEFAULT_SCAN_BLOCKS = 25_000n;
const PRIMARY_CHUNK_SIZE = 5_000n;
const FALLBACK_CHUNK_SIZE = 2_000n;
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
let currentSnapshot: DiscoverySnapshot = {
  launches: [],
  loading: false,
  error: null,
  scannedBlocks: 0,
  latestBlock: 0,
  fetchedAt: 0,
};

const listeners = new Set<DiscoveryListener>();

function emitSnapshot(partial: Partial<DiscoverySnapshot>): void {
  currentSnapshot = { ...currentSnapshot, ...partial };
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

function writeLocalCache(payload: CachePayload): void {
  memoryCache = payload;
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(CACHE_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // ignore quota errors
  }
}

async function verifyCandidateCurve(
  cand: { addr: `0x${string}`; blockNumber: number },
  rpcUrl: string,
): Promise<DiscoveredLaunch | null> {
  // Always use GIWA Sepolia public RPC (`preferPublicRpc = true`)
  const statusHex = await ethCall(cand.addr, encodeCurveRead('status'), rpcUrl, true);
  if (!statusHex || statusHex === '0x') return null;
  const status = Number(decodeUint256(statusHex));
  if (!(status === 1 || status === 2 || status === 3)) {
    return null;
  }

  const baseTokenHex = await ethCall(cand.addr, encodeCurveRead('baseToken'), rpcUrl, true);
  if (!baseTokenHex || baseTokenHex === '0x') return null;
  const tokenAddress = decodeAddress(baseTokenHex);
  if (tokenAddress.toLowerCase() === ZERO_ADDRESS) {
    return null;
  }

  const quoteResHex = await ethCall(cand.addr, encodeCurveRead('quoteReserve'), rpcUrl, true).catch(
    () => '0x0' as `0x${string}`,
  );
  const migQuoteHex = await ethCall(
    cand.addr,
    encodeCurveRead('migrationQuoteThreshold'),
    rpcUrl,
    true,
  ).catch(() => '0x0' as `0x${string}`);
  const symHex = await ethCall(tokenAddress, encodeSymbol(), rpcUrl, true).catch(
    () => '0x' as `0x${string}`,
  );
  const nameHex = await ethCall(tokenAddress, encodeName(), rpcUrl, true).catch(
    () => '0x' as `0x${string}`,
  );
  const decHex = await ethCall(tokenAddress, encodeDecimals(), rpcUrl, true).catch(
    () => '0x' as `0x${string}`,
  );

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
  };
}

async function fetchLogsForRange(
  fromBlock: bigint,
  toBlock: bigint,
  rpcUrl: string,
): Promise<{ logs: RawLog[]; okCount: number; errCount: number; lastError: string | null }> {
  try {
    const logs = await queuedRpcPost<RawLog[]>(
      'eth_getLogs',
      [
        {
          address: GIWA_LAUNCH_FACTORY_ADDRESS,
          fromBlock: toHexBlock(fromBlock),
          toBlock: toHexBlock(toBlock),
        },
      ],
      rpcUrl,
    );
    return { logs: Array.isArray(logs) ? logs : [], okCount: 1, errCount: 0, lastError: null };
  } catch (err) {
    const primaryMsg = err instanceof Error ? err.message : 'eth_getLogs failed';
    // Fallback to smaller 2,000-block chunks if primary range failed or timed out
    const subLogsAll: RawLog[] = [];
    let okCount = 0;
    let errCount = 0;
    let lastError: string | null = primaryMsg;
    let subCursor = toBlock;

    while (subCursor >= fromBlock) {
      const subFrom = subCursor >= FALLBACK_CHUNK_SIZE ? subCursor - FALLBACK_CHUNK_SIZE + 1n : 0n;
      const boundedSubFrom = subFrom < fromBlock ? fromBlock : subFrom;
      try {
        const subLogs = await queuedRpcPost<RawLog[]>(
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
          subLogsAll.push(...subLogs);
        }
        okCount += 1;
      } catch (subErr) {
        errCount += 1;
        lastError = subErr instanceof Error ? subErr.message : primaryMsg;
      }
      if (boundedSubFrom === 0n) break;
      subCursor = boundedSubFrom - 1n;
    }

    return { logs: subLogsAll, okCount, errCount, lastError };
  }
}

async function runDiscoveryScan(scanBlocks: bigint, rpcUrl: string): Promise<DiscoveredLaunch[]> {
  emitSnapshot({ loading: true, error: null, scannedBlocks: 0 });

  const latestHex = await queuedRpcPost<string>('eth_blockNumber', [], rpcUrl);
  if (!latestHex || !/^0x[0-9a-fA-F]+$/.test(latestHex)) {
    throw new Error('GIWA Sepolia RPC returned an invalid block number.');
  }
  const latestBlock = BigInt(latestHex);
  emitSnapshot({ latestBlock: Number(latestBlock) });

  const factoryLower = GIWA_LAUNCH_FACTORY_ADDRESS.toLowerCase();
  const discoveredMap = new Map<string, DiscoveredLaunch>();
  const checkedCandidates = new Set<string>();

  // Seed with any existing cached launches so UI stays populated while updating
  for (const existing of getDiscoverySnapshot().launches) {
    discoveredMap.set(existing.curveAddress.toLowerCase(), existing);
  }

  const pushVerified = (entry: DiscoveredLaunch) => {
    const key = entry.curveAddress.toLowerCase();
    const prev = discoveredMap.get(key);
    // Preserve highest known block number if pinned curve had 0
    if (prev && prev.blockNumber > entry.blockNumber) {
      entry = { ...entry, blockNumber: prev.blockNumber };
    }
    discoveredMap.set(key, entry);
    upsertSavedCurve({
      curveAddress: entry.curveAddress,
      tokenAddress: entry.tokenAddress,
      symbol: entry.symbol,
      name: entry.name,
      status: entry.status,
    });
    const sorted = Array.from(discoveredMap.values()).sort((a, b) => b.blockNumber - a.blockNumber);
    emitSnapshot({ launches: sorted });
  };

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

  while (cursor > minBlock && discoveredMap.size < MAX_DISCOVERED_CURVES) {
    const fromPrimary = cursor >= PRIMARY_CHUNK_SIZE ? cursor - PRIMARY_CHUNK_SIZE + 1n : 0n;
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
      // Collect candidate addresses from this chunk newest block first
      const chunkCandidates = new Map<string, { addr: `0x${string}`; blockNumber: number }>();
      for (const log of logs) {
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

      const sortedChunk = Array.from(chunkCandidates.values()).sort(
        (a, b) => b.blockNumber - a.blockNumber,
      );
      for (const cand of sortedChunk) {
        if (discoveredMap.size >= MAX_DISCOVERED_CURVES) {
          break;
        }
        const key = cand.addr.toLowerCase();
        checkedCandidates.add(key);
        try {
          const verified = await verifyCandidateCurve(cand, rpcUrl);
          if (verified) pushVerified(verified);
        } catch {
          // candidate is not an active ALCSegmentedPoolV4 curve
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

  const finalLaunches = Array.from(discoveredMap.values()).sort(
    (a, b) => b.blockNumber - a.blockNumber,
  );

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
  scanBlocks?: bigint;
  rpcUrl?: string;
}): Promise<DiscoveredLaunch[]> {
  const force = Boolean(options?.force);
  const scanBlocks = options?.scanBlocks ?? DEFAULT_SCAN_BLOCKS;
  const rpcUrl = options?.rpcUrl ?? GIWA_SEPOLIA_RPC_URL;

  if (!force) {
    const cached = readLocalCache(false);
    if (cached && cached.launches.length > 0) {
      emitSnapshot({
        launches: cached.launches,
        fetchedAt: cached.fetchedAt,
        loading: false,
        error: null,
      });
      return cached.launches;
    }
  }

  // Share one single in-flight promise across Ticker, Discover, Swap, Liquidity & StrictMode mounts
  if (inFlightDiscovery) {
    return inFlightDiscovery;
  }

  inFlightDiscovery = runDiscoveryScan(scanBlocks, rpcUrl)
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
