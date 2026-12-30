/**
 * Client-side on-chain trade history fetcher for Liberty v3.
 *
 * Uses standard ERC-20 WETH `Transfer(address,address,uint256)` logs involving
 * the bonding curve contract via bounded `eth_getLogs` chunks (public RPC safe).
 * - Transfer TO curve   => BUY  (trader spent exact WETH)
 * - Transfer FROM curve => SELL (trader received exact WETH)
 */

import { GIWA_SEPOLIA_RPC_URL, GIWA_WETH_ADDRESS, queuedRpcPost } from '@/lib/ammora-onchain-encoder';

const TRANSFER_TOPIC =
  '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const SCAN_WINDOW_BLOCKS = 25_000n;
const CHUNK_SIZE = 5_000n;
const MAX_TRADES = 120;
const APPROX_BLOCK_SECONDS = 2;

export interface OnChainTrade {
  id: string;
  txHash: `0x${string}`;
  blockNumber: number;
  timestamp: number; // unix seconds (estimated from latest block when needed)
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

export async function fetchCurveTradeHistory(
  curveAddress: `0x${string}`,
): Promise<TradeHistorySummary> {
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
    const blockHex = await queuedRpcPost<string>('eth_blockNumber', [], GIWA_SEPOLIA_RPC_URL);
    latestBlock = parseHexBigInt(blockHex);
    const blockInfo = await queuedRpcPost<{ timestamp?: string } | null>(
      'eth_getBlockByNumber',
      ['latest', false],
      GIWA_SEPOLIA_RPC_URL,
    );
    if (blockInfo?.timestamp) {
      const ts = Number(parseHexBigInt(blockInfo.timestamp));
      if (Number.isFinite(ts) && ts > 0) latestTimestamp = ts;
    }
  } catch {
    return empty;
  }

  if (latestBlock <= 0n) return empty;

  const curveTopic = padTopicAddress(curveAddress);
  const fromFloor = latestBlock > SCAN_WINDOW_BLOCKS ? latestBlock - SCAN_WINDOW_BLOCKS : 0n;
  const collected: OnChainTrade[] = [];
  const seen = new Set<string>();

  for (let end = latestBlock; end >= fromFloor; end -= CHUNK_SIZE) {
    const start = end >= CHUNK_SIZE ? end - CHUNK_SIZE + 1n : 0n;
    const clampedStart = start < fromFloor ? fromFloor : start;
    const fromHex = `0x${clampedStart.toString(16)}`;
    const toHex = `0x${end.toString(16)}`;

    let buysLogs: RawLog[] = [];
    let sellsLogs: RawLog[] = [];
    try {
      const [buysRes, sellsRes] = await Promise.all([
        queuedRpcPost<RawLog[]>(
          'eth_getLogs',
          [
            {
              address: GIWA_WETH_ADDRESS,
              fromBlock: fromHex,
              toBlock: toHex,
              topics: [TRANSFER_TOPIC, null, curveTopic],
            },
          ],
          GIWA_SEPOLIA_RPC_URL,
        ),
        queuedRpcPost<RawLog[]>(
          'eth_getLogs',
          [
            {
              address: GIWA_WETH_ADDRESS,
              fromBlock: fromHex,
              toBlock: toHex,
              topics: [TRANSFER_TOPIC, curveTopic, null],
            },
          ],
          GIWA_SEPOLIA_RPC_URL,
        ),
      ]);
      if (Array.isArray(buysRes)) buysLogs = buysRes;
      if (Array.isArray(sellsRes)) sellsLogs = sellsRes;
    } catch {
      // Skip failing chunk gracefully without discarding already-found trades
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

  return {
    trades: collected.slice(0, MAX_TRADES),
    totalTrades: collected.length,
    volume1h,
    volume24h,
    latestBlock: Number(latestBlock),
    latestTimestamp,
  };
}
