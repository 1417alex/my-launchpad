'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import {
  ArrowLeft,
  Check,
  Copy,
  ExternalLink,
  RefreshCw,
  Share2,
} from 'lucide-react';
import { CurveSwapPanel } from '@/components/CurveSwapPanel';
import { TokenPriceChart } from '@/components/TokenPriceChart';
import { TokenAvatar, getTokenGradient } from '@/components/TokenVisuals';
import { REFRESH_BALANCES_EVENT } from '@/components/WalletProvider';
import { BRAND_CONFIG } from '@/config/brand';
import { getExplorerAddressUrl, getExplorerTxUrl } from '@/config/chain';
import {
  assertAddress,
  curveStatusLabel,
  decodeAddress,
  decodeString,
  decodeUint256,
  encodeCurveRead,
  encodeDecimals,
  encodeName,
  encodeSymbol,
  ethCall,
  formatUnits,
} from '@/lib/ammora-onchain-encoder';
import { discoverGiwaLaunches, getDiscoverySnapshot } from '@/lib/discover-giwa-launches';
import { readSavedCurves } from '@/lib/launched-tokens';
import { buildShareOnXUrl } from '@/lib/social';
import { fetchCurveTradeHistory, type TradeHistorySummary } from '@/lib/trade-history';
import { shortAddress } from '@/lib/wallet';

const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000';

interface TokenPageMeta {
  curveAddress: `0x${string}`;
  baseToken: `0x${string}`;
  name: string;
  symbol: string;
  decimals: number;
  status: number;
  quoteReserve: bigint;
  migrationQuoteThreshold: bigint;
}

function relativeTimeLabel(unixSec: number): string {
  const diff = Math.max(0, Math.floor(Date.now() / 1000) - unixSec);
  if (diff < 60) return `${diff}s ago`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}

export default function TokenDetailPage() {
  const params = useParams();
  const rawParam = typeof params?.address === 'string' ? params.address.trim() : '';

  const [meta, setMeta] = useState<TokenPageMeta | null>(null);
  const [loadingMeta, setLoadingMeta] = useState(true);
  const [metaError, setMetaError] = useState<string | null>(null);

  const [history, setHistory] = useState<TradeHistorySummary | null>(null);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [copied, setCopied] = useState(false);

  const resolveAndLoad = useCallback(async (inputAddr: string) => {
    if (!/^0x[0-9a-fA-F]{40}$/.test(inputAddr)) {
      setMeta(null);
      setMetaError('Invalid token or curve address.');
      setLoadingMeta(false);
      return;
    }

    setLoadingMeta(true);
    setMetaError(null);
    try {
      // Auto-resolve baseToken -> curveAddress via discovery/saved cache first
      let target = inputAddr;
      const lower = inputAddr.toLowerCase();
      const snap = getDiscoverySnapshot();
      const discMatch = snap.launches.find((l) => l.tokenAddress.toLowerCase() === lower);
      const savedMatch = discMatch
        ? undefined
        : readSavedCurves().find((c) => c.tokenAddress.toLowerCase() === lower);
      if (discMatch) target = discMatch.curveAddress;
      else if (savedMatch) target = savedMatch.curveAddress;

      // Try verifying directly as curve contract
      let curveAddr = assertAddress(target, 'Curve address');
      let statusHex: `0x${string}` | null = null;
      try {
        statusHex = await ethCall(curveAddr, encodeCurveRead('status'), undefined, true);
      } catch {
        // Fallback: trigger discovery once in case user visited a brand-new baseToken URL directly
        const fresh = await discoverGiwaLaunches({ force: false });
        const found = fresh.find((l) => l.tokenAddress.toLowerCase() === lower);
        if (found) {
          curveAddr = found.curveAddress;
          statusHex = await ethCall(curveAddr, encodeCurveRead('status'), undefined, true);
        }
      }

      if (!statusHex) {
        throw new Error('Could not find an active bonding curve for this address.');
      }
      const status = Number(decodeUint256(statusHex));
      if (!(status === 1 || status === 2 || status === 3)) {
        throw new Error('This address is not a Liberty bonding curve contract.');
      }

      const [baseTokenHex, quoteResHex, migQuoteHex] = await Promise.all([
        ethCall(curveAddr, encodeCurveRead('baseToken'), undefined, true),
        ethCall(curveAddr, encodeCurveRead('quoteReserve'), undefined, true),
        ethCall(curveAddr, encodeCurveRead('migrationQuoteThreshold'), undefined, true),
      ]);
      const baseToken = decodeAddress(baseTokenHex);
      if (baseToken.toLowerCase() === ZERO_ADDRESS) {
        throw new Error('Invalid curve baseToken.');
      }

      let name = 'Token';
      let symbol = 'TOKEN';
      let decimals = 9;
      try {
        const [symHex, nameHex, decHex] = await Promise.all([
          ethCall(baseToken, encodeSymbol(), undefined, true),
          ethCall(baseToken, encodeName(), undefined, true),
          ethCall(baseToken, encodeDecimals(), undefined, true),
        ]);
        const s = decodeString(symHex);
        const n = decodeString(nameHex);
        const d = Number(decodeUint256(decHex));
        if (s) symbol = s;
        if (n) name = n;
        if (Number.isInteger(d) && d >= 0 && d <= 18) decimals = d;
      } catch {
        // keep safe defaults
      }

      setMeta({
        curveAddress: curveAddr,
        baseToken,
        name,
        symbol,
        decimals,
        status,
        quoteReserve: decodeUint256(quoteResHex),
        migrationQuoteThreshold: decodeUint256(migQuoteHex),
      });
    } catch (err) {
      setMeta(null);
      setMetaError(err instanceof Error ? err.message : 'Failed to load token details.');
    } finally {
      setLoadingMeta(false);
    }
  }, []);

  const loadTrades = useCallback(async (curveAddr: `0x${string}`) => {
    setLoadingHistory(true);
    try {
      const res = await fetchCurveTradeHistory(curveAddr);
      setHistory(res);
    } catch {
      // keep previous trade history
    } finally {
      setLoadingHistory(false);
    }
  }, []);

  useEffect(() => {
    void resolveAndLoad(rawParam);
  }, [rawParam, resolveAndLoad]);

  useEffect(() => {
    if (!meta) return;
    void loadTrades(meta.curveAddress);
  }, [meta?.curveAddress, loadTrades]);

  // Refresh curve metrics + live trade feed right after any swap/tx confirms on this page
  useEffect(() => {
    if (typeof window === 'undefined' || !meta) return;
    const onTxRefresh = () => {
      void resolveAndLoad(meta.curveAddress);
      void loadTrades(meta.curveAddress);
    };
    window.addEventListener(REFRESH_BALANCES_EVENT, onTxRefresh);
    return () => window.removeEventListener(REFRESH_BALANCES_EVENT, onTxRefresh);
  }, [meta, resolveAndLoad, loadTrades]);

  const progressPct =
    meta && meta.migrationQuoteThreshold > 0n
      ? Math.max(
          0,
          Math.min(100, Number((meta.quoteReserve * 10000n) / meta.migrationQuoteThreshold) / 100),
        )
      : 0;

  const isGraduated = meta?.status === 3;
  const shareHref = meta
    ? buildShareOnXUrl({
        text: `Trading $${meta.symbol} (${meta.name}) on ${BRAND_CONFIG.name} (GIWA Sepolia)! Reserve: ${formatUnits(meta.quoteReserve, 18, 4)} WETH (${progressPct.toFixed(1)}%).`,
        url: typeof window !== 'undefined' ? `${window.location.origin}/token/${meta.curveAddress}` : undefined,
      })
    : '#';

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3">
        <Link
          href="/"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-graphite-500 transition hover:text-accent-600"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Discover
        </Link>
        {meta && (
          <button
            type="button"
            disabled={loadingMeta || loadingHistory}
            onClick={() => {
              void resolveAndLoad(meta.curveAddress);
              void loadTrades(meta.curveAddress);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-graphite-100 bg-surface px-3 py-1.5 text-xs font-medium text-graphite-700 hover:border-accent-600 hover:text-accent-600 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingMeta || loadingHistory ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        )}
      </div>

      {loadingMeta && !meta && (
        <div className="rounded-xl border border-graphite-100 bg-surface p-10 text-center text-sm text-graphite-500">
          Loading token market on GIWA Sepolia…
        </div>
      )}

      {!loadingMeta && metaError && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-center text-xs text-red-800">
          {metaError}
        </div>
      )}

      {meta && (
        <>
          {/* Top Token Header Bar */}
          <section
            className={`relative overflow-hidden rounded-xl border p-5 ${
              isGraduated ? 'border-emerald-500/40' : 'border-accent-600/35'
            } bg-gradient-to-r ${getTokenGradient(meta.curveAddress, meta.status)}`}
          >
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex min-w-0 items-center gap-3.5">
                <TokenAvatar symbol={meta.symbol} seed={meta.curveAddress} status={meta.status} size="lg" />
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h1 dir="ltr" className="truncate text-xl font-bold text-white sm:text-2xl">
                      ${meta.symbol}
                    </h1>
                    {meta.name && meta.name !== meta.symbol && (
                      <span className="truncate text-sm text-white/70">{meta.name}</span>
                    )}
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                        isGraduated
                          ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/30'
                          : meta.status === 2
                            ? 'bg-emerald-400/20 text-emerald-200 border border-emerald-300/30'
                            : 'bg-violet-500/25 text-violet-100 border border-violet-400/30'
                      }`}
                    >
                      {curveStatusLabel(meta.status)}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-3 text-xs text-white/75">
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard?.writeText(meta.baseToken);
                        setCopied(true);
                        setTimeout(() => setCopied(false), 1500);
                      }}
                      className="inline-flex items-center gap-1 font-mono hover:text-white"
                      title="Copy token contract address"
                    >
                      <span>CA: {shortAddress(meta.baseToken)}</span>
                      {copied ? <Check className="h-3.5 w-3.5 text-emerald-300" /> : <Copy className="h-3.5 w-3.5" />}
                    </button>
                    <a
                      href={getExplorerAddressUrl(meta.baseToken)}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 hover:text-white"
                    >
                      Explorer <ExternalLink className="h-3 w-3" />
                    </a>
                    <a
                      href={shareHref}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 hover:text-white"
                    >
                      Share on X <Share2 className="h-3 w-3" />
                    </a>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-5 text-white">
                <div>
                  <div className="text-[11px] text-white/60">Reserve</div>
                  <div dir="ltr" className="font-mono text-lg font-bold">
                    {formatUnits(meta.quoteReserve, 18, 4)} WETH
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-white/60">Progress</div>
                  <div dir="ltr" className="font-mono text-lg font-bold text-emerald-300">
                    {progressPct.toFixed(1)}%
                  </div>
                </div>
                <Link
                  href={`/liquidity?curve=${meta.curveAddress}`}
                  className="rounded-lg border border-white/20 bg-white/10 px-3 py-1.5 text-xs font-medium text-white backdrop-blur transition hover:bg-white/20"
                >
                  Liquidity
                </Link>
              </div>
            </div>
          </section>

          {/* Main 2-Column Trading Terminal Layout */}
          <div className="grid grid-cols-1 gap-5 xl:grid-cols-[1fr_410px]">
            {/* Left Column: Interactive On-Chain Chart + Metrics Strip */}
            <div className="space-y-4">
              <TokenPriceChart
                trades={history?.trades ?? []}
                currentReserveWei={meta.quoteReserve}
                migrationThresholdWei={meta.migrationQuoteThreshold}
                loading={loadingHistory}
              />

              {/* Bottom Metrics Strip */}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                <div className="rounded-xl border border-graphite-100 bg-surface p-3.5">
                  <div className="text-[11px] text-graphite-500">Reserve (WETH)</div>
                  <div dir="ltr" className="mt-1 font-mono text-sm font-semibold text-graphite-900">
                    {formatUnits(meta.quoteReserve, 18, 4)}
                  </div>
                </div>
                <div className="rounded-xl border border-graphite-100 bg-surface p-3.5">
                  <div className="text-[11px] text-graphite-500">Graduation %</div>
                  <div dir="ltr" className="mt-1 font-mono text-sm font-semibold text-emerald-500">
                    {progressPct.toFixed(1)}%
                  </div>
                </div>
                <div className="rounded-xl border border-graphite-100 bg-surface p-3.5">
                  <div className="text-[11px] text-graphite-500">Trades</div>
                  <div dir="ltr" className="mt-1 font-mono text-sm font-semibold text-graphite-900">
                    {history ? history.totalTrades : loadingHistory ? '…' : '0'}
                  </div>
                </div>
                <div className="rounded-xl border border-graphite-100 bg-surface p-3.5">
                  <div className="text-[11px] text-graphite-500">1h Volume</div>
                  <div dir="ltr" className="mt-1 font-mono text-sm font-semibold text-graphite-900">
                    {history ? `${formatUnits(history.volume1h, 18, 4)} WETH` : '—'}
                  </div>
                </div>
                <div className="col-span-2 rounded-xl border border-graphite-100 bg-surface p-3.5 sm:col-span-1">
                  <div className="text-[11px] text-graphite-500">24h Volume</div>
                  <div dir="ltr" className="mt-1 font-mono text-sm font-semibold text-graphite-900">
                    {history ? `${formatUnits(history.volume24h, 18, 4)} WETH` : '—'}
                  </div>
                </div>
              </div>
            </div>

            {/* Right Column: Compact 1-Click Buy/Sell Panel + Live Trade Feed */}
            <div className="space-y-4">
              <CurveSwapPanel initialCurveAddress={meta.curveAddress} />

              {/* Recent On-Chain Trades */}
              <section className="space-y-3 rounded-xl border border-graphite-100 bg-surface p-4">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold text-graphite-900">Recent Trades</h2>
                  <span className="text-[10px] text-graphite-500">
                    {loadingHistory ? 'Scanning logs…' : `${history?.totalTrades ?? 0} on-chain`}
                  </span>
                </div>

                {!history || history.trades.length === 0 ? (
                  <p className="rounded-lg border border-graphite-100 bg-canvas p-4 text-center text-xs text-graphite-500">
                    {loadingHistory
                      ? 'Fetching recent buys & sells from GIWA Sepolia…'
                      : 'No WETH transfers recorded in the recent scan window yet.'}
                  </p>
                ) : (
                  <div className="max-h-[340px] space-y-1.5 overflow-y-auto pe-1">
                    {history.trades.slice(0, 30).map((tr) => (
                      <a
                        key={tr.id}
                        href={getExplorerTxUrl(tr.txHash)}
                        target="_blank"
                        rel="noreferrer"
                        className="flex items-center justify-between gap-2 rounded-lg border border-graphite-100 bg-canvas px-2.5 py-2 text-[11px] transition hover:border-accent-600/60"
                      >
                        <div className="flex items-center gap-2">
                          <span
                            className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase ${
                              tr.side === 'buy'
                                ? 'bg-emerald-50 text-emerald-700'
                                : 'bg-red-50 text-red-700'
                            }`}
                          >
                            {tr.side}
                          </span>
                          <span dir="ltr" className="font-mono text-graphite-700">
                            {shortAddress(tr.trader)}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 font-mono">
                          <span dir="ltr" className="font-semibold text-graphite-900">
                            {formatUnits(tr.wethAmount, 18, 5)} WETH
                          </span>
                          <span className="text-[10px] text-graphite-500">{relativeTimeLabel(tr.timestamp)}</span>
                          <ExternalLink className="h-3 w-3 text-graphite-400" />
                        </div>
                      </a>
                    ))}
                  </div>
                )}
              </section>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
