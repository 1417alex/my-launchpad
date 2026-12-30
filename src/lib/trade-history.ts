/**
 * Client-side on-chain trade history fetcher for Liberty v3.
 *
 * Uses standard ERC-20 WETH `Transfer(address,address,uint256)` logs involving
 * the bonding curve contract via fast direct RPC calls (bypasses Discover's
 * serialized FIFO queue so token pages load immediately).
 * - Transfer TO curve   => BUY  (trader spent exact WETH)
 * - Transfer FROM curve => SELL (trader received exact WETH)
 */

import { GIWA_SEPOLIA_RPC_URL, GIWA_WETH_ADDRESS } from '@/lib/ammora-onchain-encoder';

const TRANSFER_TOPIC =
  '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const SCAN_WINDOW_BLOCKS = 12_000n;
const CHUNK_SIZE = 4_000n;
const MAX_TRADES = 100;
const APPROX_BLOCK_SECONDS = 2;
const CACHE_TTL_MS = 30_000;
const RPC_TIMEOUT_MS = 9_000;

export interface OnChainTrade {
  id: string;
  txHash: `0x${string}`;
  blockNumber: number;
  timestamp: number; // unix seconds (estimated from latest block)
  side: 'buy' | 'sell';
  trader: `0x${string}`;
  wethAmount: bigint;
}

export interface TradeHistorySummary {
  trades: OnChainTrade[];
  totalTrades: number;
  volume1h: bigint;
  volume24h: bigint;
  latestBlock: number;
  latestTimestamp: number;
}

interface RawLog {
  address?: string;
  topics?: ReadonlyArray<string>;
  data?: string;
  blockNumber?: string;
  transactionHash?: string;
  logIndex?: string;
}

const historyCache = new Map<string, { ts: number; data: TradeHistorySummary }>();

export function getCachedTradeHistory(curveAddress: string): TradeHistorySummary | null {
  const key = curveAddress.trim().toLowerCase();
  const entry = historyCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.ts > CACHE_TTL_MS) return null;
  return entry.data;
}

function padTopicAddress(addr: string): `0x${string}` {
  const clean = addr.toLowerCase().replace(/^0x/, '');
  return `0x${clean.padStart(64, '0')}` as `0x${string}`;
}

function topicToAddress(topic: string | undefined): `0x${string}` {
  if (!topic || topic.length < 66) {
    return '0x0000000000000000000000000000000000000000';
  }
  return `0x${topic.slice(26)}` as `0x${string}`;
}

function parseHexBigInt(val: string | undefined): bigint {
  if (!val || !val.startsWith('0x') || val === '0x') return 0n;
  try {
    return BigInt(val);
  } catch {
    return 0n;
  }
}

async function directRpcPost<T>(
  method: string,
  params: unknown[],
  externalSignal?: AbortSignal,
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), RPC_TIMEOUT_MS);
  const onAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      clearTimeout(timer);
      throw new Error('Aborted');
    }
    externalSignal.addEventListener('abort', onAbort, { once: true });
  }
  try {
    const res = await fetch(GIWA_SEPOLIA_RPC_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: Date.now(),
        method,
        params,
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`RPC HTTP ${res.status}`);
    }
    const json = (await res.json()) as { result?: T; error?: { message?: string } };
    if (json.error) {
      throw new Error(json.error.message || 'RPC error');
    }
    return json.result as T;
  } finally {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onAbort);
    }
  }
}

export async function fetchCurveTradeHistory(
  curveAddress: `0x${string}`,
  options?: { force?: boolean; signal?: AbortSignal },
): Promise<TradeHistorySummary> {
  const cacheKey = curveAddress.toLowerCase();
  if (!options?.force) {
    const cached = historyCache.get(cacheKey);
    if (cached && Date.now() - cached.ts <= CACHE_TTL_MS) {
      return cached.data;
    }
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const empty: TradeHistorySummary = {
    trades: [],
    totalTrades: 0,
    volume1h: 0n,
    volume24h: 0n,
    latestBlock: 0,
    latestTimestamp: nowSec,
  };

  let latestBlock = 0n;
  let latestTimestamp = nowSec;
  try {
    const [blockHex, blockInfo] = await Promise.all([
      directRpcPost<string>('eth_blockNumber', [], options?.signal),
      directRpcPost<{ timestamp?: string } | null>('eth_getBlockByNumber', ['latest', false], options?.signal),
    ]);
    latestBlock = parseHexBigInt(blockHex);
    if (blockInfo?.timestamp) {
      const ts = Number(parseHexBigInt(blockInfo.timestamp));
      if (Number.isFinite(ts) && ts > 0) latestTimestamp = ts;
    }
  } catch {
    return empty;
  }

  if (latestBlock <= 0n || options?.signal?.aborted) return empty;

  const curveTopic = padTopicAddress(curveAddress);
  const fromFloor = latestBlock > SCAN_WINDOW_BLOCKS ? latestBlock - SCAN_WINDOW_BLOCKS : 0n;
  const collected: OnChainTrade[] = [];
  const seen = new Set<string>();

  for (let end = latestBlock; end >= fromFloor; end -= CHUNK_SIZE) {
    if (options?.signal?.aborted) break;
    const start = end >= CHUNK_SIZE ? end - CHUNK_SIZE + 1n : 0n;
    const clampedStart = start < fromFloor ? fromFloor : start;
    const fromHex = `0x${clampedStart.toString(16)}`;
    const toHex = `0x${end.toString(16)}`;

    let buysLogs: RawLog[] = [];
    let sellsLogs: RawLog[] = [];
    try {
      const [buysRes, sellsRes] = await Promise.all([
        directRpcPost<RawLog[]>(
          'eth_getLogs',
          [
            {
              address: GIWA_WETH_ADDRESS,
              fromBlock: fromHex,
              toBlock: toHex,
              topics: [TRANSFER_TOPIC, null, curveTopic],
            },
          ],
          options?.signal,
        ),
        directRpcPost<RawLog[]>(
          'eth_getLogs',
          [
            {
              address: GIWA_WETH_ADDRESS,
              fromBlock: fromHex,
              toBlock: toHex,
              topics: [TRANSFER_TOPIC, curveTopic, null],
            },
          ],
          options?.signal,
        ),
      ]);
      if (Array.isArray(buysRes)) buysLogs = buysRes;
      if (Array.isArray(sellsRes)) sellsLogs = sellsRes;
    } catch {
      if (options?.signal?.aborted) break;
    }

    const pushLog = (log: RawLog, side: 'buy' | 'sell') => {
      const txHash = log.transactionHash;
      if (!txHash || !/^0x[0-9a-fA-F]{64}$/.test(txHash)) return;
      const logIdx = log.logIndex ?? '0x0';
      const id = `${txHash}:${logIdx}:${side}`;
      if (seen.has(id)) return;
      seen.add(id);

      const amount = parseHexBigInt(log.data);
      if (amount <= 0n) return;
      const bn = Number(parseHexBigInt(log.blockNumber));
      const deltaBlocks = Math.max(0, Number(latestBlock) - bn);
      const estTs = latestTimestamp - deltaBlocks * APPROX_BLOCK_SECONDS;
      const topics = log.topics ?? [];
      const trader = side === 'buy' ? topicToAddress(topics[1]) : topicToAddress(topics[2]);

      collected.push({
        id,
        txHash: txHash as `0x${string}`,
        blockNumber: bn,
        timestamp: estTs,
        side,
        trader,
        wethAmount: amount,
      });
    };

    for (const l of buysLogs) pushLog(l, 'buy');
    for (const l of sellsLogs) pushLog(l, 'sell');

    if (collected.length >= MAX_TRADES || clampedStart === 0n) break;
  }

  collected.sort((a, b) => {
    if (b.blockNumber !== a.blockNumber) return b.blockNumber - a.blockNumber;
    return b.id.localeCompare(a.id);
  });

  const cutoff1h = latestTimestamp - 3600;
  const cutoff24h = latestTimestamp - 86400;
  let volume1h = 0n;
  let volume24h = 0n;
  for (const tr of collected) {
    if (tr.timestamp >= cutoff1h) volume1h += tr.wethAmount;
    if (tr.timestamp >= cutoff24h) volume24h += tr.wethAmount;
  }

  const result: TradeHistorySummary = {
    trades: collected.slice(0, MAX_TRADES),
    totalTrades: collected.length,
    volume1h,
    volume24h,
    latestBlock: Number(latestBlock),
    latestTimestamp,
  };

  if (!options?.signal?.aborted) {
    historyCache.set(cacheKey, { ts: Date.now(), data: result });
  }
  return result;
}
