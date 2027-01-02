'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Loader2,
  RefreshCw,
  Search,
  ShieldAlert,
  Sparkles,
  X,
} from 'lucide-react';
import { useWallet } from '@/components/WalletProvider';
import { useI18n } from '@/i18n/I18nProvider';
import { getExplorerAddressUrl, getExplorerTxUrl } from '@/config/chain';
import {
  ALMM_ACTIVE_BIN_SELECTORS,
  AMMORA_GIWA_ALMM_POSITION_MANAGER,
  AMMORA_GIWA_CLV3_FACTORY,
  AMMORA_GIWA_CLV3_POSITION_MANAGER,
  CLV3_POOL_CREATED_TOPIC0,
  CURVE_POOL_GETTER_SELECTORS,
  GIWA_WETH_ADDRESS,
  LAST_CURVE_ADDRESS_STORAGE_KEY,
  RPC_BUSY_MSG,
  assertAddress,
  decodeAddress,
  decodeInt24,
  decodeRevertReason,
  decodeString,
  decodeUint256,
  queuedRpcPost,
  encodeAlmmAddLiquidityToPosition,
  encodeAlmmCreatePosition,
  encodeAlmmRemoveLiquidity,
  encodeAllowance,
  encodeApprove,
  encodeBalanceOf,
  encodeClv3AddLiquidityToPosition,
  encodeClv3ClaimPositionFees,
  encodeClv3CreatePositionAndAddLiquidity,
  encodeClv3FactoryIsPool,
  encodeClv3GetPosition,
  encodeClv3RemoveAllLiquidityAndClosePosition,
  encodeClv3RemoveLiquidity,
  encodeClv3TotalPositionLiquidity,
  encodeCurveMigrate,
  encodeCurveRead,
  encodeDecimals,
  encodeErc721OwnerOf,
  encodeSymbol,
  ethCall,
  formatUnits,
  friendlyRpcError,
  isRateLimitError,
  parseUnits,
  simulateEthCall,
  waitForReceipt,
} from '@/lib/ammora-onchain-encoder';
import {
  discoverGiwaLaunches,
  getDiscoverySnapshot,
  seedDiscoveryLaunches,
  subscribeDiscoveryState,
  type DiscoveredLaunch,
} from '@/lib/discover-giwa-launches';
import { readSavedCurves, upsertSavedCurve, type SavedCurveEntry } from '@/lib/launched-tokens';
import { getEthereumProvider, shortAddress } from '@/lib/wallet';
import { emitMascotEvent } from '@/lib/mascot';

const NOT_A_CURVE_MSG =
  'This address is not an active bonding curve contract — choose a token from the dropdown or paste its curve address.';
const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000';
const ERC721_TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const CLV3_POSITION_CREATED_TOPIC = '0x15ecd1bb26f99d31758eb42d9351203cc4cec51106c3b4a52787274fc0a57f7c';
const AMMORA_V4_GRADUATION_ADAPTER = '0xf1a0f23036aae88eececd1d9205dd78c388fe263' as `0x${string}`;
// Verified live fallback if migration logs exceed RPC scan window
const KNOWN_GRADUATED_POOLS_BY_SYMBOL: Record<string, { pool: `0x${string}`; managerKind: PoolManagerKind }> = {
  LBT: { pool: '0x7D074C876ed79AC66d071Cb31D6485858219Ef32', managerKind: 'clv3' },
};
const SAFE_LOG_CHUNK_BLOCKS = 50_000n;
const MAX_LOG_LOOKBACK_BLOCKS = 250_000n;
const FACTORY_INDEX_MAX_LOOKBACK_BLOCKS = 500_000n;
const CLV3_POOL_INDEX_STORAGE_KEY = 'liberty:clv3-pool-index:v1';

interface IndexedClv3Pool {
  pool: `0x${string}`;
  quoteToken: `0x${string}`;
  blockNumber: number;
}

interface PersistedClv3PoolIndex {
  lastScannedBlock: number;
  oldestScannedBlock: number;
  entries: Record<string, IndexedClv3Pool>;
}

const clv3PoolIndex = new Map<string, IndexedClv3Pool>();
let clv3IndexLoaded = false;
let clv3IndexLastScanned = 0n;
let clv3IndexOldestScanned = 0n;

function loadClv3PoolIndexFromStorage() {
  if (clv3IndexLoaded) return;
  clv3IndexLoaded = true;
  if (typeof window === 'undefined') return;
  try {
    const raw = window.localStorage.getItem(CLV3_POOL_INDEX_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Partial<PersistedClv3PoolIndex>;
    if (typeof parsed.lastScannedBlock === 'number' && parsed.lastScannedBlock > 0) {
      clv3IndexLastScanned = BigInt(parsed.lastScannedBlock);
    }
    if (typeof parsed.oldestScannedBlock === 'number' && parsed.oldestScannedBlock > 0) {
      clv3IndexOldestScanned = BigInt(parsed.oldestScannedBlock);
    }
    if (parsed.entries && typeof parsed.entries === 'object') {
      for (const [baseLower, val] of Object.entries(parsed.entries)) {
        if (val && /^0x[0-9a-fA-F]{40}$/.test(val.pool) && /^0x[0-9a-fA-F]{40}$/.test(val.quoteToken)) {
          clv3PoolIndex.set(baseLower.toLowerCase(), {
            pool: val.pool.toLowerCase() as `0x${string}`,
            quoteToken: val.quoteToken.toLowerCase() as `0x${string}`,
            blockNumber: typeof val.blockNumber === 'number' ? val.blockNumber : 0,
          });
        }
      }
    }
  } catch {
    // ignore corrupt cache
  }
}

function saveClv3PoolIndexToStorage() {
  if (typeof window === 'undefined') return;
  try {
    const entries: Record<string, IndexedClv3Pool> = {};
    for (const [k, v] of clv3PoolIndex.entries()) {
      entries[k] = v;
    }
    const payload: PersistedClv3PoolIndex = {
      lastScannedBlock: Number(clv3IndexLastScanned),
      oldestScannedBlock: Number(clv3IndexOldestScanned),
      entries,
    };
    window.localStorage.setItem(CLV3_POOL_INDEX_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // ignore quota errors
  }
}

function indexClv3PoolCreatedLogs(logs: ReadonlyArray<LogLike & { blockNumber?: string }>): number {
  let added = 0;
  for (const log of logs) {
    const t0 = log.topics?.[0]?.toLowerCase();
    if (t0 !== CLV3_POOL_CREATED_TOPIC0) continue;
    const pool = decodeTopicAddress(log.topics?.[2]);
    if (!pool) continue;
    const data = log.data ?? '';
    if (!data.startsWith('0x') || data.length < 130) continue;
    const baseWord = data.slice(2, 66);
    const quoteWord = data.slice(66, 130);
    if (!/^0{24}[0-9a-fA-F]{40}$/i.test(baseWord) || !/^0{24}[0-9a-fA-F]{40}$/i.test(quoteWord)) continue;
    const baseLower = `0x${baseWord.slice(24).toLowerCase()}`;
    const quoteLower = `0x${quoteWord.slice(24).toLowerCase()}` as `0x${string}`;
    const blockNumber = log.blockNumber && /^0x[0-9a-fA-F]+$/.test(log.blockNumber) ? Number(BigInt(log.blockNumber)) : 0;
    const existing = clv3PoolIndex.get(baseLower);
    if (!existing || blockNumber >= existing.blockNumber) {
      clv3PoolIndex.set(baseLower, { pool: pool.toLowerCase() as `0x${string}`, quoteToken: quoteLower, blockNumber });
      added += 1;
    }
  }
  return added;
}
const MAX_UINT256 = (1n << 256n) - 1n;
const UNLIMITED_ALLOWANCE_THRESHOLD = 1n << 255n;

interface CurveStatusSnapshot {
  status: number;
  baseToken: `0x${string}`;
  quoteToken: `0x${string}`;
  baseSymbol: string;
  baseDecimals: number;
  baseReserve: bigint;
  quoteReserve: bigint;
  migrationQuoteThreshold: bigint;
  migrationBaseThreshold: bigint;
}

type LiquidityTab = 'add' | 'remove';
type AddMode = 'create' | 'existing';
type PoolFilterTab = 'ready' | 'upcoming';
type PoolManagerKind = 'clv3' | 'almm';

interface OwnedClv3Position {
  tokenId: bigint;
  liquidity: bigint;
  matchesPool: boolean;
  isLockedGraduation?: boolean;
}

interface PoolListItem {
  curveAddress: `0x${string}`;
  tokenAddress: `0x${string}`;
  symbol: string;
  name?: string;
  status: number;
  quoteReserve: bigint;
  migrationQuoteThreshold: bigint;
  progressPct: number;
  blockNumber: number;
}

function safeBigInt(val: string | undefined): bigint {
  if (!val) return 0n;
  try {
    return BigInt(val);
  } catch {
    return 0n;
  }
}

function computeProgressPct(quoteReserve: bigint, threshold: bigint): number {
  if (threshold <= 0n) return 0;
  return Math.max(0, Math.min(100, Number((quoteReserve * 10000n) / threshold) / 100));
}

function friendlyStatusBadge(status: number): { label: string; cls: string } {
  if (status === 2) {
    return { label: 'Ready to Graduate', cls: 'bg-emerald-50 text-emerald-700' };
  }
  if (status === 3) {
    return { label: 'Graduated (Pool Live)', cls: 'bg-accent-50 text-accent-600' };
  }
  return { label: 'On Bonding Curve', cls: 'bg-amber-50 text-amber-800' };
}

function isRevertLike(msg: string): boolean {
  return /revert|call exception|invalid opcode|execution reverted|missing revert data/i.test(msg);
}

const ZERO_ADDRESS_LOWER = '0x0000000000000000000000000000000000000000';

function isRevertError(err: unknown): boolean {
  if (!err) return false;
  if (typeof err === 'string') {
    return /revert|nonexistent|invalid token|not found|does not exist|call_exception|call exception|invalid opcode|missing revert data/i.test(err);
  }
  if (typeof err === 'object') {
    const obj = err as {
      code?: unknown;
      data?: unknown;
      message?: unknown;
      shortMessage?: unknown;
      reason?: unknown;
      error?: { code?: unknown; data?: unknown; message?: unknown };
      info?: { error?: { code?: unknown; data?: unknown; message?: unknown } };
    };
    const code = obj.code ?? obj.error?.code ?? obj.info?.error?.code;
    if (code === 3 || code === '3' || code === 'CALL_EXCEPTION') return true;
    const data = obj.data ?? obj.error?.data ?? obj.info?.error?.data;
    if (typeof data === 'string' && data.startsWith('0x') && data.length > 2) return true;
    const combined = [obj.message, obj.shortMessage, obj.reason, obj.error?.message, obj.info?.error?.message]
      .filter((v): v is string => typeof v === 'string')
      .join(' ');
    if (/revert|nonexistent|invalid token|not found|does not exist|call_exception|call exception|invalid opcode|missing revert data/i.test(combined)) {
      return true;
    }
  }
  return false;
}

function extractDetailedRevertInfo(err: unknown): string | null {
  const base = decodeRevertReason(err);
  if (base && base.toLowerCase() !== 'execution reverted') {
    return base;
  }
  if (err && typeof err === 'object') {
    const obj = err as {
      data?: unknown;
      message?: unknown;
      shortMessage?: unknown;
      error?: { data?: unknown; message?: unknown };
      info?: { error?: { data?: unknown; message?: unknown } };
    };
    const candidates: unknown[] = [
      obj.data,
      (obj.data as { data?: unknown } | undefined)?.data,
      obj.error?.data,
      obj.info?.error?.data,
    ];
    let hexData = '';
    for (const c of candidates) {
      if (typeof c === 'string' && /^0x[0-9a-fA-F]{8,}$/.test(c.trim())) {
        hexData = c.trim();
        break;
      }
    }
    if (!hexData) {
      const combined = [obj.error?.message, obj.info?.error?.message, obj.shortMessage, obj.message]
        .filter((v): v is string => typeof v === 'string')
        .join(' ');
      const match = combined.match(/0x[0-9a-fA-F]{8,}/);
      if (match) hexData = match[0];
    }
    if (hexData.length >= 10) {
      const sel = hexData.slice(0, 10).toLowerCase();
      if (sel === '0x08c379a0' || sel === '0x4e487b71') {
        const decoded = decodeRevertReason({ data: hexData });
        if (decoded) return decoded;
      }
      return `custom error ${sel}`;
    }
  }
  return base;
}

interface LogLike {
  address?: string;
  topics?: ReadonlyArray<string>;
  data?: string;
}

function extractCandidateAddressesFromLogs(
  logs: ReadonlyArray<LogLike>,
  excludeLower: ReadonlySet<string>,
): `0x${string}`[] {
  const out: `0x${string}`[] = [];
  const seen = new Set<string>();
  const push = (raw: string) => {
    const cleaned = raw.trim().toLowerCase();
    if (!/^0x[0-9a-f]{40}$/.test(cleaned)) return;
    if (excludeLower.has(cleaned) || seen.has(cleaned)) return;
    seen.add(cleaned);
    out.push(cleaned as `0x${string}`);
  };
  for (const log of logs) {
    if (log.address) push(log.address);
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
  }
  return out;
}

async function resolvePoolActiveBinId(poolAddr: `0x${string}`): Promise<number | null> {
  const settled = await Promise.allSettled(
    ALMM_ACTIVE_BIN_SELECTORS.map((sel) => ethCall(poolAddr, sel as `0x${string}`, undefined, true)),
  );
  for (const res of settled) {
    if (res.status !== 'fulfilled') continue;
    const binId = decodeInt24(res.value);
    if (binId !== null) return binId;
  }
  return null;
}

function padTopicAddress(addr: string): `0x${string}` {
  const clean = addr.toLowerCase().replace(/^0x/, '');
  return `0x${clean.padStart(64, '0')}` as `0x${string}`;
}

function logsTouchAddress(logs: ReadonlyArray<LogLike>, targetAddr: string): boolean {
  const target = targetAddr.toLowerCase().replace(/^0x/, '');
  const padded = target.padStart(64, '0');
  for (const log of logs) {
    if (log.address && log.address.toLowerCase().replace(/^0x/, '') === target) return true;
    for (const topic of log.topics ?? []) {
      if (topic.toLowerCase().replace(/^0x/, '') === padded) return true;
    }
    const data = log.data ?? '';
    if (data.startsWith('0x') && data.toLowerCase().includes(padded)) return true;
  }
  return false;
}

function hexContainsAddress(hex: string | undefined | null, targetAddr: string): boolean {
  if (!hex || hex === '0x') return false;
  const target = targetAddr.toLowerCase().replace(/^0x/, '');
  return hex.toLowerCase().includes(target.padStart(64, '0'));
}

function decodeTopicAddress(topic: string | undefined): `0x${string}` | null {
  if (!topic || !/^0x[0-9a-fA-F]{40,64}$/i.test(topic)) return null;
  const addr = `0x${topic.slice(-40).toLowerCase()}`;
  if (addr === ZERO_ADDRESS) return null;
  return addr as `0x${string}`;
}

function findClv3PoolInPositionCreatedLogs(
  logs: ReadonlyArray<LogLike>,
  exclude: ReadonlySet<string>,
): `0x${string}` | null {
  const managerLower = AMMORA_GIWA_CLV3_POSITION_MANAGER.toLowerCase();
  for (const log of logs) {
    if (!log.address || log.address.toLowerCase() !== managerLower) continue;
    const t0 = log.topics?.[0]?.toLowerCase();
    if (t0 !== CLV3_POSITION_CREATED_TOPIC) continue;
    const pool = decodeTopicAddress(log.topics?.[2]);
    if (pool && !exclude.has(pool.toLowerCase())) return pool;
  }
  return null;
}

async function verifyClv3IsPool(poolAddr: `0x${string}`): Promise<boolean> {
  try {
    const hex = await ethCall(AMMORA_GIWA_CLV3_FACTORY, encodeClv3FactoryIsPool(poolAddr), undefined, true);
    if (!hex || hex === '0x' || hex.length < 66) return false;
    return decodeUint256(hex) === 1n;
  } catch {
    return true; // Trust PoolCreated log if RPC view probe transiently fails
  }
}

async function resolvePoolViaClv3Factory(
  baseToken: `0x${string}`,
  quoteToken: `0x${string}`,
  exclude: ReadonlySet<string>,
  diag?: { factoryLogs: number; lastErr: string | null },
): Promise<`0x${string}` | null> {
  loadClv3PoolIndexFromStorage();
  const baseLower = baseToken.toLowerCase();
  const quoteLower = quoteToken.toLowerCase();

  const pickCached = (): `0x${string}` | null => {
    const entry = clv3PoolIndex.get(baseLower);
    if (!entry || exclude.has(entry.pool.toLowerCase())) return null;
    if (entry.quoteToken === quoteLower || !quoteLower) return entry.pool;
    return entry.pool;
  };

  // Instant <5ms cache hit
  const cachedHit = pickCached();
  if (cachedHit) return cachedHit;

  const shortErr = (err: unknown): string => {
    const raw = err instanceof Error ? err.message : String(err || 'rpc error');
    return raw.slice(0, 60);
  };

  try {
    const latestHex = await queuedRpcPost<string>('eth_blockNumber', []);
    if (!latestHex || !/^0x[0-9a-fA-F]+$/.test(latestHex)) {
      if (diag) diag.lastErr = 'bad blockNumber';
      return null;
    }
    const latest = BigInt(latestHex);

    const scanRangeWithSubchunk = async (fromBlock: bigint, toBlock: bigint) => {
      try {
        const logs = await queuedRpcPost<Array<LogLike & { blockNumber?: string }>>('eth_getLogs', [
          {
            address: AMMORA_GIWA_CLV3_FACTORY,
            topics: [CLV3_POOL_CREATED_TOPIC0],
            fromBlock: `0x${fromBlock.toString(16)}`,
            toBlock: `0x${toBlock.toString(16)}`,
          },
        ]);
        if (Array.isArray(logs) && logs.length > 0) {
          if (diag) diag.factoryLogs += logs.length;
          indexClv3PoolCreatedLogs(logs);
        }
      } catch (err) {
        // Retry in 10k-block sub-chunks if RPC rejects 50k ranges
        if (toBlock - fromBlock > 10_000n) {
          let subTo = toBlock;
          while (subTo >= fromBlock) {
            const subFrom = subTo - 10_000n > fromBlock ? subTo - 10_000n : fromBlock;
            try {
              const subLogs = await queuedRpcPost<Array<LogLike & { blockNumber?: string }>>('eth_getLogs', [
                {
                  address: AMMORA_GIWA_CLV3_FACTORY,
                  topics: [CLV3_POOL_CREATED_TOPIC0],
                  fromBlock: `0x${subFrom.toString(16)}`,
                  toBlock: `0x${subTo.toString(16)}`,
                },
              ]);
              if (Array.isArray(subLogs) && subLogs.length > 0) {
                if (diag) diag.factoryLogs += subLogs.length;
                indexClv3PoolCreatedLogs(subLogs);
              }
            } catch (subErr) {
              if (diag) diag.lastErr = shortErr(subErr);
            }
            if (subFrom === 0n) break;
            subTo = subFrom - 1n;
          }
        } else if (diag) {
          diag.lastErr = shortErr(err);
        }
      }
    };

    // 1. Scan newest blocks above lastScannedBlock in safe 50k chunks (auto 10k fallback)
    if (clv3IndexLastScanned > 0n && clv3IndexLastScanned < latest) {
      let curTo = latest;
      const floor = clv3IndexLastScanned + 1n;
      while (curTo >= floor) {
        const curFrom = curTo - SAFE_LOG_CHUNK_BLOCKS > floor ? curTo - SAFE_LOG_CHUNK_BLOCKS : floor;
        await scanRangeWithSubchunk(curFrom, curTo);
        if (curFrom === 0n) break;
        curTo = curFrom - 1n;
      }
      clv3IndexLastScanned = latest;
      saveClv3PoolIndexToStorage();
      const freshHit = pickCached();
      if (freshHit) return freshHit;
    }

    // 2. Scan backward from oldestScannedBlock (or latest) in safe 50k chunks up to 500k blocks
    const startTo = clv3IndexOldestScanned > 0n ? clv3IndexOldestScanned - 1n : latest;
    const floor = latest > FACTORY_INDEX_MAX_LOOKBACK_BLOCKS ? latest - FACTORY_INDEX_MAX_LOOKBACK_BLOCKS : 0n;
    let curTo = startTo;
    while (curTo > floor) {
      const curFrom = curTo - SAFE_LOG_CHUNK_BLOCKS > floor ? curTo - SAFE_LOG_CHUNK_BLOCKS : floor;
      await scanRangeWithSubchunk(curFrom, curTo);
      if (latest > clv3IndexLastScanned) clv3IndexLastScanned = latest;
      if (clv3IndexOldestScanned === 0n || curFrom < clv3IndexOldestScanned) {
        clv3IndexOldestScanned = curFrom;
      }
      const hit = pickCached();
      if (hit) {
        saveClv3PoolIndexToStorage();
        return hit;
      }
      if (curFrom === 0n) break;
      curTo = curFrom - 1n;
    }
    saveClv3PoolIndexToStorage();
  } catch (err) {
    if (diag) diag.lastErr = shortErr(err);
  }
  return pickCached();
}

async function fetchLogsChunked(
  filter: { address: `0x${string}`; topics?: ReadonlyArray<string | null> },
  latest: bigint,
  maxLookback: bigint = MAX_LOG_LOOKBACK_BLOCKS,
  chunkSize: bigint = SAFE_LOG_CHUNK_BLOCKS,
): Promise<LogLike[]> {
  const collected: LogLike[] = [];
  const floor = latest > maxLookback ? latest - maxLookback : 0n;
  let toBlock = latest;
  while (toBlock > floor) {
    const fromBlock = toBlock - chunkSize > floor ? toBlock - chunkSize : floor;
    try {
      const batch = await queuedRpcPost<LogLike[]>('eth_getLogs', [
        {
          ...filter,
          fromBlock: `0x${fromBlock.toString(16)}`,
          toBlock: `0x${toBlock.toString(16)}`,
        },
      ]);
      if (Array.isArray(batch) && batch.length > 0) {
        collected.push(...batch);
        break; // Stop at the newest chunk that returned matches
      }
    } catch {
      // Keep scanning older chunks if one window errors or exceeds RPC cap
    }
    if (fromBlock === 0n) break;
    toBlock = fromBlock - 1n;
  }
  return collected;
}

async function resolveGraduatedPoolAddress(
  curveAddr: `0x${string}`,
  baseToken: `0x${string}`,
  quoteToken: `0x${string}`,
  receiptLogs?: ReadonlyArray<LogLike>,
  baseSymbol?: string,
  diag?: { factoryLogs: number; curveLogs: number; lastErr: string | null },
): Promise<{
  pool: `0x${string}`;
  managerKind: PoolManagerKind;
  activeBinId: number | null;
  source: string;
} | null> {
  const localDiag = diag ?? { factoryLogs: 0, curveLogs: 0, lastErr: null };
  const exclude = new Set<string>([
    ZERO_ADDRESS,
    curveAddr.toLowerCase(),
    baseToken.toLowerCase(),
    quoteToken.toLowerCase(),
    AMMORA_GIWA_ALMM_POSITION_MANAGER.toLowerCase(),
    AMMORA_GIWA_CLV3_POSITION_MANAGER.toLowerCase(),
    AMMORA_GIWA_CLV3_FACTORY.toLowerCase(),
    AMMORA_V4_GRADUATION_ADAPTER.toLowerCase(),
  ]);

  const receiptTouchesClv3 = receiptLogs ? logsTouchAddress(receiptLogs, AMMORA_GIWA_CLV3_POSITION_MANAGER) : false;
  const receiptTouchesAlmm = receiptLogs ? logsTouchAddress(receiptLogs, AMMORA_GIWA_ALMM_POSITION_MANAGER) : false;

  // 0. Instant check: PositionCreated(tokenId, pool, owner) directly in migration receipt logs
  if (receiptLogs && receiptLogs.length > 0) {
    const directClv3Pool = findClv3PoolInPositionCreatedLogs(receiptLogs, exclude);
    if (directClv3Pool) {
      return {
        pool: directClv3Pool,
        managerKind: 'clv3',
        activeBinId: null,
        source: 'CL-V3 PositionCreated event',
      };
    }
  }

  // 1. Run curve view getters + CL-V3 PositionManager factory() lookup in parallel (~100ms, zero log limits!)
  const [getterSettled, factoryPool] = await Promise.all([
    Promise.allSettled(
      CURVE_POOL_GETTER_SELECTORS.map((sel) => ethCall(curveAddr, sel as `0x${string}`, undefined, true)),
    ),
    resolvePoolViaClv3Factory(baseToken, quoteToken, exclude, localDiag),
  ]);

  for (const res of getterSettled) {
    if (res.status !== 'fulfilled') continue;
    const hex = res.value;
    if (!hex || hex === '0x' || hex.length < 66) continue;
    const addr = decodeAddress(hex).toLowerCase() as `0x${string}`;
    if (!/^0x[0-9a-f]{40}$/.test(addr) || exclude.has(addr)) continue;
    const activeBinId = await resolvePoolActiveBinId(addr);
    const managerKind: PoolManagerKind = receiptTouchesClv3
      ? 'clv3'
      : activeBinId !== null || receiptTouchesAlmm
        ? 'almm'
        : 'clv3';
    return { pool: addr, managerKind, activeBinId, source: 'curve contract' };
  }

  if (factoryPool) {
    const valid = await verifyClv3IsPool(factoryPool);
    if (valid) {
      return {
        pool: factoryPool,
        managerKind: 'clv3',
        activeBinId: null,
        source: 'ARLConcentratedFactoryV4 PoolCreated',
      };
    }
  }

  // 2. Fallback: inspect migration receipt logs or chunked curve logs (safe 50k-block chunks up to 250k back)
  const logsToScan: LogLike[] = [];
  let cachedLatest: bigint | null = null;
  let cachedLatestHex: string | null = null;

  const ensureLatest = async () => {
    if (cachedLatest !== null && cachedLatestHex) return { latest: cachedLatest, latestHex: cachedLatestHex };
    const latestHex = await queuedRpcPost<string>('eth_blockNumber', []);
    if (!latestHex || !/^0x[0-9a-fA-F]+$/.test(latestHex)) return null;
    cachedLatest = BigInt(latestHex);
    cachedLatestHex = latestHex;
    return { latest: cachedLatest, latestHex: cachedLatestHex };
  };

  if (receiptLogs && receiptLogs.length > 0) {
    logsToScan.push(...receiptLogs);
  } else {
    try {
      const head = await ensureLatest();
      if (head) {
        const curveLogs = await fetchLogsChunked({ address: curveAddr }, head.latest);
        localDiag.curveLogs = curveLogs.length;
        if (curveLogs.length > 0) logsToScan.push(...curveLogs);
      }
    } catch {
      // ignore log probe failure
    }
  }

  // 3. Follow baseToken Transfer logs in safe 50k-block chunks: curve -> (optional AmmoraV4GraduationAdapter hop) -> pool
  const hopCandidates: `0x${string}`[] = [];
  if (logsToScan.length === 0 || !findClv3PoolInPositionCreatedLogs(logsToScan, exclude)) {
    try {
      const head = await ensureLatest();
      if (head) {
        const [fromAdapterLogs, fromCurveLogs] = await Promise.all([
          fetchLogsChunked(
            {
              address: baseToken,
              topics: [ERC721_TRANSFER_TOPIC, padTopicAddress(AMMORA_V4_GRADUATION_ADAPTER)],
            },
            head.latest,
          ),
          fetchLogsChunked(
            {
              address: baseToken,
              topics: [ERC721_TRANSFER_TOPIC, padTopicAddress(curveAddr)],
            },
            head.latest,
          ),
        ]);
        for (const log of fromAdapterLogs) {
          const toAddr = decodeTopicAddress(log.topics?.[2]);
          if (toAddr && !exclude.has(toAddr.toLowerCase())) hopCandidates.push(toAddr);
        }
        for (const log of fromCurveLogs) {
          const toAddr = decodeTopicAddress(log.topics?.[2]);
          if (toAddr && !exclude.has(toAddr.toLowerCase())) hopCandidates.push(toAddr);
        }
        logsToScan.push(...fromAdapterLogs, ...fromCurveLogs);
      }
    } catch {
      // ignore transfer probe failure
    }
  }

  // Re-check PositionCreated if new logs were pulled
  const clv3FromLogs = findClv3PoolInPositionCreatedLogs(logsToScan, exclude);
  if (clv3FromLogs) {
    return {
      pool: clv3FromLogs,
      managerKind: 'clv3',
      activeBinId: null,
      source: 'CL-V3 PositionCreated event',
    };
  }

  if (logsToScan.length > 0 || hopCandidates.length > 0) {
    const clv3InLogs = receiptTouchesClv3 || logsTouchAddress(logsToScan, AMMORA_GIWA_CLV3_POSITION_MANAGER);
    const almmInLogs = receiptTouchesAlmm || logsTouchAddress(logsToScan, AMMORA_GIWA_ALMM_POSITION_MANAGER);

    const seen = new Set<string>();
    const candidates: `0x${string}`[] = [];
    for (const cand of [...hopCandidates, ...extractCandidateAddressesFromLogs(logsToScan, exclude)]) {
      const lower = cand.toLowerCase();
      if (exclude.has(lower) || seen.has(lower)) continue;
      seen.add(lower);
      candidates.push(cand);
    }

    // Fast path: confirm bytecode exists first (lightweight eth_getCode), then classify CL-V3 vs ALMM
    const verifiedContracts: `0x${string}`[] = [];
    for (const cand of candidates.slice(0, 6)) {
      try {
        const code = await queuedRpcPost<string>('eth_getCode', [cand, 'latest']);
        if (code && code !== '0x' && code.length > 10) {
          verifiedContracts.push(cand);
        }
      } catch {
        // skip
      }
    }

    if (verifiedContracts.length > 0) {
      for (const cand of verifiedContracts) {
        const activeBinId = await resolvePoolActiveBinId(cand);
        if (activeBinId !== null && !clv3InLogs) {
          return {
            pool: cand,
            managerKind: 'almm',
            activeBinId,
            source: 'migration event logs',
          };
        }
      }

      try {
        const head = await ensureLatest();
        const topCand = verifiedContracts[0];
        if (head && topCand) {
          const pcLogs = await fetchLogsChunked(
            {
              address: AMMORA_GIWA_CLV3_POSITION_MANAGER,
              topics: [CLV3_POSITION_CREATED_TOPIC, null, padTopicAddress(topCand)],
            },
            head.latest,
          );
          if (pcLogs.length > 0) {
            return {
              pool: topCand,
              managerKind: 'clv3',
              activeBinId: null,
              source: 'CL-V3 PositionCreated event',
            };
          }
        }
      } catch {
        // non-fatal
      }

      const managerKind: PoolManagerKind = almmInLogs && !clv3InLogs ? 'almm' : 'clv3';
      return {
        pool: verifiedContracts[0]!,
        managerKind,
        activeBinId: null,
        source: hopCandidates.length > 0 ? 'migration transfer logs' : 'migration event logs',
      };
    }
  }

  // 4. Verified fallback map (e.g. if migration block is older than the RPC log scan window)
  const symKey = (baseSymbol || '').replace(/^\$+/, '').trim().toUpperCase();
  const known = KNOWN_GRADUATED_POOLS_BY_SYMBOL[symKey];
  if (known) {
    return {
      pool: known.pool,
      managerKind: known.managerKind,
      activeBinId: null,
      source: 'verified pool registry',
    };
  }

  return null;
}

const CLV3_POSITIONS_STORAGE_PREFIX = 'liberty:clv3-positions:v2:';
const CLV3_LOCKED_STORAGE_PREFIX = 'liberty:clv3-locked:v1:';
const TOKEN_OF_OWNER_BY_INDEX_SELECTOR = '0x2f745c59'; // tokenOfOwnerByIndex(address,uint256)
const POSITION_SCAN_CHUNK_BLOCKS = 10_000n;
const POSITION_SCAN_MAX_LOOKBACK_BLOCKS = 200_000n;

interface PositionDiscoveryDiag {
  nftBalance: number | null;
  transferLogs: number;
  positionCreatedLogs: number;
  lastErr: string | null;
}
const POSITION_SCAN_PER_REQ_TIMEOUT_MS = 4_000;
const POSITION_SCAN_TOTAL_DEADLINE_MS = 8_000;

interface CachedPositionRef {
  tokenId: string;
  pool?: string;
}

function readCachedPositionRefs(userAddress: string): CachedPositionRef[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(`${CLV3_POSITIONS_STORAGE_PREFIX}${userAddress.toLowerCase()}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is CachedPositionRef =>
        Boolean(item && typeof item === 'object' && typeof (item as CachedPositionRef).tokenId === 'string'),
    );
  } catch {
    return [];
  }
}

function writeCachedPositionRefs(userAddress: string, refs: CachedPositionRef[]) {
  if (typeof window === 'undefined') return;
  try {
    const seen = new Set<string>();
    const deduped: CachedPositionRef[] = [];
    for (const r of refs) {
      if (!r.tokenId || seen.has(r.tokenId)) continue;
      seen.add(r.tokenId);
      deduped.push(r);
      if (deduped.length >= 30) break;
    }
    window.localStorage.setItem(
      `${CLV3_POSITIONS_STORAGE_PREFIX}${userAddress.toLowerCase()}`,
      JSON.stringify(deduped),
    );
  } catch {
    // ignore storage quota errors
  }
}

function removeCachedPositionRef(userAddress: string, tokenId: string) {
  if (typeof window === 'undefined' || !tokenId) return;
  try {
    const remaining = readCachedPositionRefs(userAddress).filter((r) => r.tokenId !== tokenId);
    window.localStorage.setItem(
      `${CLV3_POSITIONS_STORAGE_PREFIX}${userAddress.toLowerCase()}`,
      JSON.stringify(remaining),
    );
  } catch {
    // ignore storage quota errors
  }
}

function readLockedPositionIds(userAddress: string): Set<string> {
  if (typeof window === 'undefined') return new Set();
  try {
    const raw = window.localStorage.getItem(`${CLV3_LOCKED_STORAGE_PREFIX}${userAddress.toLowerCase()}`);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((v): v is string => typeof v === 'string' && v.length > 0));
  } catch {
    return new Set();
  }
}

function addLockedPositionId(userAddress: string, tokenId: string) {
  if (typeof window === 'undefined' || !tokenId) return;
  try {
    const set = readLockedPositionIds(userAddress);
    set.add(tokenId);
    window.localStorage.setItem(
      `${CLV3_LOCKED_STORAGE_PREFIX}${userAddress.toLowerCase()}`,
      JSON.stringify(Array.from(set).slice(0, 50)),
    );
  } catch {
    // ignore storage quota errors
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error(`${label} timeout`)), ms);
    promise.then(
      (val) => {
        window.clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        window.clearTimeout(timer);
        reject(err);
      },
    );
  });
}

function extractMintedClv3TokenId(
  logs: ReadonlyArray<LogLike> | undefined,
  userAddress: string,
): bigint | null {
  if (!logs || logs.length === 0) return null;
  const managerLower = AMMORA_GIWA_CLV3_POSITION_MANAGER.toLowerCase();
  const userLower = userAddress.toLowerCase();
  // Prefer PositionCreated(tokenId, pool, owner)
  for (let i = logs.length - 1; i >= 0; i--) {
    const log = logs[i];
    if (!log?.address || log.address.toLowerCase() !== managerLower) continue;
    const t0 = log.topics?.[0]?.toLowerCase();
    if (t0 === CLV3_POSITION_CREATED_TOPIC) {
      const tidTopic = log.topics?.[1];
      if (tidTopic && /^0x[0-9a-fA-F]{1,64}$/.test(tidTopic)) {
        try {
          const tid = BigInt(tidTopic);
          if (tid > 0n) return tid;
        } catch {
          // continue
        }
      }
    }
  }
  // Fallback: ERC-721 Transfer(from, to=userAddress, tokenId)
  for (let i = logs.length - 1; i >= 0; i--) {
    const log = logs[i];
    if (!log?.address || log.address.toLowerCase() !== managerLower) continue;
    if (log.topics?.[0]?.toLowerCase() !== ERC721_TRANSFER_TOPIC) continue;
    const toAddr = decodeTopicAddress(log.topics?.[2]);
    if (!toAddr || toAddr.toLowerCase() !== userLower) continue;
    const tidTopic = log.topics?.[3];
    if (tidTopic && /^0x[0-9a-fA-F]{1,64}$/.test(tidTopic)) {
      try {
        const tid = BigInt(tidTopic);
        if (tid > 0n) return tid;
      } catch {
        // continue
      }
    }
  }
  return null;
}

async function discoverOwnedClv3Positions(
  userAddress: `0x${string}`,
  targetPoolAddress?: string,
  extraSeedTokenIds: ReadonlyArray<bigint> = [],
  diag?: PositionDiscoveryDiag,
): Promise<OwnedClv3Position[]> {
  const deadlineAt = Date.now() + POSITION_SCAN_TOTAL_DEADLINE_MS;
  const userLower = userAddress.toLowerCase();
  const poolValid = Boolean(targetPoolAddress && /^0x[0-9a-fA-F]{40}$/.test(targetPoolAddress.trim()));
  const poolClean = poolValid ? targetPoolAddress!.trim().toLowerCase() : '';

  const candidateIds: bigint[] = [];
  const seenIds = new Set<string>();
  const knownPoolMatches = new Set<string>();
  const lockedIds = readLockedPositionIds(userAddress);
  const gradAdapterLower = AMMORA_V4_GRADUATION_ADAPTER.toLowerCase();

  const pushCandidate = (tid: bigint, isPoolMatch = false) => {
    if (tid <= 0n) return;
    const key = tid.toString();
    if (isPoolMatch) knownPoolMatches.add(key);
    if (seenIds.has(key) || candidateIds.length >= 24) return;
    seenIds.add(key);
    candidateIds.push(tid);
  };

  const setErr = (err: unknown) => {
    if (!diag) return;
    const msg = err instanceof Error ? err.message : String(err || 'rpc error');
    diag.lastErr = msg.slice(0, 60);
  };

  // 0. Seed from caller-supplied IDs and localStorage cache (instant 0ms)
  for (const tid of extraSeedTokenIds) pushCandidate(tid, false);
  for (const ref of readCachedPositionRefs(userAddress)) {
    try {
      const tid = BigInt(ref.tokenId);
      const match = Boolean(poolValid && ref.pool && ref.pool.toLowerCase() === poolClean);
      pushCandidate(tid, match);
    } catch {
      // ignore invalid cached id
    }
  }

  // 1. Check balanceOf(owner) + optional ERC-721 Enumerable tokenOfOwnerByIndex(owner, i) via public RPC
  let expectedBalance: number | null = null;
  try {
    const balHex = await withTimeout(
      ethCall(AMMORA_GIWA_CLV3_POSITION_MANAGER, encodeBalanceOf(userAddress), undefined, true),
      POSITION_SCAN_PER_REQ_TIMEOUT_MS,
      'balanceOf',
    );
    if (balHex && balHex !== '0x' && balHex.length >= 66) {
      const bal = decodeUint256(balHex);
      if (diag) diag.nftBalance = Number(bal);
      if (bal === 0n) {
        writeCachedPositionRefs(userAddress, []);
        return [];
      }
      expectedBalance = Number(bal > 20n ? 20n : bal);
      const userWord = userAddress.toLowerCase().replace(/^0x/, '').padStart(64, '0');
      const enumCalls = Array.from({ length: expectedBalance }, (_, idx) => {
        const idxWord = BigInt(idx).toString(16).padStart(64, '0');
        const data = `${TOKEN_OF_OWNER_BY_INDEX_SELECTOR}${userWord}${idxWord}` as `0x${string}`;
        return withTimeout(
          ethCall(AMMORA_GIWA_CLV3_POSITION_MANAGER, data, undefined, true),
          POSITION_SCAN_PER_REQ_TIMEOUT_MS,
          'tokenOfOwnerByIndex',
        );
      });
      const enumSettled = await Promise.allSettled(enumCalls);
      for (const res of enumSettled) {
        if (res.status !== 'fulfilled' || !res.value || res.value === '0x' || res.value.length < 66) continue;
        try {
          pushCandidate(decodeUint256(res.value), false);
        } catch {
          // ignore
        }
      }
    }
  } catch (err) {
    setErr(err);
  }

  // 2. Bounded newest-first Transfer + PositionCreated log scan (10k chunks, strict 4s per-call & 8s deadline)
  const needsLogScan =
    Date.now() < deadlineAt && (expectedBalance === null || candidateIds.length < expectedBalance);
  if (needsLogScan) {
    try {
      const latestHex = await withTimeout(
        queuedRpcPost<string>('eth_blockNumber', []),
        POSITION_SCAN_PER_REQ_TIMEOUT_MS,
        'blockNumber',
      );
      if (latestHex && /^0x[0-9a-fA-F]+$/.test(latestHex)) {
        const latest = BigInt(latestHex);
        const userTopic = padTopicAddress(userAddress);
        const floor = latest > POSITION_SCAN_MAX_LOOKBACK_BLOCKS ? latest - POSITION_SCAN_MAX_LOOKBACK_BLOCKS : 0n;
        let toBlock = latest;
        while (toBlock > floor && Date.now() < deadlineAt) {
          const fromBlock = toBlock - POSITION_SCAN_CHUNK_BLOCKS > floor ? toBlock - POSITION_SCAN_CHUNK_BLOCKS : floor;
          const fromHex = `0x${fromBlock.toString(16)}`;
          const toHex = `0x${toBlock.toString(16)}`;

          const [trRes, pcRes] = await Promise.allSettled([
            withTimeout(
              queuedRpcPost<LogLike[]>('eth_getLogs', [
                {
                  address: AMMORA_GIWA_CLV3_POSITION_MANAGER,
                  topics: [ERC721_TRANSFER_TOPIC, null, userTopic],
                  fromBlock: fromHex,
                  toBlock: toHex,
                },
              ]),
              POSITION_SCAN_PER_REQ_TIMEOUT_MS,
              'Transfer logs',
            ),
            withTimeout(
              queuedRpcPost<LogLike[]>('eth_getLogs', [
                {
                  address: AMMORA_GIWA_CLV3_POSITION_MANAGER,
                  topics: [CLV3_POSITION_CREATED_TOPIC, null, null, userTopic],
                  fromBlock: fromHex,
                  toBlock: toHex,
                },
              ]),
              POSITION_SCAN_PER_REQ_TIMEOUT_MS,
              'PositionCreated logs',
            ),
          ]);

          if (trRes.status === 'fulfilled' && Array.isArray(trRes.value)) {
            if (diag) diag.transferLogs += trRes.value.length;
            for (let i = trRes.value.length - 1; i >= 0; i--) {
              const log = trRes.value[i];
              const tidTopic = log?.topics?.[3];
              if (!tidTopic || !/^0x[0-9a-fA-F]{1,64}$/.test(tidTopic)) continue;
              try {
                const tid = BigInt(tidTopic);
                const fromAddr = decodeTopicAddress(log?.topics?.[1]);
                if (fromAddr && fromAddr.toLowerCase() === gradAdapterLower) {
                  const idStr = tid.toString();
                  lockedIds.add(idStr);
                  addLockedPositionId(userAddress, idStr);
                }
                pushCandidate(tid, false);
              } catch {
                // skip
              }
            }
          } else if (trRes.status === 'rejected') {
            setErr(trRes.reason);
          }

          if (pcRes.status === 'fulfilled' && Array.isArray(pcRes.value)) {
            if (diag) diag.positionCreatedLogs += pcRes.value.length;
            for (let i = pcRes.value.length - 1; i >= 0; i--) {
              const log = pcRes.value[i];
              const tidTopic = log?.topics?.[1];
              const logPool = decodeTopicAddress(log?.topics?.[2]);
              if (!tidTopic || !/^0x[0-9a-fA-F]{1,64}$/.test(tidTopic)) continue;
              try {
                const isMatch = Boolean(poolValid && logPool && logPool.toLowerCase() === poolClean);
                pushCandidate(BigInt(tidTopic), isMatch);
              } catch {
                // skip
              }
            }
          } else if (pcRes.status === 'rejected') {
            setErr(pcRes.reason);
          }

          if (expectedBalance !== null && candidateIds.length >= expectedBalance) break;
          if (fromBlock === 0n) break;
          toBlock = fromBlock - 1n;
        }
      }
    } catch (err) {
      setErr(err);
    }
  }

  if (candidateIds.length === 0) return [];

  // 3. Verify ownership, liquidity, and pool match in parallel via public RPC
  const results = await Promise.allSettled(
    candidateIds.map(async (tokenId): Promise<{ pos: OwnedClv3Position; pool?: string } | null> => {
      let ownerVerified = false;
      try {
        const ownerHex = await withTimeout(
          ethCall(AMMORA_GIWA_CLV3_POSITION_MANAGER, encodeErc721OwnerOf(tokenId), undefined, true),
          POSITION_SCAN_PER_REQ_TIMEOUT_MS,
          'ownerOf',
        );
        if (!ownerHex || ownerHex === '0x' || ownerHex.length < 66) {
          // Empty return means burnt/nonexistent ERC-721 token
          return null;
        }
        const owner = decodeAddress(ownerHex).toLowerCase();
        if (owner === ZERO_ADDRESS_LOWER || owner !== userLower) return null;
        ownerVerified = true;
      } catch (err) {
        if (isRevertError(err)) {
          // Real contract revert on ownerOf => NFT is burnt/nonexistent; evict immediately
          return null;
        }
        setErr(err);
        // Only keep cached/seeded id on genuine network/timeout/429 errors
        ownerVerified = knownPoolMatches.has(tokenId.toString());
      }
      if (!ownerVerified) return null;

      let liquidity = 1n; // Only kept on genuine network/timeout/429 error (never on revert)
      let matchesPool = knownPoolMatches.has(tokenId.toString());
      let resolvedPool: string | undefined = matchesPool ? poolClean : undefined;

      const [liqRes, posRes] = await Promise.allSettled([
        withTimeout(
          ethCall(AMMORA_GIWA_CLV3_POSITION_MANAGER, encodeClv3TotalPositionLiquidity(tokenId), undefined, true),
          POSITION_SCAN_PER_REQ_TIMEOUT_MS,
          'totalPositionLiquidity',
        ),
        !matchesPool && poolValid
          ? withTimeout(
              ethCall(AMMORA_GIWA_CLV3_POSITION_MANAGER, encodeClv3GetPosition(tokenId), undefined, true),
              POSITION_SCAN_PER_REQ_TIMEOUT_MS,
              'getPosition',
            )
          : Promise.resolve('0x'),
      ]);
      if (liqRes.status === 'fulfilled') {
        if (!liqRes.value || liqRes.value === '0x' || liqRes.value.length < 66) {
          liquidity = 0n;
        } else {
          try {
            liquidity = decodeUint256(liqRes.value);
          } catch {
            liquidity = 0n;
          }
        }
      } else if (isRevertError(liqRes.reason)) {
        // Real contract revert on totalPositionLiquidity => position is closed/burnt
        liquidity = 0n;
      }
      if (!matchesPool && poolValid && posRes.status === 'fulfilled' && posRes.value && posRes.value !== '0x') {
        matchesPool = hexContainsAddress(posRes.value, poolClean);
        if (matchesPool) resolvedPool = poolClean;
      }

      if (liquidity <= 0n) {
        // Closed/burnt position — do not display as Active or cache in localStorage
        return null;
      }

      return {
        pos: { tokenId, liquidity, matchesPool, isLockedGraduation: lockedIds.has(tokenId.toString()) },
        pool: resolvedPool,
      };
    }),
  );

  const owned: OwnedClv3Position[] = [];
  const cacheOut: CachedPositionRef[] = [];
  for (const res of results) {
    if (res.status === 'fulfilled' && res.value) {
      owned.push(res.value.pos);
      cacheOut.push({ tokenId: res.value.pos.tokenId.toString(), pool: res.value.pool });
    }
  }

  writeCachedPositionRefs(userAddress, cacheOut);

  return owned.sort((a, b) => {
    if (Boolean(a.isLockedGraduation) !== Boolean(b.isLockedGraduation)) {
      return a.isLockedGraduation ? 1 : -1;
    }
    if (a.matchesPool !== b.matchesPool) return a.matchesPool ? -1 : 1;
    const aActive = a.liquidity > 0n ? 1 : 0;
    const bActive = b.liquidity > 0n ? 1 : 0;
    if (aActive !== bActive) return bActive - aActive;
    return b.tokenId > a.tokenId ? 1 : b.tokenId < a.tokenId ? -1 : 0;
  });
}

function LiquidityContent({ initialLaunches = [] }: { initialLaunches?: DiscoveredLaunch[] }) {
  const searchParams = useSearchParams();
  const initialCurve = searchParams.get('curve')?.trim() || '';
  const { t } = useI18n();
  const { address, isOnGiwaSepolia, connect, switchToGiwa, refreshBalance } = useWallet();

  // --- Curve Graduation state ---
  const [savedCurves, setSavedCurves] = useState<SavedCurveEntry[]>([]);
  const hasSsrLaunches = initialLaunches.length > 0;
  const seededSsrRef = useRef<boolean>(false);
  if (hasSsrLaunches && !seededSsrRef.current && typeof window !== 'undefined') {
    seededSsrRef.current = true;
    seedDiscoveryLaunches(initialLaunches);
  }
  const [discoveredLaunches, setDiscoveredLaunches] = useState<DiscoveredLaunch[]>(initialLaunches);
  const [poolFilterTab, setPoolFilterTab] = useState<PoolFilterTab>('ready');
  const [poolSearchQuery, setPoolSearchQuery] = useState('');
  const [discovering, setDiscovering] = useState(false);
  const [showManualCurve, setShowManualCurve] = useState(false);
  const [showContractDetails, setShowContractDetails] = useState(false);
  const userSelectedManuallyRef = useRef<boolean>(Boolean(initialCurve));
  const autoSelectedReadyRef = useRef<boolean>(false);
  const resolveReqIdRef = useRef<number>(0);
  const curveReqIdRef = useRef<number>(0);
  const pairReqIdRef = useRef<number>(0);
  const positionsReqIdRef = useRef<number>(0);
  const recentlyClosedPositionIdsRef = useRef<Map<string, number>>(new Map());
  const balanceRetryTimerRef = useRef<number | null>(null);

  const [curveInput, setCurveInput] = useState(initialCurve);
  const [snapshot, setSnapshot] = useState<CurveStatusSnapshot | null>(null);
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [txHash, setTxHash] = useState<`0x${string}` | null>(null);

  // --- Clean Liquidity Card state ---
  const [showOverridePanel, setShowOverridePanel] = useState(false);
  const [liqTab, setLiqTab] = useState<LiquidityTab>('add');
  const [addMode, setAddMode] = useState<AddMode>('create');
  const [showAdvanced, setShowAdvanced] = useState(false);

  const [poolManagerKind, setPoolManagerKind] = useState<PoolManagerKind>('clv3');
  const [poolAddress, setPoolAddress] = useState('');
  const [poolResolveStatus, setPoolResolveStatus] = useState<'idle' | 'loading' | 'found' | 'not_found'>('idle');
  const [poolResolveNote, setPoolResolveNote] = useState<string | null>(null);
  const [positionId, setPositionId] = useState('');
  const [ownedClv3Positions, setOwnedClv3Positions] = useState<OwnedClv3Position[]>([]);
  const [loadingOwnedPositions, setLoadingOwnedPositions] = useState(false);
  const [positionsScanCompleted, setPositionsScanCompleted] = useState(false);
  const [positionsDiag, setPositionsDiag] = useState<string | null>(null);
  const [showManualPositionId, setShowManualPositionId] = useState(false);
  const [baseAmountInput, setBaseAmountInput] = useState('');
  const [wethAmountInput, setWethAmountInput] = useState('0.001');
  const [removePct, setRemovePct] = useState<25 | 50 | 100>(100);

  // Advanced / power-user options (hidden cleanly inside accordion)
  const [binIdInput, setBinIdInput] = useState('0');
  const [minSharesInput, setMinSharesInput] = useState('0');
  const [minLiquidityInput, setMinLiquidityInput] = useState('0');
  const [rawWeiMode, setRawWeiMode] = useState(false);
  const [maxBinsOverride, setMaxBinsOverride] = useState('');

  const activePositionManager =
    poolManagerKind === 'clv3' ? AMMORA_GIWA_CLV3_POSITION_MANAGER : AMMORA_GIWA_ALMM_POSITION_MANAGER;

  // Manual Approve helper inside Advanced accordion
  const [manualApproveToken, setManualApproveToken] = useState<string>(GIWA_WETH_ADDRESS);
  const [manualApproveAmount, setManualApproveAmount] = useState('0.01');
  const [manualApproveDecimals, setManualApproveDecimals] = useState('18');

  // Auto-synced wallet balances & allowances for the pair vs ALMM PositionManager
  const [baseBalanceRaw, setBaseBalanceRaw] = useState<bigint | null>(null);
  const [wethBalanceRaw, setWethBalanceRaw] = useState<bigint | null>(null);
  const [baseAllowanceRaw, setBaseAllowanceRaw] = useState<bigint | null>(null);
  const [wethAllowanceRaw, setWethAllowanceRaw] = useState<bigint | null>(null);

  const [liqBusy, setLiqBusy] = useState(false);
  const [liqStepLabel, setLiqStepLabel] = useState<string | null>(null);
  const [liqStatusMsg, setLiqStatusMsg] = useState<string | null>(null);
  const [liqErrorMsg, setLiqErrorMsg] = useState<string | null>(null);
  const [liqTxHash, setLiqTxHash] = useState<`0x${string}` | null>(null);

  const refreshPairState = useCallback(
    async (
      snap: CurveStatusSnapshot | null,
      managerAddr: `0x${string}` = activePositionManager,
      preferPublicRpc = true,
    ) => {
      const reqId = ++pairReqIdRef.current;
      if (!address || !snap) {
        setBaseBalanceRaw(null);
        setWethBalanceRaw(null);
        setBaseAllowanceRaw(null);
        setWethAllowanceRaw(null);
        return;
      }
      try {
        const [bBalHex, wBalHex, bAllowHex, wAllowHex] = await Promise.all([
          ethCall(snap.baseToken, encodeBalanceOf(address), undefined, preferPublicRpc),
          ethCall(GIWA_WETH_ADDRESS, encodeBalanceOf(address), undefined, preferPublicRpc),
          ethCall(snap.baseToken, encodeAllowance(address, managerAddr), undefined, preferPublicRpc),
          ethCall(GIWA_WETH_ADDRESS, encodeAllowance(address, managerAddr), undefined, preferPublicRpc),
        ]);
        if (reqId !== pairReqIdRef.current) return;
        setBaseBalanceRaw(decodeUint256(bBalHex));
        setWethBalanceRaw(decodeUint256(wBalHex));
        setBaseAllowanceRaw(decodeUint256(bAllowHex));
        setWethAllowanceRaw(decodeUint256(wAllowHex));
      } catch {
        // leave previous values intact on transient RPC errors
      }
    },
    [address, activePositionManager],
  );

  const refreshOwnedPositions = useCallback(async (extraSeedIds: ReadonlyArray<bigint> = []) => {
    const reqId = ++positionsReqIdRef.current;
    if (!address || poolManagerKind !== 'clv3') {
      setOwnedClv3Positions([]);
      setLoadingOwnedPositions(false);
      setPositionsScanCompleted(false);
      return;
    }
    const getActiveClosedIds = () => {
      const now = Date.now();
      const closed = new Set<string>();
      for (const [idStr, expiresAt] of recentlyClosedPositionIdsRef.current.entries()) {
        if (expiresAt > now) {
          closed.add(idStr);
        } else {
          recentlyClosedPositionIdsRef.current.delete(idStr);
        }
      }
      return closed;
    };
    const closedAtStart = getActiveClosedIds();
    // Optimistically display cached positions in 0ms while live verification runs
    const lockedAtStart = readLockedPositionIds(address);
    const cachedRefs = readCachedPositionRefs(address).filter((ref) => !closedAtStart.has(ref.tokenId));
    if (cachedRefs.length > 0 && poolAddress.trim()) {
      const poolLower = poolAddress.trim().toLowerCase();
      const quickList: OwnedClv3Position[] = [];
      for (const ref of cachedRefs) {
        try {
          quickList.push({
            tokenId: BigInt(ref.tokenId),
            liquidity: 1n,
            matchesPool: Boolean(ref.pool && ref.pool.toLowerCase() === poolLower),
            isLockedGraduation: lockedAtStart.has(ref.tokenId),
          });
        } catch {
          // ignore
        }
      }
      if (quickList.length > 0) {
        setOwnedClv3Positions((prev) => (prev.length > 0 ? prev : quickList));
        const quickBest = quickList.find((p) => p.matchesPool && !p.isLockedGraduation);
        if (quickBest) {
          setPositionId((prev) => (prev.trim() ? prev : quickBest.tokenId.toString()));
        }
      }
    }
    setLoadingOwnedPositions(true);
    setPositionsDiag(null);
    const diag: PositionDiscoveryDiag = {
      nftBalance: null,
      transferLogs: 0,
      positionCreatedLogs: 0,
      lastErr: null,
    };
    try {
      const rawList = await discoverOwnedClv3Positions(address, poolAddress, extraSeedIds, diag);
      if (reqId !== positionsReqIdRef.current) return;
      const activeClosed = getActiveClosedIds();
      const list = rawList.filter((p) => !activeClosed.has(p.tokenId.toString()));
      setOwnedClv3Positions(list);
      setPositionsScanCompleted(true);
      if (list.length === 0) {
        const balPart = diag.nftBalance !== null ? `NFTs: ${diag.nftBalance}` : 'NFTs: ?';
        const logPart = `logs: ${diag.transferLogs}/${diag.positionCreatedLogs}`;
        const errPart = diag.lastErr ? `, err: ${diag.lastErr}` : '';
        setPositionsDiag(`${balPart}, ${logPart}${errPart}`);
      }
      const best = list.find((p) => p.matchesPool && p.liquidity > 0n && !p.isLockedGraduation);
      setPositionId((prev) => {
        const trimmed = prev.trim();
        const prevIsLocked = trimmed
          ? list.some((p) => p.tokenId.toString() === trimmed && p.isLockedGraduation)
          : false;
        if (trimmed && !activeClosed.has(trimmed) && !prevIsLocked) return prev;
        return best ? best.tokenId.toString() : '';
      });
    } finally {
      if (reqId === positionsReqIdRef.current) setLoadingOwnedPositions(false);
    }
  }, [address, poolManagerKind, poolAddress]);

  // Immediately refresh wallet + pair balances (preferring wallet RPC) and re-poll ~2s later to beat RPC lag
  const triggerPostTxRefresh = useCallback(
    (snap: CurveStatusSnapshot | null, managerAddr: `0x${string}` = activePositionManager) => {
      void refreshPairState(snap, managerAddr, false);
      void refreshBalance();
      if (poolManagerKind === 'clv3') void refreshOwnedPositions();
      if (balanceRetryTimerRef.current !== null) {
        window.clearTimeout(balanceRetryTimerRef.current);
      }
      balanceRetryTimerRef.current = window.setTimeout(() => {
        balanceRetryTimerRef.current = null;
        void refreshPairState(snap, managerAddr, false);
        void refreshBalance();
        if (poolManagerKind === 'clv3') void refreshOwnedPositions();
      }, 2000);
    },
    [activePositionManager, poolManagerKind, refreshBalance, refreshOwnedPositions, refreshPairState],
  );

  useEffect(() => {
    return () => {
      if (balanceRetryTimerRef.current !== null) {
        window.clearTimeout(balanceRetryTimerRef.current);
      }
    };
  }, []);

  const loadCurveStatus = useCallback(async (rawAddr: string, preview?: PoolListItem) => {
    const curveReqId = ++curveReqIdRef.current;
    resolveReqIdRef.current += 1;
    pairReqIdRef.current += 1;
    positionsReqIdRef.current += 1;

    setErrorMsg(null);
    setStatusMsg(null);
    setTxHash(null);
    setLiqErrorMsg(null);
    setLiqStatusMsg(null);
    setLiqTxHash(null);
    setBaseBalanceRaw(null);
    setBaseAllowanceRaw(null);
    setOwnedClv3Positions([]);
    setLoadingOwnedPositions(false);
    setPositionsScanCompleted(false);
    setPositionId('');
    setShowManualPositionId(false);
    setBaseAmountInput('');

    const trimmed = rawAddr.trim();
    if (!/^0x[0-9a-fA-F]{40}$/.test(trimmed)) {
      setSnapshot(null);
      setPoolAddress('');
      setPoolResolveStatus('idle');
      setPoolResolveNote(null);
      setErrorMsg('Enter a valid 20-byte 0x curve address.');
      return;
    }

    // Optimistic <10ms switch using cached discovery data so the previous token never lingers
    if (preview && /^0x[0-9a-fA-F]{40}$/.test(preview.tokenAddress)) {
      setSnapshot({
        status: preview.status,
        baseToken: preview.tokenAddress,
        quoteToken: GIWA_WETH_ADDRESS,
        baseSymbol: preview.symbol || 'TOKEN',
        baseDecimals: 9,
        baseReserve: 0n,
        quoteReserve: preview.quoteReserve,
        migrationQuoteThreshold: preview.migrationQuoteThreshold,
        migrationBaseThreshold: 0n,
      });
      setManualApproveToken(preview.tokenAddress);
      const previewKey = (preview.symbol || '').replace(/^\$+/, '').trim().toUpperCase();
      const knownPreview = preview.status === 3 ? KNOWN_GRADUATED_POOLS_BY_SYMBOL[previewKey] : undefined;
      if (knownPreview) {
        setPoolAddress(knownPreview.pool);
        setPoolManagerKind(knownPreview.managerKind);
        setPoolResolveStatus('found');
        setPoolResolveNote('Auto-resolved CL-V3 pool from verified pool registry.');
      } else {
        setPoolAddress('');
        setPoolResolveStatus(preview.status === 3 ? 'loading' : 'idle');
        setPoolResolveNote(
          preview.status === 3 ? 'Auto-resolving graduated pool address and type (CL-V3 / ALMM)…' : null,
        );
      }
    } else {
      setSnapshot(null);
      setPoolAddress('');
      setPoolResolveStatus('idle');
      setPoolResolveNote(null);
    }

    setBusy(true);
    try {
      const curveAddr = assertAddress(trimmed, 'Curve address');
      const statusHex = await ethCall(curveAddr, encodeCurveRead('status'), undefined, true);
      if (curveReqId !== curveReqIdRef.current) return;
      const status = Number(decodeUint256(statusHex));
      if (!(status === 1 || status === 2 || status === 3)) {
        setSnapshot(null);
        setPoolResolveStatus('idle');
        setPoolResolveNote(null);
        setErrorMsg(NOT_A_CURVE_MSG);
        return;
      }

      const baseTokenHex = await ethCall(curveAddr, encodeCurveRead('baseToken'), undefined, true);
      if (curveReqId !== curveReqIdRef.current) return;
      const baseToken = decodeAddress(baseTokenHex);
      if (baseToken.toLowerCase() === ZERO_ADDRESS) {
        setSnapshot(null);
        setPoolResolveStatus('idle');
        setPoolResolveNote(null);
        setErrorMsg(NOT_A_CURVE_MSG);
        return;
      }

      const [quoteTokenHex, baseResHex, quoteResHex, migQuoteHex, migBaseHex] = await Promise.all([
        ethCall(curveAddr, encodeCurveRead('quoteToken'), undefined, true),
        ethCall(curveAddr, encodeCurveRead('baseReserve'), undefined, true),
        ethCall(curveAddr, encodeCurveRead('quoteReserve'), undefined, true),
        ethCall(curveAddr, encodeCurveRead('migrationQuoteThreshold'), undefined, true),
        ethCall(curveAddr, encodeCurveRead('migrationBaseThreshold'), undefined, true),
      ]);

      let baseDecimals = 9;
      let baseSymbol = 'TOKEN';
      try {
        const [decHex, symHex] = await Promise.all([
          ethCall(baseToken, encodeDecimals(), undefined, true),
          ethCall(baseToken, encodeSymbol(), undefined, true),
        ]);
        const dec = Number(decodeUint256(decHex));
        if (Number.isInteger(dec) && dec >= 0 && dec <= 18) baseDecimals = dec;
        const sym = decodeString(symHex);
        if (sym) baseSymbol = sym;
      } catch {
        // keep safe defaults
      }

      if (curveReqId !== curveReqIdRef.current) return;
      const next: CurveStatusSnapshot = {
        status,
        baseToken,
        quoteToken: decodeAddress(quoteTokenHex),
        baseSymbol,
        baseDecimals,
        baseReserve: decodeUint256(baseResHex),
        quoteReserve: decodeUint256(quoteResHex),
        migrationQuoteThreshold: decodeUint256(migQuoteHex),
        migrationBaseThreshold: decodeUint256(migBaseHex),
      };
      setSnapshot(next);
      setShowOverridePanel(false);
      setManualApproveToken(baseToken);
      setManualApproveDecimals(String(baseDecimals));
      if (next.status === 3) {
        const reqId = ++resolveReqIdRef.current;
        const diag = { factoryLogs: 0, curveLogs: 0, lastErr: null as string | null };
        const fallbackKey = next.baseSymbol.replace(/^\$+/, '').trim().toUpperCase();
        const immediateKnown = KNOWN_GRADUATED_POOLS_BY_SYMBOL[fallbackKey];
        if (immediateKnown) {
          setPoolAddress(immediateKnown.pool);
          setPoolManagerKind(immediateKnown.managerKind);
          setPoolResolveStatus('found');
          setPoolResolveNote('Auto-resolved CL-V3 pool from verified pool registry.');
        } else {
          setPoolAddress('');
          setPoolResolveStatus('loading');
          setPoolResolveNote('Auto-resolving graduated pool address and type (CL-V3 / ALMM)…');
        }
        let timeoutId: number | undefined;
        const timeoutPromise = new Promise<never>((_, reject) => {
          timeoutId = window.setTimeout(() => reject(new Error('Pool lookup timed out after 45s')), 45_000);
        });
        void Promise.race([
          resolveGraduatedPoolAddress(curveAddr, next.baseToken, next.quoteToken, undefined, next.baseSymbol, diag),
          timeoutPromise,
        ])
          .then((found) => {
            if (reqId !== resolveReqIdRef.current) return; // Ignore stale response
            if (found) {
              setPoolAddress(found.pool);
              setPoolManagerKind(found.managerKind);
              setPoolResolveStatus('found');
              if (found.managerKind === 'almm' && found.activeBinId !== null) {
                setBinIdInput(String(found.activeBinId));
                setPoolResolveNote(
                  `Auto-resolved ALMM pool from ${found.source} (active Bin ID: ${found.activeBinId}).`,
                );
              } else {
                setPoolResolveNote(
                  `Auto-resolved ${found.managerKind === 'clv3' ? 'CL-V3' : 'ALMM'} pool from ${found.source}.`,
                );
              }
            } else if (!immediateKnown) {
              setPoolResolveStatus('not_found');
              const errSuffix = diag.lastErr ? `, err: ${diag.lastErr}` : '';
              setPoolResolveNote(
                `Could not auto-detect pool address (factory logs: ${diag.factoryLogs}, curve logs: ${diag.curveLogs}${errSuffix}) — paste the graduated pool address from the migration tx on GIWA Explorer.`,
              );
            }
          })
          .catch((resolveErr) => {
            if (reqId !== resolveReqIdRef.current) return;
            if (!immediateKnown) {
              const msg = resolveErr instanceof Error ? resolveErr.message : 'RPC error';
              setPoolResolveStatus('not_found');
              setPoolResolveNote(
                `Pool search stopped (${msg}) — click Refresh or paste the graduated pool address from GIWA Explorer.`,
              );
            }
          })
          .finally(() => {
            if (timeoutId !== undefined) window.clearTimeout(timeoutId);
          });
      } else {
        resolveReqIdRef.current += 1;
        setPoolAddress('');
        setPoolResolveStatus('idle');
        setPoolResolveNote(null);
      }

      const updated = upsertSavedCurve({
        curveAddress: curveAddr,
        tokenAddress: baseToken,
        symbol: baseSymbol,
        status: next.status,
      });
      setSavedCurves(updated);
      try {
        window.localStorage.setItem(LAST_CURVE_ADDRESS_STORAGE_KEY, curveAddr);
      } catch {
        // ignore storage errors
      }
    } catch (err) {
      if (curveReqId !== curveReqIdRef.current) return;
      const rawMsg = err instanceof Error ? err.message : '';
      setSnapshot(null);
      setPoolResolveStatus('idle');
      setPoolResolveNote(null);
      setErrorMsg(isRateLimitError(rawMsg) ? RPC_BUSY_MSG : NOT_A_CURVE_MSG);
    } finally {
      if (curveReqId === curveReqIdRef.current) setBusy(false);
    }
  }, []);

  const allPools = useMemo<PoolListItem[]>(() => {
    const byAddress = new Map<string, PoolListItem>();

    // Seed from live discovered launches (richer metadata: reserves, thresholds, blockNumber)
    for (const item of discoveredLaunches) {
      const qr = safeBigInt(item.quoteReserve);
      const thr = safeBigInt(item.migrationQuoteThreshold);
      byAddress.set(item.curveAddress.toLowerCase(), {
        curveAddress: item.curveAddress,
        tokenAddress: item.tokenAddress,
        symbol: item.symbol || 'TOKEN',
        name: item.name,
        status: item.status,
        quoteReserve: qr,
        migrationQuoteThreshold: thr,
        progressPct: computeProgressPct(qr, thr),
        blockNumber: item.blockNumber || 0,
      });
    }

    // Merge local saved / freshly graduated curves so local status overrides stay instant
    for (const saved of savedCurves) {
      const key = saved.curveAddress.toLowerCase();
      const existing = byAddress.get(key);
      if (existing) {
        const nextStatus =
          typeof saved.status === 'number' && saved.status > existing.status ? saved.status : existing.status;
        byAddress.set(key, {
          ...existing,
          symbol: saved.symbol || existing.symbol,
          name: saved.name || existing.name,
          status: nextStatus,
        });
      } else {
        byAddress.set(key, {
          curveAddress: saved.curveAddress,
          tokenAddress: saved.tokenAddress,
          symbol: saved.symbol || 'TOKEN',
          name: saved.name,
          status: typeof saved.status === 'number' ? saved.status : 1,
          quoteReserve: 0n,
          migrationQuoteThreshold: 0n,
          progressPct: 0,
          blockNumber: 0,
        });
      }
    }

    return Array.from(byAddress.values());
  }, [discoveredLaunches, savedCurves]);

  const readyPools = useMemo<PoolListItem[]>(() => {
    return allPools
      .filter((p) => p.status === 3)
      .sort((a, b) => {
        if (b.quoteReserve !== a.quoteReserve) return b.quoteReserve > a.quoteReserve ? 1 : -1;
        return b.blockNumber - a.blockNumber;
      });
  }, [allPools]);

  const upcomingCurves = useMemo<PoolListItem[]>(() => {
    return allPools
      .filter((p) => p.status !== 3)
      .sort((a, b) => {
        // Pin status === 2 (Ready to Graduate) right at the top
        const aReady = a.status === 2 ? 1 : 0;
        const bReady = b.status === 2 ? 1 : 0;
        if (bReady !== aReady) return bReady - aReady;
        // Sort closest to 100% graduation first
        if (b.progressPct !== a.progressPct) return b.progressPct - a.progressPct;
        if (b.quoteReserve !== a.quoteReserve) return b.quoteReserve > a.quoteReserve ? 1 : -1;
        return b.blockNumber - a.blockNumber;
      });
  }, [allPools]);

  const visiblePools = poolFilterTab === 'ready' ? readyPools : upcomingCurves;

  const filteredVisiblePools = useMemo(() => {
    const q = poolSearchQuery.trim().toLowerCase();
    if (!q) return visiblePools;
    const activeCurveLower = curveInput.trim().toLowerCase();
    const activePoolLower = poolAddress.trim().toLowerCase();
    return visiblePools.filter((c) => {
      const sym = (c.symbol || '').toLowerCase();
      const name = (c.name || '').toLowerCase();
      const curveAddr = (c.curveAddress || '').toLowerCase();
      const tokenAddr = (c.tokenAddress || '').toLowerCase();
      const knownPool = (KNOWN_GRADUATED_POOLS_BY_SYMBOL[sym.toUpperCase()]?.pool || '').toLowerCase();
      const extraPool = curveAddr && curveAddr === activeCurveLower ? activePoolLower : '';
      return (
        sym.includes(q) ||
        name.includes(q) ||
        curveAddr.includes(q) ||
        tokenAddr.includes(q) ||
        knownPool.includes(q) ||
        (extraPool !== '' && extraPool.includes(q))
      );
    });
  }, [visiblePools, poolSearchQuery, curveInput, poolAddress]);

  const runDiscovery = useCallback(async (force = false) => {
    setDiscovering(true);
    try {
      await discoverGiwaLaunches({ force });
      setSavedCurves(readSavedCurves());
    } catch (err) {
      setSavedCurves(readSavedCurves());
      const rawMsg = err instanceof Error ? err.message : '';
      if (isRateLimitError(rawMsg)) {
        setErrorMsg(RPC_BUSY_MSG);
      }
    } finally {
      setDiscovering(false);
    }
  }, []);

  // Subscribe to the shared pub/sub discovery store for live streaming updates
  useEffect(() => {
    const initialSnap = getDiscoverySnapshot();
    if (initialSnap.launches.length > 0) {
      setDiscoveredLaunches(initialSnap.launches);
    }
    setDiscovering(hasSsrLaunches ? false : initialSnap.loading);

    const unsubscribe = subscribeDiscoveryState((nextSnap) => {
      if (nextSnap.launches.length > 0) {
        setDiscoveredLaunches(nextSnap.launches);
      }
      setDiscovering(nextSnap.loading);
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    const local = readSavedCurves();
    setSavedCurves(local);
    if (initialCurve) {
      userSelectedManuallyRef.current = true;
      setCurveInput(initialCurve);
      void loadCurveStatus(initialCurve);
    }
    // Cold-tab fast path: hydrate immediately from CDN-cached /api/launches (no ?fresh=1)
    // so /liquidity populates all Ready Pools & Upcoming Curves in <200ms even without SSR seed.
    let cancelled = false;
    void fetch('/api/launches')
      .then((res) => (res.ok ? res.json() : null))
      .then((json: { launches?: DiscoveredLaunch[] } | null) => {
        if (!cancelled && json && Array.isArray(json.launches) && json.launches.length > 0) {
          seedDiscoveryLaunches(json.launches);
        }
      })
      .catch(() => {
        // non-fatal: discoverGiwaLaunches handles fallback cleanly
      });
    if (hasSsrLaunches) {
      void discoverGiwaLaunches({ silent: true });
    } else {
      void runDiscovery(false);
    }
    return () => {
      cancelled = true;
    };
  }, [hasSsrLaunches, initialCurve, loadCurveStatus, runDiscovery]);

  // Auto-select the first Ready Pool whenever pools stream in if nothing is manually selected yet
  useEffect(() => {
    if (userSelectedManuallyRef.current) return;
    if (readyPools.length > 0 && !autoSelectedReadyRef.current) {
      const topReady = readyPools[0];
      if (!topReady) return;
      autoSelectedReadyRef.current = true;
      setCurveInput(topReady.curveAddress);
      void loadCurveStatus(topReady.curveAddress, topReady);
    }
  }, [readyPools, loadCurveStatus]);

  // If the user explicitly passed ?curve=..., sync the filter tab once its status loads
  useEffect(() => {
    if (!initialCurve || !snapshot) return;
    setPoolFilterTab(snapshot.status === 3 ? 'ready' : 'upcoming');
  }, [initialCurve, snapshot]);

  useEffect(() => {
    void refreshPairState(snapshot, activePositionManager);
  }, [address, snapshot, activePositionManager, refreshPairState]);

  useEffect(() => {
    if (!address || poolManagerKind !== 'clv3' || snapshot?.status !== 3 || !poolAddress.trim()) {
      positionsReqIdRef.current += 1;
      setOwnedClv3Positions([]);
      setLoadingOwnedPositions(false);
      return;
    }
    void refreshOwnedPositions();
  }, [address, poolManagerKind, poolAddress, snapshot?.status, refreshOwnedPositions]);

  async function handleGraduate() {
    setErrorMsg(null);
    setStatusMsg(null);
    setTxHash(null);
    const provider = getEthereumProvider();
    if (!provider || !address) {
      setErrorMsg('Connect your browser wallet first.');
      return;
    }
    if (!snapshot || snapshot.status !== 2) {
      setErrorMsg('This token is not ready to graduate yet (funding must reach 100%).');
      return;
    }

    setBusy(true);
    try {
      const curveAddr = assertAddress(curveInput, 'Curve address');
      const data = encodeCurveMigrate();

      try {
        await simulateEthCall(address, curveAddr, data);
      } catch (simErr) {
        const reason = decodeRevertReason(simErr);
        throw new Error(reason ? `Graduation simulation failed: ${reason}` : 'Graduation simulation reverted.');
      }

      const hash = (await provider.request({
        method: 'eth_sendTransaction',
        params: [
          {
            from: address,
            to: curveAddr,
            data,
            value: '0x0' as `0x${string}`,
          },
        ],
      })) as `0x${string}`;

      setTxHash(hash);
      setStatusMsg('Graduating token to ALMM pool on GIWA Sepolia...');
      emitMascotEvent({ state: 'pending', key: 'txPending' });
      const receipt = await waitForReceipt(hash);
      if (!receipt) {
        setStatusMsg('Graduation transaction is still pending — check explorer below.');
      } else if (receipt.status !== '0x1') {
        setStatusMsg(null);
        setErrorMsg('Graduation transaction reverted on-chain.');
        emitMascotEvent({ state: 'error', key: 'txError' });
      } else {
        setStatusMsg('Token graduated! Pool is now live on ALMM.');
        emitMascotEvent({ state: 'success', key: 'txSuccess' });
        const updatedList = upsertSavedCurve({
          curveAddress: curveAddr,
          tokenAddress: snapshot.baseToken,
          symbol: snapshot.baseSymbol,
          status: 3,
        });
        setSavedCurves(updatedList);
        setSnapshot({ ...snapshot, status: 3 });
        setPoolFilterTab('ready');
        setCurveInput(curveAddr);
        userSelectedManuallyRef.current = true;
        setPoolResolveStatus('loading');
        setPoolResolveNote('Auto-resolving graduated pool address and type from migration tx…');
        void resolveGraduatedPoolAddress(
          curveAddr,
          snapshot.baseToken,
          snapshot.quoteToken,
          receipt.logs,
          snapshot.baseSymbol,
        ).then((found) => {
          if (found) {
            setPoolAddress(found.pool);
            setPoolManagerKind(found.managerKind);
            setPoolResolveStatus('found');
            if (found.managerKind === 'almm' && found.activeBinId !== null) {
              setBinIdInput(String(found.activeBinId));
              setPoolResolveNote(
                `Auto-resolved ALMM pool from ${found.source} (active Bin ID: ${found.activeBinId}).`,
              );
            } else {
              setPoolResolveNote(
                `Auto-resolved ${found.managerKind === 'clv3' ? 'CL-V3' : 'ALMM'} pool from ${found.source}.`,
              );
            }
          }
        });
        void loadCurveStatus(curveAddr);
        void runDiscovery(true);
        void refreshBalance();
      }
    } catch (err) {
      setErrorMsg(friendlyRpcError(err, 'Graduation failed.'));
      emitMascotEvent({ state: 'error', key: 'txError' });
    } finally {
      setBusy(false);
    }
  }

  function applyPairPreset(asset: 'base' | 'weth', pct: 25 | 50 | 100) {
    if (!snapshot) return;
    const rawBal = asset === 'base' ? baseBalanceRaw : wethBalanceRaw;
    const dec = asset === 'base' ? snapshot.baseDecimals : 18;
    const sym = asset === 'base' ? snapshot.baseSymbol : 'WETH';
    if (!rawBal || rawBal <= 0n) {
      setLiqErrorMsg(`No ${sym} balance in your connected wallet.`);
      return;
    }
    const rawAmt = pct === 100 ? rawBal : (rawBal * BigInt(pct)) / 100n;
    const formatted = rawWeiMode ? rawAmt.toString() : formatUnits(rawAmt, dec, dec);
    if (asset === 'base') setBaseAmountInput(formatted);
    else setWethAmountInput(formatted);
    setLiqErrorMsg(null);
  }

  // Determine exact required approvals for current Add Liquidity amounts
  let parsedBaseAmt = 0n;
  let parsedWethAmt = 0n;
  let baseNeedsApproval = false;
  let wethNeedsApproval = false;
  try {
    if (snapshot && baseAmountInput.trim()) {
      parsedBaseAmt = rawWeiMode
        ? BigInt(baseAmountInput.trim())
        : parseUnits(baseAmountInput.trim(), snapshot.baseDecimals);
      if (parsedBaseAmt > 0n && baseAllowanceRaw !== null && baseAllowanceRaw < parsedBaseAmt) {
        baseNeedsApproval = true;
      }
    }
  } catch {
    parsedBaseAmt = 0n;
  }
  try {
    if (wethAmountInput.trim()) {
      parsedWethAmt = rawWeiMode ? BigInt(wethAmountInput.trim()) : parseUnits(wethAmountInput.trim(), 18);
      if (parsedWethAmt > 0n && wethAllowanceRaw !== null && wethAllowanceRaw < parsedWethAmt) {
        wethNeedsApproval = true;
      }
    }
  } catch {
    parsedWethAmt = 0n;
  }

  const approvalsNeededCount = (baseNeedsApproval ? 1 : 0) + (wethNeedsApproval ? 1 : 0);

  async function handleAddLiquidity() {
    setLiqErrorMsg(null);
    setLiqStatusMsg(null);
    setLiqTxHash(null);
    const provider = getEthereumProvider();
    if (!provider || !address) {
      setLiqErrorMsg('Connect your browser wallet first.');
      return;
    }
    if (!snapshot) {
      setLiqErrorMsg('Select a token first.');
      return;
    }

    setLiqBusy(true);
    try {
      const baseDec = snapshot.baseDecimals;
      const baseAmt = baseAmountInput.trim()
        ? rawWeiMode
          ? BigInt(baseAmountInput.trim())
          : parseUnits(baseAmountInput.trim(), baseDec)
        : 0n;
      const wethAmt = wethAmountInput.trim()
        ? rawWeiMode
          ? BigInt(wethAmountInput.trim())
          : parseUnits(wethAmountInput.trim(), 18)
        : 0n;

      if (baseAmt <= 0n && wethAmt <= 0n) {
        throw new Error(`Enter an amount of ${snapshot.baseSymbol} or WETH greater than 0.`);
      }

      if (addMode === 'create') {
        assertAddress(poolAddress, 'Graduated pool address');
      } else {
        const idCheck = BigInt(positionId.trim() || '0');
        if (idCheck <= 0n) {
          throw new Error('Enter a valid Position ID (positive integer).');
        }
      }

      const managerAddr = activePositionManager;
      const binId = Number.parseInt(binIdInput.trim() || '0', 10);
      if (poolManagerKind === 'almm' && (!Number.isInteger(binId) || binId < -8388608 || binId > 8388607)) {
        throw new Error('Bin ID must be a valid int24 integer.');
      }
      const minimumShares = BigInt(minSharesInput.trim() || '0');
      const minimumLiquidity = BigInt(minLiquidityInput.trim() || '0');

      // Sequential Rabby-style auto-approvals for whichever tokens need it
      const tokensToApprove: Array<{
        symbol: string;
        token: `0x${string}`;
        needed: bigint;
        decimals: number;
        isBase: boolean;
      }> = [];

      if (baseAmt > 0n) {
        let curAllow = baseAllowanceRaw ?? 0n;
        try {
          const hex = await ethCall(
            snapshot.baseToken,
            encodeAllowance(address, managerAddr),
            undefined,
            true,
          );
          curAllow = decodeUint256(hex);
          setBaseAllowanceRaw(curAllow);
        } catch {
          // keep cached allowance
        }
        if (curAllow < baseAmt) {
          tokensToApprove.push({
            symbol: snapshot.baseSymbol,
            token: snapshot.baseToken,
            needed: baseAmt,
            decimals: baseDec,
            isBase: true,
          });
        }
      }

      if (wethAmt > 0n) {
        let curAllow = wethAllowanceRaw ?? 0n;
        try {
          const hex = await ethCall(
            GIWA_WETH_ADDRESS,
            encodeAllowance(address, managerAddr),
            undefined,
            true,
          );
          curAllow = decodeUint256(hex);
          setWethAllowanceRaw(curAllow);
        } catch {
          // keep cached allowance
        }
        if (curAllow < wethAmt) {
          tokensToApprove.push({
            symbol: 'WETH',
            token: GIWA_WETH_ADDRESS,
            needed: wethAmt,
            decimals: 18,
            isBase: false,
          });
        }
      }

      const totalSteps = tokensToApprove.length + 1;
      for (let i = 0; i < tokensToApprove.length; i++) {
        const item = tokensToApprove[i];
        if (!item) continue;
        const stepNum = i + 1;
        setLiqStepLabel(`Approving ${item.symbol} (${stepNum}/${totalSteps})...`);
        setLiqStatusMsg(`Step ${stepNum}/${totalSteps}: Confirm ${item.symbol} approval in your wallet...`);

        const approveData = encodeApprove(managerAddr, MAX_UINT256);
        let aHash: `0x${string}`;
        try {
          aHash = (await provider.request({
            method: 'eth_sendTransaction',
            params: [
              {
                from: address,
                to: item.token,
                data: approveData,
                value: '0x0' as `0x${string}`,
              },
            ],
          })) as `0x${string}`;
        } catch (err) {
          const code = (err as { code?: number })?.code;
          if (code === 4001) {
            throw new Error(`Approval for ${item.symbol} canceled. Deposit was not submitted.`);
          }
          throw new Error(friendlyRpcError(err, `Failed to approve ${item.symbol}.`));
        }

        setLiqTxHash(aHash);
        const receipt = await waitForReceipt(aHash);
        if (!receipt) {
          throw new Error(`${item.symbol} approval is still pending — wait for confirmation and click again.`);
        }
        if (receipt.status !== '0x1') {
          throw new Error(`${item.symbol} approval transaction reverted on-chain.`);
        }

        if (item.isBase) setBaseAllowanceRaw(MAX_UINT256);
        else setWethAllowanceRaw(MAX_UINT256);
      }

      // Final step: deposit liquidity automatically
      setLiqStepLabel(totalSteps > 1 ? `Adding Liquidity (${totalSteps}/${totalSteps})...` : 'Adding Liquidity...');
      setLiqStatusMsg('Simulating liquidity deposit on GIWA Sepolia...');

      const deadline = BigInt(Math.floor(Date.now() / 1000) + 1200);
      let data: `0x${string}`;
      if (poolManagerKind === 'clv3') {
        data =
          addMode === 'create'
            ? encodeClv3CreatePositionAndAddLiquidity({
                pool: assertAddress(poolAddress, 'Graduated pool address'),
                baseAmount: baseAmt,
                quoteAmount: wethAmt,
                minimumLiquidity,
                recipient: address,
                deadline,
              })
            : encodeClv3AddLiquidityToPosition({
                tokenId: BigInt(positionId.trim()),
                baseAmount: baseAmt,
                quoteAmount: wethAmt,
                minimumLiquidity,
                deadline,
              });
      } else {
        const deposits = [{ binId, baseAmount: baseAmt, quoteAmount: wethAmt, minimumShares }];
        data =
          addMode === 'create'
            ? encodeAlmmCreatePosition({
                pool: assertAddress(poolAddress, 'Graduated pool address'),
                deposits,
                recipient: address,
                deadline,
              })
            : encodeAlmmAddLiquidityToPosition({
                tokenId: BigInt(positionId.trim()),
                deposits,
                deadline,
              });
      }

      try {
        await simulateEthCall(address, managerAddr, data);
      } catch (simErr) {
        const reason = decodeRevertReason(simErr);
        const isGenericRevert = !reason || /^execution reverted$/i.test(reason.trim());
        throw new Error(
          isGenericRevert
            ? addMode === 'existing'
              ? `Deposit simulation reverted — verify that you own this ${poolManagerKind === 'clv3' ? 'CL-V3' : 'ALMM'} Position ID and that it belongs to the selected pool, or switch to Create New Position.`
              : poolManagerKind === 'clv3'
                ? 'Deposit simulation reverted — verify the graduated CL-V3 pool address, token approvals, and balances.'
                : 'Deposit simulation reverted — verify the graduated ALMM pool address, Bin ID, and token balances.'
            : `Deposit simulation reverted: ${reason}`,
        );
      }

      setLiqStatusMsg('Confirm liquidity deposit in your wallet...');
      let hash: `0x${string}`;
      try {
        hash = (await provider.request({
          method: 'eth_sendTransaction',
          params: [
            {
              from: address,
              to: managerAddr,
              data,
              value: '0x0' as `0x${string}`,
            },
          ],
        })) as `0x${string}`;
      } catch (sendErr) {
        const code = (sendErr as { code?: number })?.code;
        if (code === 4001) {
          throw new Error(
            'Approvals are saved! Deposit signature was canceled — click Add Liquidity anytime to finish in 1 click.',
          );
        }
        throw sendErr;
      }

      setLiqTxHash(hash);
      setLiqStatusMsg('Deposit broadcast on GIWA Sepolia. Waiting for confirmation...');
      emitMascotEvent({ state: 'pending', key: 'txPending' });
      const receipt = await waitForReceipt(hash);
      if (!receipt) {
        setLiqStatusMsg('Transaction still pending — track it on the explorer link below.');
      } else if (receipt.status !== '0x1') {
        setLiqStatusMsg(null);
        setLiqErrorMsg('Liquidity deposit reverted on-chain.');
        emitMascotEvent({ state: 'error', key: 'txError' });
      } else {
        setLiqErrorMsg(null);
        setLiqStatusMsg(t.liquidity.liquidityAddedSuccess);
        emitMascotEvent({ state: 'success', key: 'txSuccess' });
        setBaseAmountInput('');
        if (poolManagerKind === 'clv3') {
          const mintedId = extractMintedClv3TokenId(receipt.logs, address);
          if (mintedId !== null) {
            const mintedStr = mintedId.toString();
            const poolLower = poolAddress.trim().toLowerCase();
            setPositionId(mintedStr);
            const existingRefs = readCachedPositionRefs(address);
            writeCachedPositionRefs(address, [{ tokenId: mintedStr, pool: poolLower || undefined }, ...existingRefs]);
            setOwnedClv3Positions((prev) => {
              const filtered = prev.filter((p) => p.tokenId !== mintedId);
              return [{ tokenId: mintedId, liquidity: 1n, matchesPool: Boolean(poolLower) }, ...filtered];
            });
            void refreshOwnedPositions([mintedId]);
          }
        }
        triggerPostTxRefresh(snapshot, managerAddr);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (isRevertLike(msg)) {
        setLiqErrorMsg(decodeRevertReason(err) || 'Liquidity deposit reverted on-chain.');
      } else {
        setLiqErrorMsg(friendlyRpcError(err, 'Failed to add liquidity.'));
      }
      emitMascotEvent({ state: 'error', key: 'txError' });
    } finally {
      setLiqStepLabel(null);
      setLiqBusy(false);
    }
  }

  async function handleRemoveLiquidity() {
    setLiqErrorMsg(null);
    setLiqStatusMsg(null);
    setLiqTxHash(null);
    const provider = getEthereumProvider();
    if (!provider || !address) {
      setLiqErrorMsg('Connect your browser wallet first.');
      return;
    }

    setLiqBusy(true);
    setLiqStepLabel(t.liquidity.removingLiquidity);
    try {
      const id = BigInt(positionId.trim() || '0');
      if (id <= 0n) {
        throw new Error('Enter a valid Position ID.');
      }
      const managerAddr = activePositionManager;
      const deadline = BigInt(Math.floor(Date.now() / 1000) + 1200);
      let data: `0x${string}`;

      if (poolManagerKind === 'clv3') {
        if (removePct === 100) {
          data = encodeClv3RemoveAllLiquidityAndClosePosition({
            tokenId: id,
            minimumBaseAmount: 0n,
            minimumQuoteAmount: 0n,
            recipient: address,
            deadline,
          });
        } else {
          const totalHex = await ethCall(
            AMMORA_GIWA_CLV3_POSITION_MANAGER,
            encodeClv3TotalPositionLiquidity(id),
            undefined,
            true,
          );
          const totalLiq = decodeUint256(totalHex);
          if (totalLiq <= 0n) {
            throw new Error('This CL-V3 position currently has 0 liquidity.');
          }
          const liquidityToRemove = (totalLiq * BigInt(removePct)) / 100n;
          data = encodeClv3RemoveLiquidity({
            tokenId: id,
            liquidity: liquidityToRemove > 0n ? liquidityToRemove : 1n,
            minimumBaseAmount: 0n,
            minimumQuoteAmount: 0n,
            recipient: address,
            deadline,
          });
        }
      } else {
        const computedBins = maxBinsOverride.trim()
          ? Number.parseInt(maxBinsOverride.trim(), 10)
          : removePct === 100
            ? 16
            : removePct === 50
              ? 8
              : 4;
        if (!Number.isInteger(computedBins) || computedBins <= 0 || computedBins > 65535) {
          throw new Error('Max bins must be between 1 and 65535.');
        }
        data = encodeAlmmRemoveLiquidity({
          tokenId: id,
          maxBins: computedBins,
          recipient: address,
          deadline,
        });
      }

      try {
        await simulateEthCall(address, managerAddr, data);
      } catch (simErr) {
        let diagSuffix = '';
        if (poolManagerKind === 'clv3') {
          let isDeadOrClosed = false;
          let ownerStatus = '?';
          let liqStatus = '?';
          let poolStatus = '';
          try {
            const ownerHex = await withTimeout(
              ethCall(AMMORA_GIWA_CLV3_POSITION_MANAGER, encodeErc721OwnerOf(id), undefined, true),
              POSITION_SCAN_PER_REQ_TIMEOUT_MS,
              'ownerOf',
            );
            if (!ownerHex || ownerHex === '0x' || ownerHex.length < 66) {
              isDeadOrClosed = true;
              ownerStatus = 'empty';
            } else {
              const owner = decodeAddress(ownerHex).toLowerCase();
              if (owner === ZERO_ADDRESS_LOWER) {
                isDeadOrClosed = true;
                ownerStatus = 'burnt';
              } else if (owner !== address.toLowerCase()) {
                isDeadOrClosed = true;
                ownerStatus = `other(${owner.slice(0, 6)}…${owner.slice(-4)})`;
              } else {
                ownerStatus = 'ok';
              }
            }
          } catch (ownerErr) {
            if (isRevertError(ownerErr)) {
              isDeadOrClosed = true;
              ownerStatus = 'reverted';
            }
          }
          if (!isDeadOrClosed) {
            try {
              const liqHex = await withTimeout(
                ethCall(AMMORA_GIWA_CLV3_POSITION_MANAGER, encodeClv3TotalPositionLiquidity(id), undefined, true),
                POSITION_SCAN_PER_REQ_TIMEOUT_MS,
                'totalPositionLiquidity',
              );
              if (!liqHex || liqHex === '0x' || liqHex.length < 66) {
                isDeadOrClosed = true;
                liqStatus = '0';
              } else {
                const liqVal = decodeUint256(liqHex);
                liqStatus = liqVal.toString();
                if (liqVal <= 0n) isDeadOrClosed = true;
              }
            } catch (liqErr) {
              if (isRevertError(liqErr)) {
                isDeadOrClosed = true;
                liqStatus = 'reverted';
              }
            }
          }
          if (isDeadOrClosed) {
            const closedStr = id.toString();
            recentlyClosedPositionIdsRef.current.set(closedStr, Date.now() + 15_000);
            removeCachedPositionRef(address, closedStr);
            const remaining = ownedClv3Positions.filter((p) => p.tokenId.toString() !== closedStr);
            setOwnedClv3Positions((prev) => prev.filter((p) => p.tokenId.toString() !== closedStr));
            const nextBest = remaining.find((p) => p.matchesPool && p.liquidity > 0n && !p.isLockedGraduation);
            setPositionId(nextBest ? nextBest.tokenId.toString() : '');
            throw new Error(t.liquidity.positionAlreadyClosed.replace('{id}', closedStr));
          }
          // Not burnt and liq > 0n: read getPosition to verify pool match for diagnostics
          const selectedPoolClean = poolAddress.trim().toLowerCase();
          if (/^0x[0-9a-f]{40}$/.test(selectedPoolClean)) {
            try {
              const posHex = await withTimeout(
                ethCall(AMMORA_GIWA_CLV3_POSITION_MANAGER, encodeClv3GetPosition(id), undefined, true),
                POSITION_SCAN_PER_REQ_TIMEOUT_MS,
                'getPosition',
              );
              if (posHex && posHex !== '0x') {
                const matched = hexContainsAddress(posHex, selectedPoolClean);
                poolStatus = matched ? ', poolMatch=yes' : ', poolMatch=no';
              }
            } catch {
              // ignore optional diag error
            }
          }
          diagSuffix = ` [#${id.toString()}: owner=${ownerStatus}, liq=${liqStatus}${poolStatus}]`;
          if (ownerStatus === 'ok' && liqStatus !== '?' && liqStatus !== '0' && liqStatus !== 'reverted' && removePct === 100) {
            const lockedStr = id.toString();
            addLockedPositionId(address, lockedStr);
            setOwnedClv3Positions((prev) =>
              prev.map((p) => (p.tokenId.toString() === lockedStr ? { ...p, isLockedGraduation: true } : p)),
            );
            throw new Error(`${t.liquidity.graduationLockedNotice}${diagSuffix}`);
          }
        }
        const reason = extractDetailedRevertInfo(simErr);
        throw new Error(
          reason
            ? `Remove simulation reverted: ${reason}${diagSuffix}`
            : `Remove simulation reverted — confirm you own this Position ID.${diagSuffix}`,
        );
      }

      const hash = (await provider.request({
        method: 'eth_sendTransaction',
        params: [
          {
            from: address,
            to: managerAddr,
            data,
            value: '0x0' as `0x${string}`,
          },
        ],
      })) as `0x${string}`;

      setLiqTxHash(hash);
      setLiqStatusMsg('Removal broadcast on GIWA Sepolia. Waiting for confirmation...');
      const receipt = await waitForReceipt(hash);
      if (!receipt) {
        setLiqStatusMsg('Removal still pending — check explorer below.');
      } else if (receipt.status !== '0x1') {
        setLiqStatusMsg(null);
        setLiqErrorMsg('Remove liquidity transaction reverted on-chain.');
        emitMascotEvent({ state: 'error', key: 'txError' });
      } else {
        setLiqErrorMsg(null);
        setLiqStatusMsg(t.liquidity.liquidityRemovedSuccess);
        emitMascotEvent({ state: 'success', key: 'txSuccess' });
        if (poolManagerKind === 'clv3' && removePct === 100) {
          const closedStr = id.toString();
          recentlyClosedPositionIdsRef.current.set(closedStr, Date.now() + 15_000);
          removeCachedPositionRef(address, closedStr);
          const remaining = ownedClv3Positions.filter((p) => p.tokenId.toString() !== closedStr);
          setOwnedClv3Positions((prev) => prev.filter((p) => p.tokenId.toString() !== closedStr));
          const nextBest = remaining.find((p) => p.matchesPool && p.liquidity > 0n && !p.isLockedGraduation);
          setPositionId(nextBest ? nextBest.tokenId.toString() : '');
        }
        triggerPostTxRefresh(snapshot, managerAddr);
      }
    } catch (err) {
      setLiqErrorMsg(friendlyRpcError(err, 'Failed to remove liquidity.'));
      emitMascotEvent({ state: 'error', key: 'txError' });
    } finally {
      setLiqStepLabel(null);
      setLiqBusy(false);
    }
  }

  async function handleClaimFees() {
    setLiqErrorMsg(null);
    setLiqStatusMsg(null);
    setLiqTxHash(null);
    const provider = getEthereumProvider();
    if (!provider || !address) {
      setLiqErrorMsg('Connect your browser wallet first.');
      return;
    }

    setLiqBusy(true);
    setLiqStepLabel('Claiming Fees...');
    try {
      const id = BigInt(positionId.trim() || '0');
      if (id <= 0n) {
        throw new Error('Enter or pick a valid CL-V3 Position ID first.');
      }
      const data = encodeClv3ClaimPositionFees({
        tokenId: id,
        recipient: address,
      });

      try {
        await simulateEthCall(address, AMMORA_GIWA_CLV3_POSITION_MANAGER, data);
      } catch (simErr) {
        const reason = decodeRevertReason(simErr);
        throw new Error(
          reason
            ? `Claim fees simulation reverted: ${reason}`
            : 'Claim fees simulation reverted — confirm you own this CL-V3 Position ID.',
        );
      }

      const hash = (await provider.request({
        method: 'eth_sendTransaction',
        params: [
          {
            from: address,
            to: AMMORA_GIWA_CLV3_POSITION_MANAGER,
            data,
            value: '0x0' as `0x${string}`,
          },
        ],
      })) as `0x${string}`;

      setLiqTxHash(hash);
      setLiqStatusMsg('Claim fees broadcast on GIWA Sepolia. Waiting for confirmation...');
      const receipt = await waitForReceipt(hash);
      if (!receipt) {
        setLiqStatusMsg('Claim fees still pending — check explorer below.');
      } else if (receipt.status !== '0x1') {
        setLiqStatusMsg(null);
        setLiqErrorMsg('Claim fees transaction reverted on-chain.');
        emitMascotEvent({ state: 'error', key: 'txError' });
      } else {
        setLiqErrorMsg(null);
        setLiqStatusMsg(t.liquidity.feesClaimedSuccess);
        emitMascotEvent({ state: 'success', key: 'txSuccess' });
        triggerPostTxRefresh(snapshot, AMMORA_GIWA_CLV3_POSITION_MANAGER);
      }
    } catch (err) {
      setLiqErrorMsg(friendlyRpcError(err, 'Failed to claim fees.'));
      emitMascotEvent({ state: 'error', key: 'txError' });
    } finally {
      setLiqStepLabel(null);
      setLiqBusy(false);
    }
  }

  async function handleManualApprove() {
    setLiqErrorMsg(null);
    setLiqStatusMsg(null);
    setLiqTxHash(null);
    const provider = getEthereumProvider();
    if (!provider || !address) {
      setLiqErrorMsg('Connect your browser wallet first.');
      return;
    }

    setLiqBusy(true);
    try {
      const tokenAddr = assertAddress(manualApproveToken, 'Token address');
      const dec = Number.parseInt(manualApproveDecimals, 10);
      if (!Number.isInteger(dec) || dec < 0 || dec > 18) {
        throw new Error('Decimals must be between 0 and 18.');
      }
      const amt = parseUnits(manualApproveAmount, dec);
      if (amt <= 0n) {
        throw new Error('Enter an approval amount greater than 0.');
      }
      const data = encodeApprove(activePositionManager, amt);
      const hash = (await provider.request({
        method: 'eth_sendTransaction',
        params: [
          {
            from: address,
            to: tokenAddr,
            data,
            value: '0x0' as `0x${string}`,
          },
        ],
      })) as `0x${string}`;

      setLiqTxHash(hash);
      setLiqStatusMsg('Approval broadcast. Waiting for confirmation...');
      const receipt = await waitForReceipt(hash);
      if (!receipt) {
        setLiqStatusMsg('Approval still pending — check explorer below.');
      } else if (receipt.status !== '0x1') {
        setLiqStatusMsg(null);
        setLiqErrorMsg('Manual approval reverted.');
      } else {
        setLiqStatusMsg(
          `Approved ${manualApproveAmount} tokens for ${poolManagerKind === 'clv3' ? 'CL-V3' : 'ALMM'} PositionManager.`,
        );
        triggerPostTxRefresh(snapshot, activePositionManager);
      }
    } catch (err) {
      setLiqErrorMsg(friendlyRpcError(err, 'Approval failed.'));
    } finally {
      setLiqBusy(false);
    }
  }

  const progressPct =
    snapshot && snapshot.migrationQuoteThreshold > 0n
      ? Math.max(
          0,
          Math.min(
            100,
            Number((snapshot.quoteReserve * 10000n) / snapshot.migrationQuoteThreshold) / 100,
          ),
        )
      : 0;

  const badge = snapshot ? friendlyStatusBadge(snapshot.status) : null;
  const selectedCatalogPool = allPools.find(
    (p) => p.curveAddress.toLowerCase() === curveInput.trim().toLowerCase(),
  );
  const isGraduated = snapshot ? snapshot.status === 3 : selectedCatalogPool?.status === 3;
  const showLiquidityForm = isGraduated || showOverridePanel;
  const resolvingPool = poolResolveStatus === 'loading';
  const refreshBusy = discovering || busy || resolvingPool;

  const activeCurveHref = curveInput.trim() ? `/swap?curve=${curveInput.trim()}` : '/swap';

  return (
    <div className="min-w-0 space-y-6 overflow-x-hidden">
      {/* CARD 1 — Token Graduation (Curve → Pool) */}
      <section className="space-y-5 rounded-xl border border-graphite-100 bg-surface p-5 lg:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-graphite-900 lg:text-lg">
              Token Graduation (Curve → Pool)
            </h2>
            <p className="mt-0.5 text-xs text-graphite-500 sm:text-sm">
              Track bonding curve funding progress. Once WETH reaches 100%, anyone can graduate the token to its live ALMM pool.
            </p>
          </div>
          {badge && (
            <span className={`shrink-0 rounded-full px-3 py-1 text-xs font-medium ${badge.cls}`}>
              {badge.label}
            </span>
          )}
        </div>

        {/* Clean Filter Tabs: Ready Pools (default) vs Upcoming Curves */}
        <div className="space-y-3">
          <div className="inline-flex flex-wrap gap-1 rounded-lg border border-graphite-100 bg-canvas p-1">
            <button
              type="button"
              onClick={() => setPoolFilterTab('ready')}
              className={`rounded-md px-3.5 py-1.5 text-xs font-medium transition ${
                poolFilterTab === 'ready'
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'text-graphite-700 hover:bg-surface hover:text-graphite-900'
              }`}
            >
              {t.liquidity.readyPools} ({readyPools.length})
            </button>
            <button
              type="button"
              onClick={() => setPoolFilterTab('upcoming')}
              className={`rounded-md px-3.5 py-1.5 text-xs font-medium transition ${
                poolFilterTab === 'upcoming'
                  ? 'bg-accent-600 text-white shadow-sm'
                  : 'text-graphite-700 hover:bg-surface hover:text-graphite-900'
              }`}
            >
              {t.liquidity.upcomingCurves} ({upcomingCurves.length})
            </button>
          </div>

          {/* Friendly empty/loading state when Ready Pools has 0 graduated pools in scan window */}
          {poolFilterTab === 'ready' && readyPools.length === 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-graphite-100 bg-canvas p-4">
              <div className="space-y-0.5">
                <p className="text-xs font-medium text-graphite-900 sm:text-sm">
                  {discovering ? 'Scanning GIWA Sepolia for graduated pools…' : 'No graduated pools found yet'}
                </p>
                <p className="text-xs text-graphite-500">
                  {discovering
                    ? 'Newly discovered Ready Pools will appear and auto-select automatically as they stream in.'
                    : 'No curves in the current scan window have graduated to ALMM yet. Check upcoming curves or refresh to scan again.'}
                </p>
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setPoolFilterTab('upcoming');
                    const firstUpcoming = upcomingCurves[0];
                    if (!curveInput.trim() && firstUpcoming) {
                      userSelectedManuallyRef.current = true;
                      setCurveInput(firstUpcoming.curveAddress);
                      void loadCurveStatus(firstUpcoming.curveAddress);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-accent-600 px-3.5 py-2 text-xs font-medium text-white transition hover:bg-accent-500"
                >
                  View Upcoming Curves
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  disabled={refreshBusy}
                  onClick={() => void runDiscovery(true)}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-xs font-medium transition disabled:cursor-wait ${
                    resolvingPool
                      ? 'border-accent-500 bg-accent-50 text-accent-600 shadow-[0_0_12px_rgba(124,58,237,0.22)]'
                      : 'border-graphite-100 bg-surface text-graphite-700 hover:border-accent-600 hover:text-accent-600 disabled:opacity-50'
                  }`}
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${refreshBusy ? 'animate-spin' : ''}`} />
                  {resolvingPool && !busy ? t.liquidity.searchingPool : 'Refresh'}
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative min-w-[200px] flex-1">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-graphite-400" />
                  <input
                    type="text"
                    value={poolSearchQuery}
                    onChange={(e) => setPoolSearchQuery(e.target.value)}
                    placeholder="Search ticker, name, or 0x address..."
                    aria-label="Search pools by ticker, name, or address"
                    className="w-full rounded-lg border border-graphite-100 bg-canvas py-2 pl-9 pr-8 text-xs sm:text-sm text-graphite-900 placeholder:text-graphite-400 focus:border-accent-600 focus:outline-none"
                  />
                  {poolSearchQuery && (
                    <button
                      type="button"
                      onClick={() => setPoolSearchQuery('')}
                      aria-label="Clear search"
                      className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-graphite-400 hover:bg-graphite-100 hover:text-graphite-700"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
                {poolSearchQuery.trim() && (
                  <span className="shrink-0 text-xs text-graphite-500">
                    Showing {filteredVisiblePools.length} of {visiblePools.length}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-end gap-2.5">
              <label className="min-w-[220px] flex-1 space-y-1.5">
                <span className="text-xs font-medium text-graphite-700">
                  {poolFilterTab === 'ready' ? t.liquidity.selectReadyPool : t.liquidity.selectCurve}
                </span>
                <select
                  value={
                    filteredVisiblePools.some((c) => c.curveAddress.toLowerCase() === curveInput.trim().toLowerCase())
                      ? curveInput.trim()
                      : ''
                  }
                  onChange={(e) => {
                    const val = e.target.value;
                    if (val) {
                      userSelectedManuallyRef.current = true;
                      setCurveInput(val);
                      const picked = filteredVisiblePools.find(
                        (c) => c.curveAddress.toLowerCase() === val.toLowerCase(),
                      );
                      void loadCurveStatus(val, picked);
                    }
                  }}
                  className="w-full rounded-lg border border-graphite-100 bg-canvas px-3 py-2.5 text-xs sm:text-sm text-graphite-900 focus:border-accent-600 focus:outline-none"
                >
                  {filteredVisiblePools.length === 0 ? (
                    <option value="">
                      {poolSearchQuery.trim()
                        ? 'No matching pools found'
                        : discovering
                          ? 'Scanning live curves…'
                          : 'No curves found yet'}
                    </option>
                  ) : (
                    <option value="">
                      {poolFilterTab === 'ready' ? 'Choose a graduated pool…' : 'Choose an upcoming curve…'}
                    </option>
                  )}
                  {filteredVisiblePools.map((c) => (
                    <option key={c.curveAddress} value={c.curveAddress}>
                      {c.status === 2 ? '★ Ready to Graduate — ' : ''}
                      {c.symbol} —{' '}
                      {c.quoteReserve > 0n
                        ? `${formatUnits(c.quoteReserve, 18, 4)} WETH${c.status !== 3 ? ` (${c.progressPct.toFixed(0)}%)` : ' • Pool Live'}`
                        : c.status === 3
                          ? 'Pool Live'
                          : shortAddress(c.curveAddress)}
                    </option>
                  ))}
                </select>
              </label>

              <button
                type="button"
                disabled={refreshBusy}
                onClick={() => {
                  void runDiscovery(true);
                  if (curveInput.trim()) void loadCurveStatus(curveInput);
                }}
                className={`inline-flex h-[42px] shrink-0 items-center gap-1.5 rounded-lg border px-3.5 text-xs font-medium transition disabled:cursor-wait ${
                  resolvingPool
                    ? 'border-accent-500 bg-accent-50 text-accent-600 shadow-[0_0_12px_rgba(124,58,237,0.22)]'
                    : 'border-graphite-100 bg-canvas text-graphite-700 hover:border-accent-600 hover:text-accent-600 disabled:opacity-50'
                }`}
              >
                <RefreshCw className={`h-3.5 w-3.5 ${refreshBusy ? 'animate-spin' : ''}`} />
                {resolvingPool && !busy ? t.liquidity.searchingPool : 'Refresh'}
              </button>
              </div>
            </div>
          )}

          <button
            type="button"
            onClick={() => setShowManualCurve((prev) => !prev)}
            className="inline-flex items-center gap-1 text-xs text-graphite-500 hover:text-accent-600"
          >
            {showManualCurve ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
            {t.liquidity.pasteCurveAddress}
          </button>

          {showManualCurve && (
            <div className="flex flex-wrap gap-2">
              <input
                type="text"
                dir="ltr"
                value={curveInput}
                onChange={(e) => setCurveInput(e.target.value)}
                placeholder="0x... curve address"
                className="min-w-[240px] flex-1 rounded-lg border border-graphite-100 bg-canvas px-3 py-2 font-mono text-xs text-graphite-900"
              />
              <button
                type="button"
                disabled={busy}
                onClick={() => void loadCurveStatus(curveInput)}
                className="rounded-lg bg-accent-600 px-4 py-2 text-xs font-medium text-white hover:bg-accent-500 disabled:opacity-50"
              >
                Load Token
              </button>
            </div>
          )}
        </div>

        {/* Clean Progress Bar + Status-Aware Action */}
        {snapshot && (
          <div className="space-y-4 rounded-xl border border-graphite-100 bg-canvas p-4 lg:p-5">
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm">
                <span className="font-medium text-graphite-700">
                  WETH raised:{' '}
                  <strong dir="ltr" className="font-mono text-graphite-900">
                    {formatUnits(snapshot.quoteReserve, 18, 4)} /{' '}
                    {formatUnits(snapshot.migrationQuoteThreshold, 18, 4)} WETH
                  </strong>
                </span>
                <span dir="ltr" className="font-mono font-semibold text-accent-600">
                  {progressPct.toFixed(2)}%
                </span>
              </div>
              <div className="h-2.5 overflow-hidden rounded-full bg-graphite-100">
                <div
                  className={`h-full rounded-full transition-all ${
                    snapshot.status === 2 || snapshot.status === 3 ? 'bg-emerald-500' : 'bg-accent-600'
                  }`}
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              {snapshot.status === 1 && (
                <>
                  <p className="text-xs sm:text-sm text-graphite-500">
                    Trading on bonding curve. Once WETH reaches 100%, anyone can graduate{' '}
                    <strong className="text-graphite-900">{snapshot.baseSymbol}</strong> to the ALMM pool.
                  </p>
                  <Link
                    href={activeCurveHref}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-accent-600 px-4 py-2 text-xs sm:text-sm font-medium text-white transition hover:bg-accent-500"
                  >
                    Go to Swap
                    <ArrowRight className="h-4 w-4" />
                  </Link>
                </>
              )}

              {snapshot.status === 2 && (
                <>
                  <p className="text-xs sm:text-sm text-emerald-700">
                    Target reached! <strong className="text-emerald-800">{snapshot.baseSymbol}</strong> is ready to graduate to its live ALMM pool.
                  </p>
                  {!address ? (
                    <button
                      type="button"
                      onClick={() => void connect()}
                      className="rounded-lg bg-emerald-600 px-4 py-2 text-xs sm:text-sm font-medium text-white hover:bg-emerald-500"
                    >
                      Connect Wallet to Graduate
                    </button>
                  ) : !isOnGiwaSepolia ? (
                    <button
                      type="button"
                      onClick={() => void switchToGiwa()}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-4 py-2 text-xs sm:text-sm font-medium text-white hover:bg-amber-500"
                    >
                      <ShieldAlert className="h-4 w-4" />
                      Switch to GIWA Sepolia
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleGraduate()}
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs sm:text-sm font-medium text-white transition hover:bg-emerald-500 disabled:opacity-50"
                    >
                      <Sparkles className="h-4 w-4" />
                      {busy ? 'Graduating...' : 'Graduate to Pool'}
                    </button>
                  )}
                </>
              )}

              {snapshot.status === 3 && (
                <div className="flex items-center gap-2 text-xs sm:text-sm font-medium text-emerald-700">
                  <CheckCircle2 className="h-4 w-4" />
                  {t.liquidity.poolLiveReady}
                </div>
              )}
            </div>

            {/* Collapsed Contract Details */}
            <div className="border-t border-graphite-100 pt-2.5">
              <button
                type="button"
                onClick={() => setShowContractDetails((prev) => !prev)}
                className="inline-flex items-center gap-1 text-xs text-graphite-500 hover:text-accent-600"
              >
                {showContractDetails ? (
                  <ChevronDown className="h-3.5 w-3.5" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5" />
                )}
                {t.liquidity.contractDetails}
              </button>

              {showContractDetails && (
                <div
                  dir="ltr"
                  className="mt-2.5 grid grid-cols-1 gap-2 rounded-lg border border-graphite-100 bg-surface p-3 font-mono text-[11px] text-graphite-500 sm:grid-cols-2"
                >
                  <div>
                    baseToken:{' '}
                    <a
                      href={getExplorerAddressUrl(snapshot.baseToken)}
                      target="_blank"
                      rel="noreferrer"
                      className="text-accent-600 hover:underline"
                    >
                      {shortAddress(snapshot.baseToken)}
                    </a>
                  </div>
                  <div>
                    quoteToken:{' '}
                    <a
                      href={getExplorerAddressUrl(snapshot.quoteToken)}
                      target="_blank"
                      rel="noreferrer"
                      className="text-accent-600 hover:underline"
                    >
                      {shortAddress(snapshot.quoteToken)}
                    </a>
                  </div>
                  <div>
                    baseReserve: {formatUnits(snapshot.baseReserve, snapshot.baseDecimals, 4)} {snapshot.baseSymbol}
                  </div>
                  <div>
                    migrationBaseThreshold: {formatUnits(snapshot.migrationBaseThreshold, snapshot.baseDecimals, 4)}{' '}
                    {snapshot.baseSymbol}
                  </div>
                  <div>status(): {snapshot.status}</div>
                  <div>decimals: {snapshot.baseDecimals}</div>
                </div>
              )}
            </div>
          </div>
        )}

        {statusMsg && (
          <p className="rounded-lg border border-accent-100 bg-accent-50 p-3 text-xs text-graphite-700">
            {statusMsg}
          </p>
        )}
        {errorMsg && (
          <p className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800">{errorMsg}</p>
        )}
        {txHash && (
          <a
            href={getExplorerTxUrl(txHash)}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-xs font-medium text-accent-600 hover:underline"
          >
            View transaction {shortAddress(txHash)} <ExternalLink className="h-3.5 w-3.5" />
          </a>
        )}
      </section>

      {/* CARD 2 — Add / Remove Liquidity (Auto-wired, Zero Jargon) */}
      <section className="space-y-5 rounded-xl border border-graphite-100 bg-surface p-5 lg:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-graphite-900 lg:text-lg">
              {t.liquidity.cardTitle}
            </h2>
            <p className="mt-0.5 text-xs text-graphite-500 sm:text-sm">
              {t.liquidity.cardSubtitle}
            </p>
          </div>
          {isGraduated && (
            <div className="flex items-center gap-2">
              <span className="rounded-full border border-graphite-100 bg-canvas px-2.5 py-1 font-mono text-[11px] font-medium text-graphite-700">
                {poolManagerKind === 'clv3' ? 'CL-V3' : 'ALMM'}
              </span>
              <span className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-medium text-emerald-700">
                Pool Live
              </span>
            </div>
          )}
        </div>

        {/* If still on bonding curve, guide user calmly instead of dumping raw ABI form */}
        {!showLiquidityForm ? (
          <div className="space-y-4 rounded-xl border border-graphite-100 bg-canvas p-5 text-center sm:p-6">
            <p className="text-sm font-medium text-graphite-900">
              Pools open after graduation. You can buy/sell this token on Swap right now.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3">
              <Link
                href={activeCurveHref}
                className="inline-flex items-center gap-1.5 rounded-lg bg-accent-600 px-4 py-2 text-xs sm:text-sm font-medium text-white transition hover:bg-accent-500"
              >
                Go to Swap
                <ArrowRight className="h-4 w-4" />
              </Link>
              <button
                type="button"
                onClick={() => setShowOverridePanel(true)}
                className="rounded-lg border border-graphite-100 bg-surface px-3.5 py-2 text-xs font-medium text-graphite-500 transition hover:border-accent-600 hover:text-accent-600"
              >
                Use Advanced ALMM Panel anyway
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-5">
            {!isGraduated && showOverridePanel && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs text-amber-900">
                <span>
                  Viewing manual ALMM controls for an already-graduated pool ({snapshot?.baseSymbol || 'selected token'} is still on its bonding curve).
                </span>
                <button
                  type="button"
                  onClick={() => setShowOverridePanel(false)}
                  className="font-medium underline"
                >
                  Hide
                </button>
              </div>
            )}

            {/* Two clean tabs: Add Liquidity | Remove Liquidity */}
            <div className="grid grid-cols-2 rounded-xl bg-canvas p-1 text-xs sm:text-sm font-medium">
              <button
                type="button"
                onClick={() => {
                  setLiqTab('add');
                  setLiqErrorMsg(null);
                  setLiqStatusMsg(null);
                }}
                className={`rounded-lg py-2.5 transition ${
                  liqTab === 'add' ? 'bg-surface text-accent-600 shadow-sm' : 'text-graphite-500 hover:text-graphite-900'
                }`}
              >
                {t.liquidity.addTab}
              </button>
              <button
                type="button"
                onClick={() => {
                  setLiqTab('remove');
                  setLiqErrorMsg(null);
                  setLiqStatusMsg(null);
                }}
                className={`rounded-lg py-2.5 transition ${
                  liqTab === 'remove' ? 'bg-surface text-accent-600 shadow-sm' : 'text-graphite-500 hover:text-graphite-900'
                }`}
              >
                {t.liquidity.removeTab}
              </button>
            </div>

            {!address ? (
              <button
                type="button"
                onClick={() => void connect()}
                className="w-full rounded-lg bg-accent-600 px-4 py-3 text-sm font-medium text-white hover:bg-accent-500"
              >
                Connect Wallet to Manage Liquidity
              </button>
            ) : !isOnGiwaSepolia ? (
              <button
                type="button"
                onClick={() => void switchToGiwa()}
                className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-amber-600 px-4 py-3 text-sm font-medium text-white hover:bg-amber-500"
              >
                <ShieldAlert className="h-4 w-4" />
                Switch to GIWA Sepolia (91342)
              </button>
            ) : null}

            {liqTab === 'add' ? (
              <div className="space-y-4">
                {/* Friendly Create vs Existing choice */}
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => setAddMode('create')}
                    className={`rounded-lg border px-3 py-1.5 font-medium transition ${
                      addMode === 'create'
                        ? 'border-accent-600 bg-accent-50 text-accent-600'
                        : 'border-graphite-100 bg-canvas text-graphite-700 hover:border-accent-600'
                    }`}
                  >
                    {t.liquidity.createNewPosition}
                  </button>
                  <button
                    type="button"
                    onClick={() => setAddMode('existing')}
                    className={`rounded-lg border px-3 py-1.5 font-medium transition ${
                      addMode === 'existing'
                        ? 'border-accent-600 bg-accent-50 text-accent-600'
                        : 'border-graphite-100 bg-canvas text-graphite-700 hover:border-accent-600'
                    }`}
                  >
                    {t.liquidity.addToExistingPosition}
                  </button>
                </div>

                {addMode === 'create' ? (
                  <label className="block space-y-2">
                    <span className="text-xs font-medium text-graphite-700">{t.liquidity.graduatedPoolAddress}</span>
                    <div className="relative">
                      <input
                        type="text"
                        dir="ltr"
                        value={poolAddress}
                        onChange={(e) => setPoolAddress(e.target.value)}
                        placeholder={
                          resolvingPool
                            ? t.liquidity.searchingPoolContract
                            : `0x... ${poolManagerKind === 'clv3' ? 'CL-V3' : 'ALMM'} pool address`
                        }
                        className={`w-full rounded-lg border bg-canvas px-3 py-2.5 font-mono text-xs sm:text-sm text-graphite-900 transition ${
                          resolvingPool
                            ? 'border-accent-500/60 pr-10'
                            : 'border-graphite-100'
                        }`}
                      />
                      {resolvingPool && (
                        <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center">
                          <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin text-accent-500" />
                        </span>
                      )}
                    </div>
                    {resolvingPool ? (
                      <div
                        role="status"
                        className="flex items-center gap-2.5 rounded-lg border border-accent-500/30 bg-accent-50 px-3.5 py-2.5 text-sm font-medium text-accent-600"
                      >
                        <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
                        <span>{t.liquidity.searchingPoolContract}</span>
                      </div>
                    ) : poolResolveNote ? (
                      <p
                        className={`text-[11px] ${
                          poolResolveStatus === 'found'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : poolResolveStatus === 'not_found'
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-graphite-500'
                        }`}
                      >
                        {poolResolveNote.startsWith('Auto-resolved')
                          ? t.liquidity.poolFoundAuto
                          : poolResolveNote.startsWith('Auto-resolving')
                            ? t.liquidity.searchingPoolContract
                            : poolResolveNote}
                      </p>
                    ) : null}
                  </label>
                ) : (
                  <div className="space-y-2">
                    <label className="block space-y-1.5">
                      <span className="text-xs font-medium text-graphite-700">{t.liquidity.positionId}</span>
                      <input
                        type="number"
                        min="1"
                        value={positionId}
                        onChange={(e) => setPositionId(e.target.value)}
                        placeholder={poolManagerKind === 'clv3' ? 'e.g. 4910' : 'e.g. 1'}
                        className="w-full rounded-lg border border-graphite-100 bg-canvas px-3 py-2.5 font-mono text-xs sm:text-sm text-graphite-900 sm:max-w-xs"
                      />
                    </label>
                    {poolManagerKind === 'clv3' && address && (
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                        {loadingOwnedPositions ? (
                          <span className="inline-flex items-center gap-1.5 text-accent-600">
                            <Loader2 className="h-3 w-3 animate-spin" />
                            Searching your positions…
                          </span>
                        ) : ownedClv3Positions.length > 0 ? (
                          <>
                            <span className="text-graphite-500">Your positions:</span>
                            {ownedClv3Positions.map((pos) => (
                              <button
                                key={pos.tokenId.toString()}
                                type="button"
                                onClick={() => setPositionId(pos.tokenId.toString())}
                                className={`rounded-md border px-2 py-0.5 font-mono transition ${
                                  positionId.trim() === pos.tokenId.toString()
                                    ? 'border-accent-600 bg-accent-50 text-accent-600'
                                    : pos.matchesPool
                                      ? 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:border-emerald-500'
                                      : 'border-graphite-100 bg-canvas text-graphite-700 hover:border-accent-600'
                                }`}
                              >
                                #{pos.tokenId.toString()}
                                {pos.matchesPool ? ' • pool' : ''}
                              </button>
                            ))}
                            <button
                              type="button"
                              onClick={() => void refreshOwnedPositions()}
                              title="Rescan CL-V3 positions"
                              className="rounded p-1 text-graphite-500 hover:text-accent-600"
                            >
                              <RefreshCw className="h-3 w-3" />
                            </button>
                          </>
                        ) : null}
                      </div>
                    )}
                  </div>
                )}

                {/* Auto-wired Pair Inputs with Balances & Exact BigInt Presets */}
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <div className="space-y-2 rounded-xl border border-graphite-100 bg-canvas p-4">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-graphite-900">
                        {t.liquidity.tokenAmount} ({snapshot?.baseSymbol || 'TOKEN'})
                      </span>
                      <span dir="ltr" className="font-mono text-[11px] text-graphite-500">
                        Balance:{' '}
                        {baseBalanceRaw !== null && snapshot
                          ? formatUnits(baseBalanceRaw, snapshot.baseDecimals, 4)
                          : '—'}
                      </span>
                    </div>
                    <input
                      type="text"
                      dir="ltr"
                      value={baseAmountInput}
                      onChange={(e) => setBaseAmountInput(e.target.value)}
                      placeholder="0.0"
                      className="w-full rounded-lg border border-graphite-100 bg-surface px-3 py-2.5 font-mono text-sm text-graphite-900"
                    />
                    <div className="flex items-center gap-1.5">
                      {([25, 50, 100] as const).map((pct) => (
                        <button
                          key={pct}
                          type="button"
                          onClick={() => applyPairPreset('base', pct)}
                          className="rounded border border-graphite-100 bg-surface px-2 py-0.5 text-[11px] font-medium text-graphite-700 hover:border-accent-600 hover:text-accent-600"
                        >
                          {pct === 100 ? t.liquidity.max : `${pct}%`}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-2 rounded-xl border border-graphite-100 bg-canvas p-4">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-graphite-900">{t.liquidity.wethAmount}</span>
                      <span dir="ltr" className="font-mono text-[11px] text-graphite-500">
                        {t.liquidity.balance}: {wethBalanceRaw !== null ? formatUnits(wethBalanceRaw, 18, 5) : '—'}
                      </span>
                    </div>
                    <input
                      type="text"
                      dir="ltr"
                      value={wethAmountInput}
                      onChange={(e) => setWethAmountInput(e.target.value)}
                      placeholder="0.0"
                      className="w-full rounded-lg border border-graphite-100 bg-surface px-3 py-2.5 font-mono text-sm text-graphite-900"
                    />
                    <div className="flex items-center gap-1.5">
                      {([25, 50, 100] as const).map((pct) => (
                        <button
                          key={pct}
                          type="button"
                          onClick={() => applyPairPreset('weth', pct)}
                          className="rounded border border-graphite-100 bg-surface px-2 py-0.5 text-[11px] font-medium text-graphite-700 hover:border-accent-600 hover:text-accent-600"
                        >
                          {pct === 100 ? t.liquidity.max : `${pct}%`}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Live Allowance Summary (compact, non-cluttered) */}
                {address && snapshot && (baseAllowanceRaw !== null || wethAllowanceRaw !== null) && (
                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                    <span
                      className={`rounded-md border px-2.5 py-1 font-mono ${
                        baseNeedsApproval
                          ? 'border-amber-200 bg-amber-50 text-amber-900'
                          : 'border-emerald-200 bg-emerald-50/70 text-emerald-800'
                      }`}
                    >
                      {snapshot.baseSymbol}:{' '}
                      {baseAllowanceRaw === null
                        ? '—'
                        : baseAllowanceRaw >= UNLIMITED_ALLOWANCE_THRESHOLD
                          ? 'Unlimited'
                          : formatUnits(baseAllowanceRaw, snapshot.baseDecimals, 2)}
                    </span>
                    <span
                      className={`rounded-md border px-2.5 py-1 font-mono ${
                        wethNeedsApproval
                          ? 'border-amber-200 bg-amber-50 text-amber-900'
                          : 'border-emerald-200 bg-emerald-50/70 text-emerald-800'
                      }`}
                    >
                      WETH:{' '}
                      {wethAllowanceRaw === null
                        ? '—'
                        : wethAllowanceRaw >= UNLIMITED_ALLOWANCE_THRESHOLD
                          ? 'Unlimited'
                          : formatUnits(wethAllowanceRaw, 18, 4)}
                    </span>
                  </div>
                )}

                {/* ONE Seamless Rabby-Style Primary Action Button */}
                <div className="space-y-1.5">
                  <button
                    type="button"
                    disabled={liqBusy || !address || !isOnGiwaSepolia || !snapshot}
                    onClick={() => void handleAddLiquidity()}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-accent-600 px-4 py-3 text-sm font-medium text-white transition hover:bg-accent-500 disabled:cursor-not-allowed disabled:bg-graphite-300"
                  >
                    {liqBusy && <RefreshCw className="h-4 w-4 animate-spin" />}
                    {liqStepLabel
                      ? liqStepLabel
                      : approvalsNeededCount > 0
                        ? t.liquidity.approveAndAddLiquidity
                        : t.liquidity.addLiquidityBtn}
                  </button>
                  {approvalsNeededCount > 0 && !liqBusy && (
                    <p className="text-center text-[11px] text-graphite-500">
                      Automatic flow: {approvalsNeededCount} approval
                      {approvalsNeededCount > 1 ? 's' : ''} → Deposit
                    </p>
                  )}
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                {poolManagerKind === 'clv3' && address ? (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-graphite-700">{t.liquidity.yourPositions}</span>
                      <button
                        type="button"
                        disabled={loadingOwnedPositions}
                        onClick={() => void refreshOwnedPositions()}
                        className="inline-flex items-center gap-1 rounded-md border border-graphite-100 bg-canvas px-2.5 py-1 text-[11px] font-medium text-graphite-700 transition hover:border-accent-600 hover:text-accent-600 disabled:opacity-50"
                      >
                        <RefreshCw className={`h-3 w-3 ${loadingOwnedPositions ? 'animate-spin' : ''}`} />
                        {t.liquidity.refresh}
                      </button>
                    </div>

                    {ownedClv3Positions.length > 0 ? (
                      <div className="flex flex-wrap gap-2">
                        {ownedClv3Positions.map((pos) => {
                          const selected = positionId.trim() === pos.tokenId.toString();
                          const isActive = pos.liquidity > 0n;
                          const isLocked = Boolean(pos.isLockedGraduation);
                          return (
                            <button
                              key={pos.tokenId.toString()}
                              type="button"
                              onClick={() => setPositionId(pos.tokenId.toString())}
                              className={`inline-flex min-h-[40px] max-w-full flex-wrap items-center gap-2 rounded-lg border px-3 py-2 font-mono text-xs font-medium transition ${
                                selected
                                  ? isLocked
                                    ? 'border-amber-400/70 bg-amber-50/60 text-amber-800 dark:border-amber-500/40 dark:bg-amber-950/30 dark:text-amber-300'
                                    : 'border-accent-600 bg-accent-50 text-accent-600'
                                  : isLocked
                                    ? 'border-amber-300/60 bg-amber-50/40 text-amber-800 hover:border-amber-400 dark:border-amber-500/30 dark:bg-amber-950/20 dark:text-amber-300'
                                    : pos.matchesPool && isActive
                                      ? 'border-emerald-300 bg-emerald-50/70 text-emerald-700 hover:border-emerald-500'
                                      : 'border-graphite-100 bg-canvas text-graphite-700 hover:border-accent-600'
                              }`}
                            >
                              <span>Position #{pos.tokenId.toString()}</span>
                              <span
                                className={`rounded px-1.5 py-0.5 font-sans text-[10px] font-medium ${
                                  isLocked
                                    ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                    : pos.matchesPool && isActive
                                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                      : isActive
                                        ? 'bg-graphite-100 text-graphite-600'
                                        : 'bg-graphite-100 text-graphite-500'
                                }`}
                              >
                                {isLocked
                                  ? t.liquidity.graduationLpLocked
                                  : pos.matchesPool
                                    ? isActive
                                      ? t.liquidity.active
                                      : t.liquidity.closed
                                    : isActive
                                      ? t.liquidity.otherPool
                                      : t.liquidity.closed}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    ) : loadingOwnedPositions && !positionsScanCompleted ? (
                      <div
                        role="status"
                        className="flex items-center gap-2.5 rounded-lg border border-accent-500/30 bg-accent-50 px-3.5 py-2.5 text-sm font-medium text-accent-600"
                      >
                        <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
                        <span>{t.liquidity.searchingPositions}</span>
                      </div>
                    ) : (
                      <div className="rounded-lg border border-graphite-100 bg-canvas px-3.5 py-3 text-xs text-graphite-500">
                        <div>{t.liquidity.noActivePositions}</div>
                        {positionsDiag && (
                          <div className="mt-1 font-mono text-[10px] text-graphite-400">{positionsDiag}</div>
                        )}
                      </div>
                    )}

                    {ownedClv3Positions.some(
                      (p) => p.tokenId.toString() === positionId.trim() && p.isLockedGraduation,
                    ) && (
                      <p className="rounded-lg border border-amber-300/40 bg-amber-50/40 px-3 py-2 text-xs text-amber-800 dark:border-amber-500/30 dark:bg-amber-950/20 dark:text-amber-300">
                        {t.liquidity.graduationLockedNotice}
                      </p>
                    )}

                    <button
                      type="button"
                      onClick={() => setShowManualPositionId((prev) => !prev)}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-graphite-500 hover:text-accent-600"
                    >
                      {showManualPositionId ? (
                        <ChevronDown className="h-3.5 w-3.5" />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5" />
                      )}
                      {t.liquidity.enterPositionIdManually}
                    </button>

                    {showManualPositionId && (
                      <input
                        type="number"
                        min="1"
                        value={positionId}
                        onChange={(e) => setPositionId(e.target.value)}
                        placeholder="e.g. 4919"
                        className="w-full rounded-lg border border-graphite-100 bg-canvas px-3 py-2.5 font-mono text-sm text-graphite-900 sm:max-w-xs"
                      />
                    )}
                  </div>
                ) : (
                  <label className="block space-y-1.5">
                    <span className="text-xs font-medium text-graphite-700">{t.liquidity.positionId}</span>
                    <input
                      type="number"
                      min="1"
                      value={positionId}
                      onChange={(e) => setPositionId(e.target.value)}
                      placeholder={poolManagerKind === 'clv3' ? 'e.g. 4919' : 'e.g. 1'}
                      className="w-full rounded-lg border border-graphite-100 bg-canvas px-3 py-2.5 font-mono text-sm text-graphite-900 sm:max-w-xs"
                    />
                  </label>
                )}

                <div className="space-y-2">
                  <span className="text-xs font-medium text-graphite-700">{t.liquidity.percentToRemove}</span>
                  <div className="flex flex-wrap gap-2">
                    {([25, 50, 100] as const).map((pct) => (
                      <button
                        key={pct}
                        type="button"
                        onClick={() => setRemovePct(pct)}
                        className={`rounded-lg border px-4 py-2 text-xs sm:text-sm font-medium transition ${
                          removePct === pct
                            ? 'border-accent-600 bg-accent-50 text-accent-600'
                            : 'border-graphite-100 bg-canvas text-graphite-700 hover:border-accent-600'
                        }`}
                      >
                        {pct}%
                      </button>
                    ))}
                  </div>
                </div>

                <div className={poolManagerKind === 'clv3' ? 'grid grid-cols-1 gap-2.5 sm:grid-cols-[1fr_auto]' : ''}>
                  <button
                    type="button"
                    disabled={
                      liqBusy ||
                      !address ||
                      !isOnGiwaSepolia ||
                      !positionId.trim() ||
                      ownedClv3Positions.some(
                        (p) => p.tokenId.toString() === positionId.trim() && p.isLockedGraduation,
                      )
                    }
                    onClick={() => void handleRemoveLiquidity()}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-accent-600 px-4 py-3 text-sm font-medium text-white transition hover:bg-accent-500 disabled:cursor-not-allowed disabled:bg-graphite-300"
                  >
                    {(liqBusy || (loadingOwnedPositions && !positionId.trim())) && (
                      <RefreshCw className="h-4 w-4 animate-spin" />
                    )}
                    {liqStepLabel ||
                      (loadingOwnedPositions && !positionId.trim()
                        ? t.liquidity.searchingPositions
                        : t.liquidity.removePctLiquidity.replace('{pct}', String(removePct)))}
                  </button>
                  {poolManagerKind === 'clv3' && (
                    <button
                      type="button"
                      disabled={liqBusy || !address || !isOnGiwaSepolia}
                      onClick={() => void handleClaimFees()}
                      className="inline-flex items-center justify-center gap-2 rounded-lg border border-graphite-100 bg-canvas px-4 py-3 text-sm font-medium text-graphite-900 transition hover:border-accent-600 hover:text-accent-600 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {t.liquidity.claimFees}
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Single Cleanly Collapsed Advanced Settings Accordion */}
            <div className="border-t border-graphite-100 pt-3">
              <button
                type="button"
                onClick={() => setShowAdvanced((prev) => !prev)}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-graphite-500 hover:text-accent-600"
              >
                {showAdvanced ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                {t.liquidity.advancedSettings}
              </button>

              {showAdvanced && (
                <div className="mt-3 space-y-4 rounded-xl border border-graphite-100 bg-canvas p-4 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-medium text-graphite-700">{t.liquidity.positionManager}</span>
                    <div className="inline-flex rounded-lg border border-graphite-100 bg-surface p-0.5">
                      {(['clv3', 'almm'] as const).map((kind) => (
                        <button
                          key={kind}
                          type="button"
                          onClick={() => setPoolManagerKind(kind)}
                          className={`rounded-md px-3 py-1 text-[11px] font-medium transition ${
                            poolManagerKind === kind
                              ? 'bg-accent-600 text-white'
                              : 'text-graphite-700 hover:text-graphite-900'
                          }`}
                        >
                          {kind === 'clv3' ? 'CL-V3' : 'ALMM'}
                        </button>
                      ))}
                    </div>
                  </div>

                  {poolManagerKind === 'clv3' ? (
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <label className="space-y-1">
                        <span className="text-[11px] text-graphite-500">{t.liquidity.minLiquidity} (CL-V3)</span>
                        <input
                          type="text"
                          value={minLiquidityInput}
                          onChange={(e) => setMinLiquidityInput(e.target.value)}
                          placeholder="0"
                          className="w-full rounded-lg border border-graphite-100 bg-surface px-2.5 py-2 font-mono text-graphite-900"
                        />
                      </label>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <label className="space-y-1">
                        <span className="text-[11px] text-graphite-500">Bin ID (int24)</span>
                        <input
                          type="number"
                          value={binIdInput}
                          onChange={(e) => setBinIdInput(e.target.value)}
                          className="w-full rounded-lg border border-graphite-100 bg-surface px-2.5 py-2 font-mono text-graphite-900"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="text-[11px] text-graphite-500">Minimum Shares (raw)</span>
                        <input
                          type="text"
                          value={minSharesInput}
                          onChange={(e) => setMinSharesInput(e.target.value)}
                          className="w-full rounded-lg border border-graphite-100 bg-surface px-2.5 py-2 font-mono text-graphite-900"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="text-[11px] text-graphite-500">Max Bins (Remove override)</span>
                        <input
                          type="number"
                          value={maxBinsOverride}
                          onChange={(e) => setMaxBinsOverride(e.target.value)}
                          placeholder="auto"
                          className="w-full rounded-lg border border-graphite-100 bg-surface px-2.5 py-2 font-mono text-graphite-900"
                        />
                      </label>
                    </div>
                  )}

                  <label className="inline-flex items-center gap-2 text-[11px] text-graphite-700">
                    <input
                      type="checkbox"
                      checked={rawWeiMode}
                      onChange={(e) => setRawWeiMode(e.target.checked)}
                    />
                    Enter raw integer wei amounts
                  </label>

                  <div className="space-y-2 border-t border-graphite-100 pt-3">
                    <div className="text-[11px] font-medium text-graphite-700">
                      {t.liquidity.manualTokenApproval} ({poolManagerKind === 'clv3' ? 'CL-V3' : 'ALMM'}{' '}
                      <a
                        href={getExplorerAddressUrl(activePositionManager)}
                        target="_blank"
                        rel="noreferrer"
                        className="font-mono text-accent-600 hover:underline"
                      >
                        {shortAddress(activePositionManager)}
                      </a>
                      )
                    </div>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_110px_80px_auto]">
                      <input
                        type="text"
                        dir="ltr"
                        value={manualApproveToken}
                        onChange={(e) => setManualApproveToken(e.target.value)}
                        placeholder="0x... token address"
                        className="rounded-lg border border-graphite-100 bg-surface px-2.5 py-2 font-mono text-graphite-900"
                      />
                      <input
                        type="text"
                        dir="ltr"
                        value={manualApproveAmount}
                        onChange={(e) => setManualApproveAmount(e.target.value)}
                        placeholder="Amount"
                        className="rounded-lg border border-graphite-100 bg-surface px-2.5 py-2 font-mono text-graphite-900"
                      />
                      <input
                        type="number"
                        value={manualApproveDecimals}
                        onChange={(e) => setManualApproveDecimals(e.target.value)}
                        placeholder="Dec"
                        className="rounded-lg border border-graphite-100 bg-surface px-2.5 py-2 font-mono text-graphite-900"
                      />
                      <button
                        type="button"
                        disabled={liqBusy || !address || !isOnGiwaSepolia}
                        onClick={() => void handleManualApprove()}
                        className="rounded-lg bg-amber-600 px-3 py-2 font-medium text-white hover:bg-amber-500 disabled:opacity-50"
                      >
                        {t.liquidity.approveBtn}
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {liqStatusMsg && (
              <p className="rounded-lg border border-accent-100 bg-accent-50 p-3 text-xs text-graphite-700">
                {liqStatusMsg}
              </p>
            )}
            {liqErrorMsg && (
              <p className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800">{liqErrorMsg}</p>
            )}
            {liqTxHash && (
              <a
                href={getExplorerTxUrl(liqTxHash)}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-xs font-medium text-accent-600 hover:underline"
              >
                View transaction {shortAddress(liqTxHash)} <ExternalLink className="h-3.5 w-3.5" />
              </a>
            )}
          </div>
        )}
      </section>
    </div>
  );
}

export function LiquidityClient({
  initialLaunches = [],
}: {
  initialLaunches?: DiscoveredLaunch[];
} = {}) {
  const { t } = useI18n();
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-graphite-900 lg:text-3xl">
          {t.liquidity.title}
        </h1>
        <p className="mt-1 text-sm text-graphite-500 lg:text-base">{t.liquidity.subtitle}</p>
      </div>

      <Suspense
        fallback={
          <div className="rounded-xl border border-graphite-100 bg-surface p-5 text-xs text-graphite-500">
            Loading liquidity panel…
          </div>
        }
      >
        <LiquidityContent initialLaunches={initialLaunches} />
      </Suspense>
    </div>
  );
}
