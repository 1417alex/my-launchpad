'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Activity, ExternalLink, RefreshCw, Search, Share2, Trophy } from 'lucide-react';
import { BRAND_CONFIG } from '@/config/brand';
import { formatUnits } from '@/lib/ammora-onchain-encoder';
import {
  discoverGiwaLaunches,
  subscribeDiscoveryState,
  type DiscoveredLaunch,
} from '@/lib/discover-giwa-launches';
import { buildShareOnXUrl } from '@/lib/social';
import { shortAddress } from '@/lib/wallet';
import { useI18n } from '@/i18n/I18nProvider';

type StatusFilter = 'all' | 'active' | 'ready' | 'migrated';

export function LiveLaunchesStrip() {
  const { t } = useI18n();
  const [launches, setLaunches] = useState<DiscoveredLaunch[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [scannedBlocks, setScannedBlocks] = useState<number>(0);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<StatusFilter>('all');

  const triggerRefresh = useCallback((force: boolean) => {
    discoverGiwaLaunches({ force }).catch(() => {
      // errors are published through subscribeDiscoveryState
    });
  }, []);

  useEffect(() => {
    const unsubscribe = subscribeDiscoveryState((snapshot) => {
      setLaunches(snapshot.launches);
      setLoading(snapshot.loading);
      setError(snapshot.error);
      setScannedBlocks(snapshot.scannedBlocks);
    });
    triggerRefresh(false);
    return unsubscribe;
  }, [triggerRefresh]);

  const stats = useMemo(() => {
    let activeCount = 0;
    let readyCount = 0;
    let migratedCount = 0;
    let totalReserve = 0n;
    for (const item of launches) {
      if (item.status === 1) activeCount++;
      else if (item.status === 2) readyCount++;
      else if (item.status === 3) migratedCount++;
      totalReserve += BigInt(item.quoteReserve || '0');
    }
    return {
      total: launches.length,
      activeCount,
      readyCount,
      migratedCount,
      totalReserve,
    };
  }, [launches]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return launches.filter((item) => {
      if (filter === 'active' && item.status !== 1) return false;
      if (filter === 'ready' && item.status !== 2) return false;
      if (filter === 'migrated' && item.status !== 3) return false;
      if (!q) return true;
      return (
        item.symbol.toLowerCase().includes(q) ||
        item.name.toLowerCase().includes(q) ||
        item.curveAddress.toLowerCase().includes(q) ||
        item.tokenAddress.toLowerCase().includes(q)
      );
    });
  }, [launches, search, filter]);

  const leaderboard = useMemo(() => {
    return [...launches]
      .sort((a, b) => {
        const ra = BigInt(a.quoteReserve || '0');
        const rb = BigInt(b.quoteReserve || '0');
        if (rb > ra) return 1;
        if (rb < ra) return -1;
        return b.blockNumber - a.blockNumber;
      })
      .slice(0, 5);
  }, [launches]);

  const pulseItems = useMemo(() => {
    return [...launches].sort((a, b) => b.blockNumber - a.blockNumber).slice(0, 5);
  }, [launches]);

  const statusBadge = (status: number) => {
    if (status === 2) return { label: t.status.ready, cls: 'bg-emerald-50 text-emerald-700' };
    if (status === 3) return { label: t.status.migrated, cls: 'bg-accent-50 text-accent-600' };
    return { label: t.status.active, cls: 'bg-amber-50 text-amber-800' };
  };

  return (
    <div className="space-y-5">
      {/* Live Hero Metrics Bar */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
        <div className="rounded-xl border border-graphite-100 bg-surface p-4 lg:p-5">
          <div className="text-xs text-graphite-500">{t.discover.statLiveCurves}</div>
          <div dir="ltr" className="mt-1.5 font-mono text-2xl font-semibold text-graphite-900 xl:text-3xl">
            {stats.total}
          </div>
        </div>
        <div className="rounded-xl border border-graphite-100 bg-surface p-4 lg:p-5">
          <div className="text-xs text-graphite-500">{t.discover.statActive}</div>
          <div dir="ltr" className="mt-1.5 font-mono text-2xl font-semibold text-amber-500 xl:text-3xl">
            {stats.activeCount}
          </div>
        </div>
        <div className="rounded-xl border border-graphite-100 bg-surface p-4 lg:p-5">
          <div className="text-xs text-graphite-500">{t.discover.statReady}</div>
          <div dir="ltr" className="mt-1.5 font-mono text-2xl font-semibold text-emerald-500 xl:text-3xl">
            {stats.readyCount}
          </div>
        </div>
        <div className="rounded-xl border border-graphite-100 bg-surface p-4 lg:p-5">
          <div className="text-xs text-graphite-500">{t.discover.statMigrated}</div>
          <div dir="ltr" className="mt-1.5 font-mono text-2xl font-semibold text-accent-600 xl:text-3xl">
            {stats.migratedCount}
          </div>
        </div>
        <div className="col-span-2 rounded-xl border border-graphite-100 bg-surface p-4 sm:col-span-1 lg:p-5">
          <div className="text-xs text-graphite-500">{t.discover.statTotalReserve}</div>
          <div dir="ltr" className="mt-1.5 font-mono text-xl font-semibold text-graphite-900 xl:text-2xl">
            {formatUnits(stats.totalReserve, 18, 4)} WETH
          </div>
        </div>
      </div>

      {/* Main Grid: Token Cards + Side Panels (Pulse, Leaderboard, X Community) */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1fr_340px]">
        <section className="space-y-4 rounded-xl border border-graphite-100 bg-surface p-4 lg:p-5">
          {/* Search, Filters & Refresh */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative min-w-[240px] flex-1">
              <Search className="pointer-events-none absolute top-3 start-3 h-4 w-4 text-graphite-500" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t.discover.searchPlaceholder}
                className="w-full rounded-lg border border-graphite-100 bg-canvas py-2.5 pe-3 ps-9 text-xs sm:text-sm text-graphite-900 placeholder:text-graphite-500"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  ['all', t.discover.filterAll],
                  ['active', t.discover.statActive],
                  ['ready', t.discover.statReady],
                  ['migrated', t.discover.statMigrated],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setFilter(key)}
                  className={`rounded-lg px-3 py-2 text-xs font-medium transition ${
                    filter === key
                      ? 'bg-accent-600 text-white'
                      : 'border border-graphite-100 bg-canvas text-graphite-700 hover:border-accent-600 hover:text-accent-600'
                  }`}
                >
                  {label}
                </button>
              ))}

              <button
                type="button"
                disabled={loading}
                onClick={() => triggerRefresh(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-graphite-100 bg-canvas px-3 py-2 text-xs font-medium text-graphite-700 transition hover:border-accent-600 hover:text-accent-600 disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
                {loading
                  ? scannedBlocks > 0
                    ? `${t.discover.scanning} (${scannedBlocks.toLocaleString()})`
                    : t.discover.scanning
                  : t.discover.refresh}
              </button>
            </div>
          </div>

          {error && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-[11px] text-amber-900">
              <span>{error}</span>
              <button
                type="button"
                onClick={() => triggerRefresh(true)}
                className="shrink-0 rounded border border-amber-300 bg-white px-2 py-0.5 font-medium text-amber-900 hover:bg-amber-100"
              >
                {t.discover.refresh}
              </button>
            </div>
          )}

          {!loading && !error && filtered.length === 0 && (
            <div className="rounded-lg border border-graphite-100 bg-canvas p-6 text-center text-xs text-graphite-500">
              <p>{t.discover.emptyState}</p>
              <Link href="/create" className="mt-2 inline-block font-medium text-accent-600 hover:underline">
                {t.discover.launchLink}
              </Link>
            </div>
          )}

          {filtered.length > 0 && (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {filtered.map((item) => {
                const reserve = BigInt(item.quoteReserve || '0');
                const threshold = BigInt(item.migrationQuoteThreshold || '0');
                const pct =
                  threshold > 0n
                    ? Math.max(0, Math.min(100, Number((reserve * 10000n) / threshold) / 100))
                    : 0;
                const badge = statusBadge(item.status);
                const shareHref = buildShareOnXUrl({
                  text: `Trading ${item.symbol} (${item.name}) on ${BRAND_CONFIG.name} (GIWA Sepolia)! Reserve: ${formatUnits(reserve, 18, 4)} WETH (${pct.toFixed(1)}%).`,
                  url:
                    typeof window !== 'undefined'
                      ? `${window.location.origin}/swap?curve=${item.curveAddress}`
                      : undefined,
                });

                return (
                  <div
                    key={item.curveAddress}
                    className="flex flex-col justify-between space-y-3 rounded-xl border border-graphite-100 bg-canvas p-4 text-xs transition hover:border-accent-600/60"
                  >
                    <div className="space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="truncate text-sm font-semibold text-graphite-900">
                            <span dir="ltr">{item.symbol}</span>
                            {item.name && item.name !== item.symbol ? (
                              <span className="ms-1.5 text-xs font-normal text-graphite-500">
                                · {item.name}
                              </span>
                            ) : null}
                          </div>
                          <div dir="ltr" className="mt-0.5 font-mono text-[10px] text-graphite-500">
                            {shortAddress(item.curveAddress)}
                          </div>
                        </div>
                        <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${badge.cls}`}>
                          {badge.label}
                        </span>
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex justify-between font-mono text-[10px] text-graphite-500">
                          <span>{t.discover.reserveProgress}</span>
                          <span dir="ltr" className="text-graphite-700">
                            {formatUnits(reserve, 18, 6)} / {formatUnits(threshold, 18, 6)} WETH ({pct.toFixed(1)}%)
                          </span>
                        </div>
                        <div className="h-1.5 overflow-hidden rounded-full bg-graphite-100">
                          <div
                            className="h-full rounded-full bg-accent-600 transition-all"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 pt-1">
                      <Link
                        href={`/swap?curve=${item.curveAddress}`}
                        className="flex-1 rounded-lg bg-accent-600 px-3 py-1.5 text-center text-[11px] font-medium text-white transition hover:bg-accent-500"
                      >
                        {t.discover.trade}
                      </Link>
                      <Link
                        href={`/liquidity?curve=${item.curveAddress}`}
                        className="rounded-lg border border-graphite-100 bg-surface px-2.5 py-1.5 text-[11px] font-medium text-graphite-700 transition hover:border-accent-600 hover:text-accent-600"
                      >
                        {t.discover.liquidityBtn}
                      </Link>
                      <a
                        href={shareHref}
                        target="_blank"
                        rel="noreferrer"
                        title={t.discover.shareOnX}
                        className="inline-flex items-center justify-center rounded-lg border border-graphite-100 bg-surface p-1.5 text-graphite-700 transition hover:border-accent-600 hover:text-accent-600"
                      >
                        <Share2 className="h-3.5 w-3.5" />
                      </a>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Right Side Column: Pulse, Leaderboard, Official X Community */}
        <div className="space-y-4">
          {/* Pulse live feed */}
          <section className="space-y-3 rounded-xl border border-graphite-100 bg-surface p-4 lg:p-5 text-xs sm:text-sm">
            <div className="flex items-center gap-2.5">
              <Activity className="h-4 w-4 text-accent-600" />
              <div>
                <h3 className="font-semibold text-graphite-900">{t.discover.pulseTitle}</h3>
                <p className="text-xs text-graphite-500">{t.discover.pulseSubtitle}</p>
              </div>
            </div>
            {pulseItems.length === 0 ? (
              <p className="text-[11px] text-graphite-500">—</p>
            ) : (
              <ul className="space-y-2">
                {pulseItems.map((item) => {
                  const badge = statusBadge(item.status);
                  return (
                    <li
                      key={item.curveAddress}
                      className="flex items-center justify-between gap-2 rounded-lg border border-graphite-100 bg-canvas px-2.5 py-2"
                    >
                      <div className="min-w-0">
                        <Link
                          href={`/swap?curve=${item.curveAddress}`}
                          dir="ltr"
                          className="block truncate font-semibold text-graphite-900 hover:text-accent-600"
                        >
                          {item.symbol}
                        </Link>
                        <span dir="ltr" className="font-mono text-[10px] text-graphite-500">
                          {item.blockNumber > 0 ? `#${item.blockNumber}` : shortAddress(item.curveAddress)}
                        </span>
                      </div>
                      <span className={`shrink-0 rounded px-1.5 py-0.5 text-[9px] font-medium ${badge.cls}`}>
                        {badge.label}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {/* Curve Leaderboard (100% live on-chain reserve) */}
          <section className="space-y-3 rounded-xl border border-graphite-100 bg-surface p-4 lg:p-5 text-xs sm:text-sm">
            <div className="flex items-center gap-2.5">
              <Trophy className="h-4 w-4 text-amber-500" />
              <div>
                <h3 className="font-semibold text-graphite-900">{t.discover.leaderboardTitle}</h3>
                <p className="text-xs text-graphite-500">{t.discover.leaderboardSubtitle}</p>
              </div>
            </div>
            {leaderboard.length === 0 ? (
              <p className="text-[11px] text-graphite-500">—</p>
            ) : (
              <ol className="space-y-2">
                {leaderboard.map((item, idx) => (
                  <li
                    key={item.curveAddress}
                    className="flex items-center justify-between gap-2 rounded-lg border border-graphite-100 bg-canvas px-2.5 py-2"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded bg-accent-50 font-mono text-[10px] font-semibold text-accent-600">
                        {idx + 1}
                      </span>
                      <Link
                        href={`/swap?curve=${item.curveAddress}`}
                        dir="ltr"
                        className="truncate font-semibold text-graphite-900 hover:text-accent-600"
                      >
                        {item.symbol}
                      </Link>
                    </div>
                    <span dir="ltr" className="shrink-0 font-mono text-[10px] text-graphite-700">
                      {formatUnits(BigInt(item.quoteReserve || '0'), 18, 4)} WETH
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </section>

          {/* Official X Community card (zero third-party embed scripts) */}
          <section className="space-y-3 rounded-xl border border-accent-100 bg-accent-50/60 p-4 lg:p-5 text-xs sm:text-sm">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-semibold text-graphite-900">{t.discover.xCommunityTitle}</h3>
              <span dir="ltr" className="font-mono text-xs text-accent-600">
                {BRAND_CONFIG.twitterHandle || 'X'}
              </span>
            </div>
            <p className="text-xs text-graphite-500">{t.discover.xCommunityDesc}</p>
            <a
              href={BRAND_CONFIG.twitterUrl || 'https://x.com'}
              target="_blank"
              rel="noreferrer"
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-accent-600 px-3.5 py-2.5 text-xs font-medium text-white transition hover:bg-accent-500"
            >
              {t.discover.followOnX}
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          </section>
        </div>
      </div>
    </div>
  );
}
