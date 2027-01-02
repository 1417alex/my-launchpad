'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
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
import { TokenAvatar } from '@/components/TokenVisuals';
import { REFRESH_BALANCES_EVENT } from '@/components/WalletProvider';
import { BRAND_CONFIG } from '@/config/brand';
import { useI18n } from '@/i18n/I18nProvider';
import { getExplorerAddressUrl, getExplorerTxUrl } from '@/config/chain';
import {
  assertAddress,
  decodeAddress,
  decodeString,
  decodeUint256,
  encodeCurveRead,
  encodeDecimals,
  encodeName,
  encodeSymbol,
  formatUnits,
  formatWethReserve,
  priorityEthCall,
} from '@/lib/ammora-onchain-encoder';
import { discoverGiwaLaunches, getDiscoverySnapshot } from '@/lib/discover-giwa-launches';
import { readMyCreatedCurves, readSavedCurves } from '@/lib/launched-tokens';
import { resolveImageUrlFromMetadataUri } from '@/lib/token-metadata';
import { buildShareOnXUrl } from '@/lib/social';
import {
  fetchCurveTradeHistory,
  getCachedTradeHistory,
  type TradeHistorySummary,
} from '@/lib/trade-history';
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
  imageUrl?: string;
}

function safeBigInt(val: string | undefined): bigint {
  if (!val) return 0n;
  try {
    return BigInt(val);
  } catch {
    return 0n;
  }
}

function findCachedMeta(inputAddr: string): TokenPageMeta | null {
  if (typeof window === 'undefined' || !/^0x[0-9a-fA-F]{40}$/.test(inputAddr)) {
    return null;
  }
  const lower = inputAddr.toLowerCase();
  const snap = getDiscoverySnapshot();
  const disc = snap.launches.find(
    (l) => l.curveAddress.toLowerCase() === lower || l.tokenAddress.toLowerCase() === lower,
  );
  if (disc) {
    return {
      curveAddress: disc.curveAddress,
      baseToken: disc.tokenAddress,
      name: disc.name || disc.symbol || 'Token',
      symbol: disc.symbol || 'TOKEN',
      decimals: disc.baseDecimals || 9,
      status: disc.status,
      quoteReserve: safeBigInt(disc.quoteReserve),
      migrationQuoteThreshold: safeBigInt(disc.migrationQuoteThreshold),
      ...(disc.imageUrl ? { imageUrl: disc.imageUrl } : {}),
    };
  }
  const saved = readSavedCurves().find(
    (c) => c.curveAddress.toLowerCase() === lower || c.tokenAddress.toLowerCase() === lower,
  );
  if (saved) {
    return {
      curveAddress: saved.curveAddress,
      baseToken: saved.tokenAddress,
      name: saved.name || saved.symbol || 'Token',
      symbol: saved.symbol || 'TOKEN',
      decimals: 9,
      status: typeof saved.status === 'number' ? saved.status : 1,
      quoteReserve: 0n,
      migrationQuoteThreshold: 0n,
    };
  }
  return null;
}

function relativeTimeLabel(unixSec: number): string {
  const diff = Math.max(0, Math.floor(Date.now() / 1000) - unixSec);
  if (diff < 60) return `${diff}s ago`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}

function TokenPageSkeleton() {
  return (
    <div className="space-y-5 animate-pulse" aria-busy="true" aria-label="Loading token market">
      {/* Header skeleton */}
      <div className="rounded-xl border border-graphite-100 bg-surface p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="h-12 w-12 rounded-xl bg-graphite-100" />
            <div className="space-y-2">
              <div className="h-6 w-36 rounded bg-graphite-100" />
              <div className="h-3.5 w-52 rounded bg-graphite-100" />
            </div>
          </div>
          <div className="flex items-center gap-6">
            <div className="space-y-1.5">
              <div className="h-3 w-14 rounded bg-graphite-100" />
              <div className="h-5 w-24 rounded bg-graphite-100" />
            </div>
            <div className="space-y-1.5">
              <div className="h-3 w-14 rounded bg-graphite-100" />
              <div className="h-5 w-16 rounded bg-graphite-100" />
            </div>
          </div>
        </div>
      </div>

      {/* 2-column skeleton */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_400px] xl:grid-cols-[minmax(0,1fr)_460px]">
        <div className="space-y-4">
          <div className="h-[360px] rounded-xl border border-graphite-100 bg-surface" />
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            {[0, 1, 2, 3, 4].map((i) => (
              <div key={i} className="h-[70px] rounded-xl border border-graphite-100 bg-surface" />
            ))}
          </div>
        </div>
        <div className="space-y-4">
          <div className="h-[430px] rounded-xl border border-graphite-100 bg-surface" />
          <div className="h-[220px] rounded-xl border border-graphite-100 bg-surface" />
        </div>
      </div>
    </div>
  );
}

export default function TokenDetailPage() {
  const { t } = useI18n();
  const params = useParams();
  const router = useRouter();
  const rawParam = typeof params?.address === 'string' ? params.address.trim() : '';
  const lastNavigatedRef = useRef<string | null>(null);

  // Frame-0 instant synchronous seed from Discover snapshot / localStorage cache
  const [meta, setMeta] = useState<TokenPageMeta | null>(() => findCachedMeta(rawParam));
  const [refreshingMeta, setRefreshingMeta] = useState(false);
  const [metaError, setMetaError] = useState<string | null>(null);

  const [history, setHistory] = useState<TradeHistorySummary | null>(() => {
    const seeded = findCachedMeta(rawParam);
    return seeded ? getCachedTradeHistory(seeded.curveAddress) : getCachedTradeHistory(rawParam);
  });
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [copied, setCopied] = useState(false);

  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    lastNavigatedRef.current = null;
  }, [rawParam]);

  const handleSelectedCurveChange = useCallback(
    (nextCurveAddress: string) => {
      const trimmed = nextCurveAddress.trim();
      const normalizedNext = trimmed.toLowerCase();
      if (!normalizedNext || !/^0x[0-9a-f]{40}$/.test(normalizedNext)) return;
      const currentUrl = rawParam.toLowerCase();
      const currentCurve = meta?.curveAddress.toLowerCase();
      const currentBase = meta?.baseToken.toLowerCase();
      if (
        normalizedNext === currentUrl ||
        (currentCurve && normalizedNext === currentCurve) ||
        (currentBase && normalizedNext === currentBase)
      ) {
        return;
      }
      if (lastNavigatedRef.current === normalizedNext) return;
      lastNavigatedRef.current = normalizedNext;
      router.push(`/token/${trimmed}`);
    },
    [rawParam, meta?.curveAddress, meta?.baseToken, router],
  );

  const refreshLiveMeta = useCallback(async (inputAddr: string, hadCache: boolean) => {
    if (!/^0x[0-9a-fA-F]{40}$/.test(inputAddr)) {
      setMeta(null);
      setMetaError('Invalid token or curve address.');
      return;
    }

    setRefreshingMeta(true);
    setMetaError(null);
    try {
      const lower = inputAddr.toLowerCase();
      const cached = findCachedMeta(inputAddr);
      let curveAddr = assertAddress(cached ? cached.curveAddress : inputAddr, 'Curve address');

      let statusHex: `0x${string}` | null = null;
      try {
        statusHex = await priorityEthCall(curveAddr, encodeCurveRead('status'));
      } catch {
        // Fallback only for cold direct baseToken URLs not yet in cache
        const fresh = await discoverGiwaLaunches({ force: false });
        const found = fresh.find((l) => l.tokenAddress.toLowerCase() === lower);
        if (found) {
          curveAddr = found.curveAddress;
          statusHex = await priorityEthCall(curveAddr, encodeCurveRead('status'));
        }
      }

      if (!statusHex) {
        if (!hadCache) throw new Error('Could not find an active bonding curve for this address.');
        return;
      }

      const status = Number(decodeUint256(statusHex));
      if (!(status === 1 || status === 2 || status === 3)) {
        if (!hadCache) throw new Error('This address is not a Liberty bonding curve contract.');
        return;
      }

      const [baseTokenHex, quoteResHex, migQuoteHex] = await Promise.all([
        priorityEthCall(curveAddr, encodeCurveRead('baseToken')),
        priorityEthCall(curveAddr, encodeCurveRead('quoteReserve')),
        priorityEthCall(curveAddr, encodeCurveRead('migrationQuoteThreshold')),
      ]);
      const baseToken = decodeAddress(baseTokenHex);
      if (baseToken.toLowerCase() === ZERO_ADDRESS) {
        if (!hadCache) throw new Error('Invalid curve baseToken.');
        return;
      }

      let name = cached?.name ?? 'Token';
      let symbol = cached?.symbol ?? 'TOKEN';
      let decimals = cached?.decimals ?? 9;
      if (!cached || cached.quoteReserve === 0n) {
        try {
          const [symHex, nameHex, decHex] = await Promise.all([
            priorityEthCall(baseToken, encodeSymbol()),
            priorityEthCall(baseToken, encodeName()),
            priorityEthCall(baseToken, encodeDecimals()),
          ]);
          const s = decodeString(symHex);
          const n = decodeString(nameHex);
          const d = Number(decodeUint256(decHex));
          if (s) symbol = s;
          if (n) name = n;
          if (Number.isInteger(d) && d >= 0 && d <= 18) decimals = d;
        } catch {
          // keep cached/safe defaults
        }
      }

      const localEntry = [...readMyCreatedCurves(), ...readSavedCurves()].find(
        (e) => e.curveAddress.toLowerCase() === curveAddr.toLowerCase(),
      );
      const initialImageUrl = cached?.imageUrl || localEntry?.imageUrl;
      setMeta({
        curveAddress: curveAddr,
        baseToken,
        name,
        symbol,
        decimals,
        status,
        quoteReserve: decodeUint256(quoteResHex),
        migrationQuoteThreshold: decodeUint256(migQuoteHex),
        ...(initialImageUrl ? { imageUrl: initialImageUrl } : {}),
      });
      if (!initialImageUrl) {
        const discForImg = getDiscoverySnapshot().launches.find(
          (l) => l.curveAddress.toLowerCase() === curveAddr.toLowerCase(),
        );
        if (discForImg?.metadataURI) {
          void resolveImageUrlFromMetadataUri(discForImg.metadataURI, 3_000)
            .then((resolved) => {
              if (!resolved) return;
              setMeta((prev) =>
                prev && prev.curveAddress.toLowerCase() === curveAddr.toLowerCase() && !prev.imageUrl
                  ? { ...prev, imageUrl: resolved }
                  : prev,
              );
            })
            .catch(() => {});
        }
      }
    } catch (err) {
      if (!hadCache) {
        setMeta(null);
        setMetaError(err instanceof Error ? err.message : 'Failed to load token details.');
      }
    } finally {
      setRefreshingMeta(false);
    }
  }, []);

  const loadTrades = useCallback(async (curveAddr: `0x${string}`, force = false) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoadingHistory(true);
    try {
      const res = await fetchCurveTradeHistory(curveAddr, { force, signal: controller.signal });
      if (!controller.signal.aborted) {
        setHistory(res);
      }
    } catch {
      // keep previous trade history
    } finally {
      if (!controller.signal.aborted) {
        setLoadingHistory(false);
      }
    }
  }, []);

  // Re-seed synchronously on navigation & fire metadata + trade history independently in parallel
  useEffect(() => {
    const cached = findCachedMeta(rawParam);
    if (cached) {
      setMeta(cached);
      setMetaError(null);
      const cachedHist = getCachedTradeHistory(cached.curveAddress);
      if (cachedHist) setHistory(cachedHist);
      void loadTrades(cached.curveAddress, false);
    }
    void refreshLiveMeta(rawParam, Boolean(cached));

    return () => {
      abortRef.current?.abort();
    };
  }, [rawParam, refreshLiveMeta, loadTrades]);

  // If cold link resolved a curveAddress that wasn't cached yet, fetch its trades
  useEffect(() => {
    if (!meta || history) return;
    void loadTrades(meta.curveAddress, false);
  }, [meta?.curveAddress, history, loadTrades]);

  // Refresh curve metrics + live trade feed right after any swap confirms
  useEffect(() => {
    if (typeof window === 'undefined' || !meta) return;
    const onTxRefresh = () => {
      void refreshLiveMeta(meta.curveAddress, true);
      void loadTrades(meta.curveAddress, true);
    };
    window.addEventListener(REFRESH_BALANCES_EVENT, onTxRefresh);
    return () => window.removeEventListener(REFRESH_BALANCES_EVENT, onTxRefresh);
  }, [meta, refreshLiveMeta, loadTrades]);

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
        text: `Trading $${meta.symbol} (${meta.name}) on ${BRAND_CONFIG.name} (GIWA Sepolia)! Reserve: ${formatWethReserve(meta.quoteReserve)} WETH (${progressPct.toFixed(1)}%).`,
        url: typeof window !== 'undefined' ? `${window.location.origin}/token/${meta.curveAddress}` : undefined,
      })
    : '#';

  return (
    <div className="w-full max-w-[1680px] space-y-5">
      <div className="flex items-center justify-between gap-3">
        <Link
          href="/"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-graphite-500 transition hover:text-accent-600"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          {t.token.backToDiscover}
        </Link>
        {meta && (
          <button
            type="button"
            disabled={refreshingMeta || loadingHistory}
            onClick={() => {
              void refreshLiveMeta(meta.curveAddress, true);
              void loadTrades(meta.curveAddress, true);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-graphite-100 bg-surface px-3 py-1.5 text-xs font-medium text-graphite-700 hover:border-accent-600 hover:text-accent-600 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshingMeta || loadingHistory ? 'animate-spin' : ''}`} />
            {refreshingMeta || loadingHistory ? '…' : t.token.refreshBtn}
          </button>
        )}
      </div>

      {!meta && !metaError && <TokenPageSkeleton />}

      {!meta && metaError && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-center text-xs text-red-800">
          {metaError}
        </div>
      )}

      {meta && (
        <>
          {/* Top Token Header Bar (renders instantly on frame 0!) */}
          <section
            className={`token-card relative overflow-hidden rounded-xl border p-5 ${
              isGraduated
                ? 'token-card-migrated'
                : meta.status === 2
                  ? 'token-card-ready'
                  : 'token-card-active'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex min-w-0 items-center gap-3.5">
                <TokenAvatar symbol={meta.symbol} name={meta.name} seed={meta.curveAddress} status={meta.status} imageUrl={meta.imageUrl} size="lg" />
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h1 dir="ltr" className="token-card-title truncate text-xl font-bold sm:text-2xl">
                      ${meta.symbol}
                    </h1>
                    {meta.name && meta.name !== meta.symbol && (
                      <span className="token-card-sub truncate text-sm">{meta.name}</span>
                    )}
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                        isGraduated
                          ? 'status-pill-migrated'
                          : meta.status === 2
                            ? 'status-pill-ready'
                            : 'status-pill-active'
                      }`}
                    >
                      {meta.status === 3 ? t.status.migrated : meta.status === 2 ? t.status.ready : t.status.active}
                    </span>
                  </div>

                  <div className="token-card-sub flex flex-wrap items-center gap-3 text-xs">
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard?.writeText(meta.baseToken);
                        setCopied(true);
                        setTimeout(() => setCopied(false), 1500);
                      }}
                      className="inline-flex items-center gap-1 font-mono hover:text-accent-600"
                      title="Copy token contract address"
                    >
                      <span>CA: {shortAddress(meta.baseToken)}</span>
                      {copied ? <Check className="h-3.5 w-3.5 text-emerald-300" /> : <Copy className="h-3.5 w-3.5" />}
                    </button>
                    <a
                      href={getExplorerAddressUrl(meta.baseToken)}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 hover:text-accent-600"
                    >
                      {t.token.explorerLink} <ExternalLink className="h-3 w-3" />
                    </a>
                    <a
                      href={shareHref}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 hover:text-accent-600"
                    >
                      {t.token.shareOnX} <Share2 className="h-3 w-3" />
                    </a>
                  </div>
                </div>
              </div>

              <div className="token-card-value flex flex-wrap items-center gap-5">
                <div>
                  <div className="token-card-muted text-[11px]">{t.token.reserveLabel}</div>
                  <div dir="ltr" className="font-mono text-lg font-bold">
                    {formatWethReserve(meta.quoteReserve)} WETH
                  </div>
                </div>
                <div>
                  <div className="token-card-muted text-[11px]">{t.token.progressLabel}</div>
                  <div dir="ltr" className="token-card-accent-pct font-mono text-lg font-bold">
                    {progressPct.toFixed(1)}%
                  </div>
                </div>
                <Link
                  href={`/liquidity?curve=${meta.curveAddress}`}
                  className="token-card-btn-secondary rounded-lg px-3 py-1.5 text-xs font-medium transition"
                >
                  {t.token.liquidityBtn}
                </Link>
              </div>
            </div>
          </section>

          {/* Pro Trading Terminal: Chart + Stats (left) & Recent Trades (right), Wide Buy/Sell Deck below */}
          <div className="space-y-5">
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
              {/* Left (~66%): Interactive On-Chain Chart + 5 Stat Cards */}
              <div className="min-w-0 space-y-4 lg:col-span-8">
                <TokenPriceChart
                  trades={history?.trades ?? []}
                  currentReserveWei={meta.quoteReserve}
                  migrationThresholdWei={meta.migrationQuoteThreshold}
                  loading={loadingHistory && !history}
                />

                <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                  <div className="rounded-xl border border-graphite-100 bg-surface p-3.5">
                    <div className="text-[11px] text-graphite-500">{t.token.reserveLabel} (WETH)</div>
                    <div dir="ltr" className="mt-1 font-mono text-sm font-semibold text-graphite-900">
                      {formatWethReserve(meta.quoteReserve)}
                    </div>
                  </div>
                  <div className="rounded-xl border border-graphite-100 bg-surface p-3.5">
                    <div className="text-[11px] text-graphite-500">{t.token.graduationPct}</div>
                    <div dir="ltr" className="mt-1 font-mono text-sm font-semibold text-emerald-500">
                      {progressPct.toFixed(1)}%
                    </div>
                  </div>
                  <div className="rounded-xl border border-graphite-100 bg-surface p-3.5">
                    <div className="text-[11px] text-graphite-500">{t.token.tradesLabel}</div>
                    <div dir="ltr" className="mt-1 font-mono text-sm font-semibold text-graphite-900">
                      {history ? history.totalTrades : loadingHistory ? '…' : '0'}
                    </div>
                  </div>
                  <div className="rounded-xl border border-graphite-100 bg-surface p-3.5">
                    <div className="text-[11px] text-graphite-500">{t.token.volume1h}</div>
                    <div dir="ltr" className="mt-1 font-mono text-sm font-semibold text-graphite-900">
                      {history ? `${formatUnits(history.volume1h, 18, 4)} WETH` : loadingHistory ? '…' : '0 WETH'}
                    </div>
                  </div>
                  <div className="col-span-2 rounded-xl border border-graphite-100 bg-surface p-3.5 sm:col-span-1">
                    <div className="text-[11px] text-graphite-500">{t.token.volume24h}</div>
                    <div dir="ltr" className="mt-1 font-mono text-sm font-semibold text-graphite-900">
                      {history ? `${formatUnits(history.volume24h, 18, 4)} WETH` : loadingHistory ? '…' : '0 WETH'}
                    </div>
                  </div>
                </div>
              </div>

              {/* Right (~33%): Live Recent Trades (height-matched, scrollable) */}
              <div className="min-w-0 lg:col-span-4">
                <section className="flex h-full flex-col space-y-3 rounded-xl border border-graphite-100 bg-surface p-4 lg:max-h-[470px]">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold text-graphite-900">{t.token.recentTrades}</h2>
                  <span className="text-[10px] text-graphite-500">
                    {loadingHistory ? 'Updating…' : `${history?.totalTrades ?? 0} on-chain`}
                  </span>
                </div>

                {loadingHistory && !history ? (
                  <div className="space-y-1.5 animate-pulse">
                    {[0, 1, 2, 3].map((i) => (
                      <div key={i} className="h-8 rounded-lg border border-graphite-100 bg-canvas" />
                    ))}
                  </div>
                ) : !history || history.trades.length === 0 ? (
                  <p className="rounded-lg border border-graphite-100 bg-canvas p-4 text-center text-xs text-graphite-500">
                    No WETH transfers recorded in the recent scan window yet.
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

            {/* Spacious Full-Width Buy / Sell Trading Deck */}
            <div className="min-w-0">
              <CurveSwapPanel
                key={meta.curveAddress.toLowerCase()}
                initialCurveAddress={meta.curveAddress}
                onSelectedCurveChange={handleSelectedCurveChange}
                variant="wide"
              />
            </div>
          </div>
        </>
      )}
    </div>
  );
}
