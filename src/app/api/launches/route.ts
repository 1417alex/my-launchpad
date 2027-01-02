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
import { decodeAbiStringFromData, resolveImageUrlFromMetadataUri } from '@/lib/token-metadata';
import {
  getLastSupabaseError,
  getLastSupabaseWriteError,
  getSupabaseConfig,
  readLaunchesFromSupabaseServer,
  upsertLaunchesToSupabase,
} from '@/lib/supabase-launches';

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
const LIBERTY_CONFIG_ID = (process.env.NEXT_PUBLIC_AMMORA_CONFIG_ID || '357').trim();
const LIBERTY_CONFIG_IDS = new Set([LIBERTY_CONFIG_ID, '357', '288']);

const CACHE_TTL_MS = 20_000;
// GIWA Sepolia runs ~1 block/sec (~86,400 blocks/day).
// 400,000 blocks covers ~4.6 days of launches.
const SCAN_BLOCKS = 400_000n;
const BACKFILL_SLICE_BLOCKS = 120_000n;
const PRIMARY_CHUNK = 50_000n;
const MID_FALLBACK_CHUNK = 10_000n;
const MIN_FALLBACK_CHUNK = 2_500n;
const MAX_OTHER_CURVES = 100;
const MIN_EXPECTED_CURVES_FOR_INCREMENTAL = 120;
const VERIFY_CONCURRENCY = 10;
const RPC_TIMEOUT_MS = 4_500;
const LOG_CONCURRENCY = 4;
const LOG_SCAN_BUDGET_MS = 4_000;
const BACKFILL_LOG_SCAN_BUDGET_MS = 6_500;
const TOTAL_SCAN_BUDGET_MS = 8_500;
const BACKFILL_TOTAL_SCAN_BUDGET_MS = 12_000;
const IMAGE_RESOLUTION_BUDGET_MS = 3_000;
const TIP_OVERLAP_BLOCKS = 64n;
const SUPABASE_TIMEOUT_MS = 5_000;

function sanitizeLaunchForList(item: DiscoveredLaunch): DiscoveredLaunch {
  const out: DiscoveredLaunch = { ...item };
  if (out.metadataURI) {
    const lower = out.metadataURI.toLowerCase();
    const isBloated =
      out.metadataURI.length > 512 ||
      lower.includes('base64,') ||
      (Boolean(out.imageUrl) && lower.startsWith('data:'));
    if (isBloated) {
      delete out.metadataURI;
    }
  }
  if (out.imageUrl && out.imageUrl.length > 120_000 && out.imageUrl.toLowerCase().startsWith('data:')) {
    delete out.imageUrl;
  }
  return out;
}

function sanitizePayload(payload: CachedResponse): CachedResponse {
  return {
    ...payload,
    launches: payload.launches.map(sanitizeLaunchForList),
  };
}

function hydrateMemoryFromLaunches(launches: ReadonlyArray<DiscoveredLaunch>): CachedResponse {
  let maxBlock = 0n;
  for (const item of launches) {
    const key = item.curveAddress.toLowerCase();
    cachedMap.set(key, item);
    knownCandidates.set(key, {
      addr: item.curveAddress,
      blockNumber: item.blockNumber,
      creator: item.creator,
      configId: item.configId,
      metadataURI: item.metadataURI,
    });
    const bn = BigInt(item.blockNumber);
    if (bn > maxBlock) maxBlock = bn;
  }
  if (maxBlock > 0n && (lastTipBlock === null || maxBlock > lastTipBlock)) {
    lastTipBlock = maxBlock;
  }
  const libertyCount = launches.filter((l) => Boolean(l.configId && LIBERTY_CONFIG_IDS.has(l.configId.trim()))).length;
  const sorted = [...launches].sort((a, b) => b.blockNumber - a.blockNumber);
  const minBlk = computeMinNonLibertyBlock(sorted);
  const needs = computeNeedsBackfill(sorted);
  return {
    fetchedAt: Date.now(),
    launches: sorted,
    libertyCount,
    needsBackfill: needs,
    ...(needs && minBlk !== null && minBlk > 1n ? { nextBeforeBlock: Number(minBlk - 1n) } : {}),
  };
}

interface CachedResponse {
  fetchedAt: number;
  launches: DiscoveredLaunch[];
  libertyCount: number;
  readyCount?: number;
  needsBackfill?: boolean;
  nextBeforeBlock?: number;
  backfillScanned?: {
    from: number;
    to: number;
    deepest: number;
    candidatesAdded: number;
    newVerified: number;
  };
  source?: 'cache' | 'supabase' | 'scan';
  durationMs?: number;
}

function computeNeedsBackfill(launches: ReadonlyArray<DiscoveredLaunch>): boolean {
  return (
    launches.length < MIN_EXPECTED_CURVES_FOR_INCREMENTAL ||
    !launches.some((l) => l.status === 3)
  );
}

function computeMinNonLibertyBlock(launches: ReadonlyArray<DiscoveredLaunch>): bigint | null {
  let minOther: bigint | null = null;
  let minAny: bigint | null = null;
  for (const item of launches) {
    if (!Number.isFinite(item.blockNumber) || item.blockNumber <= 0) continue;
    const bn = BigInt(Math.floor(item.blockNumber));
    if (minAny === null || bn < minAny) minAny = bn;
    if (!item.configId || !LIBERTY_CONFIG_IDS.has(item.configId.trim())) {
      if (minOther === null || bn < minOther) minOther = bn;
    }
  }
  return minOther ?? minAny;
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
  metadataURI?: string;
}

// Module-level incremental warm cache (preserves older verified curves across refreshes)
const cachedMap = new Map<string, DiscoveredLaunch>();
const knownCandidates = new Map<string, ParsedCandidate>();
let cachedPayload: CachedResponse | null = null;
let cachedAt = 0;
let lastTipBlock: bigint | null = null;
let deepestScannedBlock: bigint | null = null;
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

  const metadataURI = data.startsWith('0x') ? decodeAbiStringFromData(data, 3) : undefined;
  const bn = log.blockNumber ? Number.parseInt(log.blockNumber, 16) : 0;
  return {
    addr: curveAddr,
    blockNumber: Number.isFinite(bn) ? bn : 0,
    creator,
    configId,
    metadataURI,
  };
}

function mergeCandidate(cand: ParsedCandidate): void {
  const key = cand.addr.toLowerCase();
  const prev = knownCandidates.get(key);
  if (!prev) {
    knownCandidates.set(key, cand);
    return;
  }
  knownCandidates.set(key, {
    addr: prev.addr,
    blockNumber: Math.max(prev.blockNumber, cand.blockNumber),
    creator: cand.creator ?? prev.creator,
    configId: cand.configId !== undefined ? cand.configId : prev.configId,
    metadataURI: cand.metadataURI ?? prev.metadataURI,
  });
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

async function fetchLogsAdaptive(
  fromBlock: bigint,
  toBlock: bigint,
  rpcUrl: string,
  deadlineMs: number,
): Promise<{ logs: RawLog[]; reachedFrom: bigint; completed: boolean }> {
  const queryRange = async (from: bigint, to: bigint): Promise<RawLog[]> => {
    const logs = await rpcPost<RawLog[]>(
      'eth_getLogs',
      [
        {
          address: LAUNCH_FACTORY_ADDRESS,
          topics: [LAUNCH_CREATED_TOPIC0],
          fromBlock: toHexBlock(from),
          toBlock: toHexBlock(to),
        },
      ],
      rpcUrl,
    );
    return Array.isArray(logs) ? logs : [];
  };

  try {
    const logs = await queryRange(fromBlock, toBlock);
    return { logs, reachedFrom: fromBlock, completed: true };
  } catch {
    const span = toBlock - fromBlock + 1n;
    const step = span > MID_FALLBACK_CHUNK ? MID_FALLBACK_CHUNK : MIN_FALLBACK_CHUNK;
    const out: RawLog[] = [];
    let cursor = toBlock;
    let reachedFrom = toBlock;

    while (cursor >= fromBlock && Date.now() < deadlineMs) {
      const subFrom = cursor >= step ? cursor - step + 1n : 0n;
      const bounded = subFrom < fromBlock ? fromBlock : subFrom;
      try {
        const sub = await queryRange(bounded, cursor);
        out.push(...sub);
        reachedFrom = bounded;
      } catch {
        if (step > MIN_FALLBACK_CHUNK) {
          let innerCursor = cursor;
          while (innerCursor >= bounded && Date.now() < deadlineMs) {
            const innerFrom =
              innerCursor >= MIN_FALLBACK_CHUNK
                ? innerCursor - MIN_FALLBACK_CHUNK + 1n
                : 0n;
            const innerBounded = innerFrom < bounded ? bounded : innerFrom;
            try {
              const innerLogs = await queryRange(innerBounded, innerCursor);
              out.push(...innerLogs);
              reachedFrom = innerBounded;
            } catch {
              // Skip failing sub-range cleanly so remaining blocks still scan
            }
            if (innerBounded === 0n) break;
            innerCursor = innerBounded - 1n;
          }
        }
      }
      if (bounded === 0n) break;
      cursor = bounded - 1n;
    }

    return {
      logs: out,
      reachedFrom,
      completed: reachedFrom <= fromBlock,
    };
  }
}

async function scanBlockRangeLogs(
  fromBlock: bigint,
  toBlock: bigint,
  rpcUrl: string,
  factoryLower: string,
  deadlineMs: number,
): Promise<{ deepest: bigint; added: number }> {
  // Build newest-first 50,000-block chunks and fetch in parallel batches of 4
  const ranges: Array<{ from: bigint; to: bigint }> = [];
  let cursor = toBlock;
  while (cursor >= fromBlock) {
    const chunkFrom = cursor >= PRIMARY_CHUNK ? cursor - PRIMARY_CHUNK + 1n : 0n;
    const bounded = chunkFrom < fromBlock ? fromBlock : chunkFrom;
    ranges.push({ from: bounded, to: cursor });
    if (bounded === 0n) break;
    cursor = bounded - 1n;
  }

  let deepest = toBlock;
  let added = 0;

  for (let i = 0; i < ranges.length && Date.now() < deadlineMs; i += LOG_CONCURRENCY) {
    const batch = ranges.slice(i, i + LOG_CONCURRENCY);
    const settled = await Promise.allSettled(
      batch.map((r) => fetchLogsAdaptive(r.from, r.to, rpcUrl, deadlineMs)),
    );
    for (const res of settled) {
      if (res.status !== 'fulfilled') continue;
      for (const log of res.value.logs) {
        const parsed = parseLaunchCreatedLog(log, factoryLower);
        if (!parsed) continue;
        mergeCandidate(parsed);
        added += 1;
      }
      if (res.value.reachedFrom < deepest) {
        deepest = res.value.reachedFrom;
      }
    }
  }

  return { deepest, added };
}

async function verifyCurve(
  cand: ParsedCandidate,
  rpcUrl: string,
): Promise<DiscoveredLaunch | null> {
  const curveCalls = [
    { to: cand.addr, data: encodeCurveRead('status') },
    { to: cand.addr, data: encodeCurveRead('baseToken') },
    { to: cand.addr, data: encodeCurveRead('quoteReserve') },
    { to: cand.addr, data: encodeCurveRead('migrationQuoteThreshold') },
  ] as const;
  let curveRes = await batchEthCalls(curveCalls, rpcUrl);
  let statusHex = curveRes[0] ?? null;
  if (!statusHex || statusHex === '0x') {
    curveRes = await batchEthCalls(curveCalls, rpcUrl);
    statusHex = curveRes[0] ?? null;
  }
  if (!statusHex || statusHex === '0x') return null;
  const status = Number(decodeUint256(statusHex));
  if (!(status === 1 || status === 2 || status === 3)) return null;

  const baseTokenHex = curveRes[1] ?? null;
  if (!baseTokenHex || baseTokenHex === '0x') return null;
  const tokenAddress = decodeAddress(baseTokenHex);
  if (tokenAddress.toLowerCase() === ZERO_ADDRESS) return null;

  const quoteResHex = curveRes[2] ?? ('0x0' as `0x${string}`);
  const migQuoteHex = curveRes[3] ?? ('0x0' as `0x${string}`);

  // Reuse cached ERC-20 metadata when already known to save RPC round-trips
  const prev = cachedMap.get(cand.addr.toLowerCase());
  let symbol = prev?.symbol ?? '';
  let name = prev?.name ?? '';
  let baseDecimals = prev?.baseDecimals ?? 9;

  if (!prev || !symbol || !name) {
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
    baseDecimals = Number.isInteger(decRaw) && decRaw >= 0 && decRaw <= 18 ? decRaw : 9;
    symbol = decodeAbiString(symHex) || 'TOKEN';
    name = decodeAbiString(nameHex) || symbol;
  }

  const creator = cand.creator ?? prev?.creator;
  const configId = cand.configId !== undefined ? cand.configId : prev?.configId;
  const metadataURI = cand.metadataURI ?? prev?.metadataURI;
  const blockNumber = Math.max(cand.blockNumber, prev?.blockNumber ?? 0);

  const imageUrl = prev?.imageUrl;

  return {
    curveAddress: cand.addr,
    tokenAddress,
    symbol,
    name,
    status,
    baseDecimals,
    quoteReserve: decodeUint256(quoteResHex).toString(),
    migrationQuoteThreshold: decodeUint256(migQuoteHex).toString(),
    blockNumber,
    ...(creator ? { creator } : {}),
    ...(configId !== undefined ? { configId } : {}),
    ...(metadataURI ? { metadataURI } : {}),
    ...(imageUrl ? { imageUrl } : {}),
  };
}

async function scanLaunchesServer(
  incrementalOnly = false,
  backfillBeforeBlock: bigint | null = null,
): Promise<CachedResponse> {
  const rpcUrl = process.env.NEXT_PUBLIC_GIWA_SEPOLIA_RPC_URL || GIWA_SEPOLIA_RPC_URL;
  const startedAt = Date.now();
  const isBackfillSlice = backfillBeforeBlock !== null && backfillBeforeBlock > 0n;
  const logDeadline = startedAt + (isBackfillSlice ? BACKFILL_LOG_SCAN_BUDGET_MS : LOG_SCAN_BUDGET_MS);
  const totalDeadline = startedAt + (isBackfillSlice ? BACKFILL_TOTAL_SCAN_BUDGET_MS : TOTAL_SCAN_BUDGET_MS);
  const preVerifyCount = cachedMap.size;

  const latestHex = await rpcPost<string>('eth_blockNumber', [], rpcUrl);
  if (!latestHex || !/^0x[0-9a-fA-F]+$/.test(latestHex)) {
    throw new Error('Invalid block number from GIWA Sepolia RPC');
  }
  const latestBlock = BigInt(latestHex);
  const floorBlock = latestBlock > SCAN_BLOCKS ? latestBlock - SCAN_BLOCKS : 0n;
  const factoryLower = LAUNCH_FACTORY_ADDRESS.toLowerCase();

  // Step 1: Log discovery first
  // - If backfillBeforeBlock is supplied, walk strictly BACKWARDS into older history
  //   (not capped by the 400k default floorBlock) instead of re-scanning the tip.
  let sliceDeepest: bigint | null = null;
  let sliceFromVal = 0n;
  let sliceToVal = 0n;
  let sliceCandidatesAdded = 0;
  if (isBackfillSlice) {
    const sliceTo = backfillBeforeBlock < latestBlock ? backfillBeforeBlock : latestBlock;
    const sliceFrom = sliceTo > BACKFILL_SLICE_BLOCKS ? sliceTo - BACKFILL_SLICE_BLOCKS : 0n;
    sliceFromVal = sliceFrom;
    sliceToVal = sliceTo;
    if (sliceTo >= sliceFrom) {
      const res = await scanBlockRangeLogs(sliceFrom, sliceTo, rpcUrl, factoryLower, logDeadline);
      sliceDeepest = res.deepest;
      sliceCandidatesAdded = res.added;
      if (deepestScannedBlock === null || res.deepest < deepestScannedBlock) {
        deepestScannedBlock = res.deepest;
      }
    }
    if (lastTipBlock === null) lastTipBlock = latestBlock;
  } else if (incrementalOnly && lastTipBlock !== null) {
    const tipFrom = lastTipBlock > TIP_OVERLAP_BLOCKS ? lastTipBlock - TIP_OVERLAP_BLOCKS : 0n;
    if (latestBlock >= tipFrom) {
      await scanBlockRangeLogs(tipFrom, latestBlock, rpcUrl, factoryLower, logDeadline);
      lastTipBlock = latestBlock;
    }
  } else if (lastTipBlock === null || deepestScannedBlock === null) {
    const res = await scanBlockRangeLogs(floorBlock, latestBlock, rpcUrl, factoryLower, logDeadline);
    lastTipBlock = latestBlock;
    deepestScannedBlock = res.deepest;
  } else {
    // 1a. Always pick up newly mined blocks since last refresh (with small overlap for safety)
    const tipFrom = lastTipBlock > TIP_OVERLAP_BLOCKS ? lastTipBlock - TIP_OVERLAP_BLOCKS : 0n;
    if (latestBlock >= tipFrom) {
      await scanBlockRangeLogs(tipFrom, latestBlock, rpcUrl, factoryLower, logDeadline);
      lastTipBlock = latestBlock;
    }
    // 1b. Continue backfilling deeper into the 400k-block range if not fully covered yet
    if (deepestScannedBlock > floorBlock && Date.now() < logDeadline) {
      const backfillTo = deepestScannedBlock > 0n ? deepestScannedBlock - 1n : 0n;
      const res = await scanBlockRangeLogs(
        floorBlock,
        backfillTo,
        rpcUrl,
        factoryLower,
        logDeadline,
      );
      if (res.deepest < deepestScannedBlock) {
        deepestScannedBlock = res.deepest;
      }
    }
  }

  // Partition candidates: 100% of Liberty (configId === 288) FIRST, then recent Ammora curves
  const libertyCandidates: ParsedCandidate[] = [];
  const otherCandidates: ParsedCandidate[] = [];
  for (const cand of knownCandidates.values()) {
    if (cand.configId && LIBERTY_CONFIG_IDS.has(cand.configId.trim())) {
      libertyCandidates.push(cand);
    } else {
      otherCandidates.push(cand);
    }
  }

  libertyCandidates.sort((a, b) => b.blockNumber - a.blockNumber);
  otherCandidates.sort((a, b) => b.blockNumber - a.blockNumber);

  // Step 2: Verify metadata/live reserves for 100% of discovered Liberty curves FIRST
  for (
    let i = 0;
    i < libertyCandidates.length && Date.now() < totalDeadline;
    i += VERIFY_CONCURRENCY
  ) {
    const batch = libertyCandidates.slice(i, i + VERIFY_CONCURRENCY);
    const settled = await Promise.allSettled(batch.map((c) => verifyCurve(c, rpcUrl)));
    for (const res of settled) {
      if (res.status === 'fulfilled' && res.value) {
        cachedMap.set(res.value.curveAddress.toLowerCase(), res.value);
      }
    }
  }

  // Step 3: Verify unverified non-Liberty curves FIRST so backfills fill missing Active/Ready/Migrated curves
  const unverifiedOthers = otherCandidates.filter(
    (c) => !cachedMap.has(c.addr.toLowerCase()),
  );
  const knownOthers = otherCandidates.filter((c) =>
    cachedMap.has(c.addr.toLowerCase()),
  );
  const selectedOthers = [...unverifiedOthers, ...knownOthers].slice(0, MAX_OTHER_CURVES);
  for (
    let i = 0;
    i < selectedOthers.length && Date.now() < totalDeadline;
    i += VERIFY_CONCURRENCY
  ) {
    const batch = selectedOthers.slice(i, i + VERIFY_CONCURRENCY);
    const settled = await Promise.allSettled(batch.map((c) => verifyCurve(c, rpcUrl)));
    for (const res of settled) {
      if (res.status === 'fulfilled' && res.value) {
        cachedMap.set(res.value.curveAddress.toLowerCase(), res.value);
      }
    }
  }

  // Preserve ALL persisted/verified rows from cachedMap (do NOT truncate Supabase rows down to MAX_OTHER_CURVES)
  const merged = Array.from(cachedMap.values()).sort((a, b) => b.blockNumber - a.blockNumber);
  const libertyVerified = merged.filter((l) => Boolean(l.configId && LIBERTY_CONFIG_IDS.has(l.configId.trim())));

  // Best-effort parallel image resolution with strict 2s total wall-clock cap
  // so slow external metadata hosts never stall a cold /api/launches response.
  const needingImages = merged
    .filter((l) => !l.imageUrl && l.metadataURI)
    .sort((a, b) => {
      const aLib = a.configId && LIBERTY_CONFIG_IDS.has(a.configId.trim()) ? 1 : 0;
      const bLib = b.configId && LIBERTY_CONFIG_IDS.has(b.configId.trim()) ? 1 : 0;
      if (bLib !== aLib) return bLib - aLib;
      return b.blockNumber - a.blockNumber;
    })
    .slice(0, 25);
  if (needingImages.length > 0) {
    const resolveBatch = Promise.allSettled(
      needingImages.map(async (item) => {
        const img = await resolveImageUrlFromMetadataUri(item.metadataURI, 2_500);
        if (img) {
          item.imageUrl = img;
          const prevEntry = cachedMap.get(item.curveAddress.toLowerCase());
          if (prevEntry) {
            cachedMap.set(item.curveAddress.toLowerCase(), { ...prevEntry, imageUrl: img });
          }
        }
      }),
    );
    await Promise.race([
      resolveBatch,
      new Promise<void>((resolve) => setTimeout(resolve, IMAGE_RESOLUTION_BUDGET_MS)),
    ]);
  }

  if (merged.length > 0) {
    await upsertLaunchesToSupabase(merged, SUPABASE_TIMEOUT_MS);
  }

  const needs = computeNeedsBackfill(merged);
  const readyCount = merged.filter((l) => l.status === 3).length;
  const nextCursor =
    sliceDeepest !== null
      ? sliceDeepest > 1n
        ? Number(sliceDeepest - 1n)
        : undefined
      : deepestScannedBlock !== null && deepestScannedBlock > floorBlock && deepestScannedBlock > 1n
        ? Number(deepestScannedBlock - 1n)
        : undefined;
  const newVerified = Math.max(0, cachedMap.size - preVerifyCount);
  return {
    fetchedAt: Date.now(),
    launches: merged,
    libertyCount: libertyVerified.length,
    readyCount,
    needsBackfill: needs,
    ...((needs || isBackfillSlice) && nextCursor !== undefined ? { nextBeforeBlock: nextCursor } : {}),
    ...(isBackfillSlice
      ? {
          backfillScanned: {
            from: Number(sliceFromVal),
            to: Number(sliceToVal),
            deepest: Number(sliceDeepest ?? sliceToVal),
            candidatesAdded: sliceCandidatesAdded,
            newVerified,
          },
        }
      : {}),
  };
}

export async function GET(request: Request) {
  const reqStart = Date.now();
  const url = new URL(request.url);
  const bypassCache = url.searchParams.get('fresh') === '1';
  const isBackfill = url.searchParams.get('backfill') === '1';
  const beforeRaw = url.searchParams.get('before')?.trim() || '';
  let explicitBeforeBlock: bigint | null = null;
  if (/^\d+$/.test(beforeRaw)) {
    try {
      const parsed = BigInt(beforeRaw);
      if (parsed > 0n) explicitBeforeBlock = parsed;
    } catch {
      explicitBeforeBlock = null;
    }
  }
  const now = Date.now();

  if (
    !bypassCache &&
    !isBackfill &&
    cachedPayload &&
    cachedPayload.launches.length > 0 &&
    now - cachedAt < CACHE_TTL_MS
  ) {
    return NextResponse.json(
      {
        ...sanitizePayload(cachedPayload),
        needsBackfill: computeNeedsBackfill(cachedPayload.launches),
        source: 'cache',
        durationMs: Date.now() - reqStart,
      },
      {
        status: 200,
        headers: {
          'Cache-Control': 'public, s-maxage=30, stale-while-revalidate=120',
        },
      },
    );
  }

  // Instant cold-start path (<200ms): return Supabase rows immediately without blocking
  // on any RPC calls or image fetches. The client fires ?backfill=1 separately if needsBackfill=true.
  if (!bypassCache && !isBackfill && getSupabaseConfig()) {
    const dbRows = await readLaunchesFromSupabaseServer(SUPABASE_TIMEOUT_MS, { noStore: true });
    if (dbRows.length > 0) {
      const hydrated = hydrateMemoryFromLaunches(dbRows);
      cachedPayload = hydrated;
      cachedAt = Date.now();
      return NextResponse.json(
        {
          ...sanitizePayload(hydrated),
          source: 'supabase',
          durationMs: Date.now() - reqStart,
        },
        {
          status: 200,
          headers: {
            'Cache-Control': 'public, s-maxage=30, stale-while-revalidate=120',
          },
        },
      );
    }
  }

  // For ?backfill=1 or ?fresh=1 on a cold/partial container, seed memory from Supabase first
  // so Refresh never returns a tiny partial RPC slice instead of the full persisted catalog.
  if (
    (isBackfill || (bypassCache && cachedMap.size < MIN_EXPECTED_CURVES_FOR_INCREMENTAL)) &&
    getSupabaseConfig()
  ) {
    const dbRows = await readLaunchesFromSupabaseServer(SUPABASE_TIMEOUT_MS, { noStore: true });
    if (dbRows.length > 0) {
      hydrateMemoryFromLaunches(dbRows);
    }
  }

  if (!inFlightRefresh || bypassCache || isBackfill) {
    const useIncremental =
      bypassCache &&
      !isBackfill &&
      lastTipBlock !== null &&
      cachedMap.size >= MIN_EXPECTED_CURVES_FOR_INCREMENTAL &&
      Array.from(cachedMap.values()).some((r) => r.status === 3);
    let backfillTarget: bigint | null = null;
    if (isBackfill) {
      if (explicitBeforeBlock !== null) {
        backfillTarget = explicitBeforeBlock;
      } else {
        const minKnown = computeMinNonLibertyBlock(Array.from(cachedMap.values()));
        if (minKnown !== null && minKnown > 1n) {
          backfillTarget = minKnown - 1n;
        }
      }
    }
    const refreshPromise = scanLaunchesServer(useIncremental, backfillTarget)
      .then((fresh) => {
        if (
          fresh.launches.length > 0 &&
          (!cachedPayload || fresh.launches.length >= cachedPayload.launches.length)
        ) {
          cachedPayload = fresh;
          cachedAt = Date.now();
        }
        return fresh;
      })
      .finally(() => {
        if (inFlightRefresh === refreshPromise) {
          inFlightRefresh = null;
        }
      });
    inFlightRefresh = refreshPromise;
  }

  try {
    const data = await inFlightRefresh;
    if (data.launches.length === 0 && cachedPayload && cachedPayload.launches.length > 0) {
      return NextResponse.json(
        { ...sanitizePayload(cachedPayload), source: 'cache', stale: true },
        {
          status: 200,
          headers: {
            'Cache-Control': bypassCache ? 'no-store' : 'public, s-maxage=10, stale-while-revalidate=60',
          },
        },
      );
    }
    const supaErr = getLastSupabaseError();
    const supaWriteErr = getLastSupabaseWriteError();
    return NextResponse.json(
      {
        ...sanitizePayload(data),
        source: 'scan',
        ...(supaErr ? { supabaseError: supaErr } : {}),
        ...(supaWriteErr ? { supabaseWriteError: supaWriteErr } : {}),
        durationMs: Date.now() - reqStart,
      },
      {
        status: 200,
        headers: {
          'Cache-Control': bypassCache || isBackfill ? 'no-store' : 'public, s-maxage=30, stale-while-revalidate=120',
        },
      },
    );
  } catch {
    const supaErr = getLastSupabaseError();
    const fallback: CachedResponse & { stale: true; supabaseError?: string } = cachedPayload
      ? { ...sanitizePayload(cachedPayload), source: 'cache', stale: true }
      : {
          fetchedAt: Date.now(),
          launches: [],
          libertyCount: 0,
          source: 'scan',
          ...(supaErr ? { supabaseError: supaErr } : {}),
          stale: true,
        };
    return NextResponse.json(fallback, {
      status: 200,
      headers: {
        'Cache-Control': 'public, s-maxage=5, stale-while-revalidate=30',
      },
    });
  }
}
