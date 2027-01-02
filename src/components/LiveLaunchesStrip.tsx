'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  ExternalLink,
  LayoutGrid,
  List,
  RefreshCw,
  Search,
  Share2,
  Trophy,
} from 'lucide-react';
import { MiniSparkline, TokenAvatar } from '@/components/TokenVisuals';
import { BRAND_CONFIG } from '@/config/brand';
import { AMMORA_DEPLOYMENT_PROFILE } from '@/config/chain';
import { formatWethReserve } from '@/lib/ammora-onchain-encoder';
import {
  discoverByCreator,
  discoverGiwaLaunches,
  lookupLaunchByAddress,
  seedDiscoveryLaunches,
  subscribeDiscoveryState,
  type DiscoveredLaunch,
} from '@/lib/discover-giwa-launches';
import { buildShareOnXUrl } from '@/lib/social';
import { shortAddress } from '@/lib/wallet';
import { useI18n } from '@/i18n/I18nProvider';
import { useWallet } from '@/components/WalletProvider';
import { readMyCreatedCurves, type SavedCurveEntry } from '@/lib/launched-tokens';

type SourceFilter = 'all' | 'liberty' | 'mine';
type StatusFilter = 'all' | 'active' | 'near' | 'migrated';
type SortOption = 'reserve' | 'newest' | 'closest';
type ViewMode = 'grid' | 'list';
type GridDensity = 3 | 4;

const PAGE_SIZE = 20;

function progressFor(item: DiscoveredLaunch): number {
  const reserve = BigInt(item.quoteReserve || '0');
  const threshold = BigInt(item.migrationQuoteThreshold || '0');
  if (threshold <= 0n) return 0;
  return Math.max(0, Math.min(100, Number((reserve * 10000n) / threshold) / 100));
}

export function LiveLaunchesStrip({
  initialLaunches = [],
}: {
  initialLaunches?: DiscoveredLaunch[];
} = {}) {
  const { t } = useI18n();
  const { address } = useWallet();
  const hasSsrLaunches = initialLaunches.length > 0;
  const seededSsrRef = useRef<boolean>(false);
  if (hasSsrLaunches && !seededSsrRef.current && typeof window !== 'undefined') {
    seededSsrRef.current = true;
    seedDiscoveryLaunches(initialLaunches);
  }
  const [launches, setLaunches] = useState<DiscoveredLaunch[]>(initialLaunches);
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>('all');
  const [createdEntries, setCreatedEntries] = useState<SavedCurveEntry[]>([]);
  const [directLookupLoading, setDirectLookupLoading] = useState<boolean>(false);
  const [directLookupNotFound, setDirectLookupNotFound] = useState<boolean>(false);
  const [creatorQueryLoading, setCreatorQueryLoading] = useState<boolean>(false);
  const lastLookupAddrRef = useRef<string | null>(null);
  const lastCreatorQueriedRef = useRef<string | null>(null);
  const [loading, setLoading] = useState<boolean>(!hasSsrLaunches);
  const [error, setError] = useState<string | null>(null);
  const [scannedBlocks, setScannedBlocks] = useState<number>(0);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<StatusFilter>('all');
  const [sortBy, setSortBy] = useState<SortOption>('reserve');
  const [viewMode, setViewMode] = useState<ViewMode>('grid');
  const [density, setDensity] = useState<GridDensity>(3);
  const [visibleCount, setVisibleCount] = useState<number>(PAGE_SIZE);

  const triggerRefresh = useCallback((force: boolean) => {
    discoverGiwaLaunches({ force }).catch(() => {
      // errors are published through subscribeDiscoveryState
    });
  }, []);

  useEffect(() => {
    if (initialLaunches.length > 0) {
      seedDiscoveryLaunches(initialLaunches);
    }
    const unsubscribe = subscribeDiscoveryState((snapshot) => {
      if (snapshot.launches.length > 0) {
        setLaunches(snapshot.launches);
      } else if (initialLaunches.length === 0) {
        setLaunches([]);
      }
      setLoading(snapshot.loading && snapshot.launches.length === 0 && initialLaunches.length === 0);
      setError(snapshot.error);
      setScannedBlocks(snapshot.scannedBlocks);
    });
    setCreatedEntries(readMyCreatedCurves());
    if (initialLaunches.length > 0) {
      discoverGiwaLaunches({ force: false, silent: true }).catch(() => {
        // silent background refresh
      });
    } else {
      triggerRefresh(false);
    }
    return unsubscribe;
  }, [initialLaunches, triggerRefresh]);

  // Fast indexed topics[3] query for connected wallet's created tokens
  useEffect(() => {
    const walletLower = address?.trim().toLowerCase();
    if (!walletLower || !/^0x[0-9a-f]{40}$/.test(walletLower)) return;
    if (lastCreatorQueriedRef.current === walletLower && sourceFilter !== 'mine') return;
    lastCreatorQueriedRef.current = walletLower;
    setCreatorQueryLoading(true);
    void discoverByCreator(walletLower).finally(() => {
      setCreatorQueryLoading(false);
    });
  }, [address, sourceFilter]);

  // Instant direct priorityEthCall lookup when user pastes a valid 0x address
  useEffect(() => {
    const trimmed = search.trim();
    if (!/^0x[0-9a-fA-F]{40}$/.test(trimmed)) {
      setDirectLookupLoading(false);
      setDirectLookupNotFound(false);
      lastLookupAddrRef.current = null;
      return;
    }
    const lower = trimmed.toLowerCase();
    const alreadyLoaded = launches.some(
      (l) => l.curveAddress.toLowerCase() === lower || l.tokenAddress.toLowerCase() === lower,
    );
    if (alreadyLoaded) {
      setDirectLookupLoading(false);
      setDirectLookupNotFound(false);
      return;
    }
    if (lastLookupAddrRef.current === lower) return;
    let active = true;
    const timer = setTimeout(() => {
      lastLookupAddrRef.current = lower;
      setDirectLookupLoading(true);
      setDirectLookupNotFound(false);
      void lookupLaunchByAddress(trimmed)
        .then((res) => {
          if (!active) return;
          setDirectLookupNotFound(!res);
        })
        .finally(() => {
          if (active) setDirectLookupLoading(false);
        });
    }, 180);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [search, launches]);

  const libertyPinnedSet = useMemo(
    () => new Set(BRAND_CONFIG.pinnedCurves.map((c) => c.curveAddress.toLowerCase())),
    [],
  );

  const libertyConfigIds = useMemo(
    () => new Set([(AMMORA_DEPLOYMENT_PROFILE.configId || '357').trim(), '357', '288']),
    [],
  );

  const createdByCurveMap = useMemo(() => {
    const map = new Map<string, SavedCurveEntry>();
    for (const entry of createdEntries) {
      map.set(entry.curveAddress.toLowerCase(), entry);
    }
    return map;
  }, [createdEntries]);

  const isLibertyLaunch = useCallback(
    (item: DiscoveredLaunch): boolean => {
      if (item.configId && libertyConfigIds.has(item.configId.trim())) return true;
      const addrLower = item.curveAddress.toLowerCase();
      if (libertyPinnedSet.has(addrLower)) return true;
      const local = createdByCurveMap.get(addrLower);
      if (local && (!local.configId || libertyConfigIds.has(local.configId.trim()))) return true;
      return false;
    },
    [libertyConfigIds, libertyPinnedSet, createdByCurveMap],
  );

  const isMyLaunch = useCallback(
    (item: DiscoveredLaunch): boolean => {
      const walletLower = address?.trim().toLowerCase();
      if (walletLower && item.creator && item.creator.toLowerCase() === walletLower) return true;
      const local = createdByCurveMap.get(item.curveAddress.toLowerCase());
      if (!local) return false;
      if (walletLower && local.creator) {
        return local.creator.toLowerCase() === walletLower;
      }
      return true;
    },
    [address, createdByCurveMap],
  );

  const sourceBuckets = useMemo(() => {
    const knownCurves = new Set(launches.map((l) => l.curveAddress.toLowerCase()));
    const walletLower = address?.trim().toLowerCase();
    const localPendingMine: DiscoveredLaunch[] = [];
    for (const entry of createdEntries) {
      const addrLower = entry.curveAddress.toLowerCase();
      if (knownCurves.has(addrLower)) continue;
      if (walletLower && entry.creator && entry.creator.toLowerCase() !== walletLower) continue;
      localPendingMine.push({
        curveAddress: entry.curveAddress as `0x${string}`,
        tokenAddress: (entry.tokenAddress || entry.curveAddress) as `0x${string}`,
        symbol: entry.symbol || 'TOKEN',
        name: entry.name || entry.symbol || 'New Launch',
        status: typeof entry.status === 'number' ? entry.status : 1,
        baseDecimals: 9,
        quoteReserve: '0',
        migrationQuoteThreshold: '0',
        blockNumber: 0,
        ...(entry.creator ? { creator: entry.creator } : {}),
        ...(entry.configId ? { configId: entry.configId } : {}),
        ...(entry.imageUrl ? { imageUrl: entry.imageUrl } : {}),
      });
    }
    const enrichedLaunches = launches.map((item) => {
      if (item.imageUrl) return item;
      const localImg = createdByCurveMap.get(item.curveAddress.toLowerCase())?.imageUrl;
      return localImg ? { ...item, imageUrl: localImg } : item;
    });
    const allMerged = localPendingMine.length > 0 ? [...localPendingMine, ...enrichedLaunches] : enrichedLaunches;
    const liberty = allMerged.filter(isLibertyLaunch);
    const mine = [...localPendingMine, ...enrichedLaunches.filter(isMyLaunch)];
    return {
      all: allMerged,
      liberty,
      mine,
    };
  }, [launches, createdEntries, createdByCurveMap, address, isLibertyLaunch, isMyLaunch]);

  const sourceLaunches = sourceBuckets[sourceFilter];

  const stats = useMemo(() => {
    let activeCount = 0;
    let readyCount = 0;
    let nearCount = 0;
    let migratedCount = 0;
    let totalReserve = 0n;
    for (const item of sourceLaunches) {
      const pct = progressFor(item);
      if (item.status === 1) activeCount++;
      else if (item.status === 2) readyCount++;
      else if (item.status === 3) migratedCount++;
      if (item.status !== 3 && (pct >= 50 || item.status === 2)) nearCount++;
      totalReserve += BigInt(item.quoteReserve || '0');
    }
    return {
      total: sourceLaunches.length,
      activeCount,
      readyCount,
      nearCount,
      migratedCount,
      totalReserve,
    };
  }, [sourceLaunches]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = sourceLaunches.filter((item) => {
      if (filter === 'active' && item.status !== 1) return false;
      if (filter === 'near' && (item.status === 3 || (progressFor(item) < 50 && item.status !== 2))) return false;
      if (filter === 'migrated' && item.status !== 3) return false;
      if (!q) return true;
      return (
        item.symbol.toLowerCase().includes(q) ||
        item.name.toLowerCase().includes(q) ||
        item.curveAddress.toLowerCase().includes(q) ||
        item.tokenAddress.toLowerCase().includes(q)
      );
    });

    return [...list].sort((a, b) => {
      if (sortBy === 'newest') return b.blockNumber - a.blockNumber;
      if (sortBy === 'closest') {
        const pa = a.status === 3 ? -1 : progressFor(a);
        const pb = b.status === 3 ? -1 : progressFor(b);
        if (pb !== pa) return pb - pa;
      }
      const ra = BigInt(a.quoteReserve || '0');
      const rb = BigInt(b.quoteReserve || '0');
      if (rb > ra) return 1;
      if (rb < ra) return -1;
      return b.blockNumber - a.blockNumber;
    });
  }, [sourceLaunches, search, filter, sortBy]);

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [sourceFilter, filter, search, sortBy]);

  const visibleLaunches = useMemo(
    () => filtered.slice(0, visibleCount),
    [filtered, visibleCount],
  );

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
    if (status === 2) return { label: t.status.ready, cls: 'status-pill-ready' };
    if (status === 3) return { label: t.status.migrated, cls: 'status-pill-migrated' };
    return { label: t.status.active, cls: 'status-pill-active' };
  };

  const gridColsCls =
    density === 4
      ? 'grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4'
      : 'grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3';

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
            {formatWethReserve(stats.totalReserve)} WETH
          </div>
        </div>
      </div>

      {/* Main Grid: Upgraded Full-Bleed Cards + Side Panels */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1fr_320px]">
        <section className="space-y-4 rounded-xl border border-graphite-100 bg-surface p-4 lg:p-5">
          {/* Top Search + Refresh Row */}
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative min-w-[220px] flex-1">
              <Search className="pointer-events-none absolute top-3 start-3 h-4 w-4 text-graphite-500" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t.discover.searchPlaceholder}
                className="w-full rounded-lg border border-graphite-100 bg-canvas py-2.5 pe-3 ps-9 text-xs text-graphite-900 placeholder:text-graphite-500 sm:text-sm"
              />
            </div>

            <button
              type="button"
              disabled={loading}
              onClick={() => triggerRefresh(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-graphite-100 bg-canvas px-3 py-2.5 text-xs font-medium text-graphite-700 transition hover:border-accent-600 hover:text-accent-600 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              {loading
                ? scannedBlocks > 0
                  ? `${t.discover.scanning} (${scannedBlocks.toLocaleString()})`
                  : t.discover.scanning
                : t.discover.refresh}
            </button>
          </div>

          {/* Prominent Segmented Source Tab Bar */}
          <div className="grid w-full grid-cols-1 gap-1.5 rounded-xl border border-graphite-100 bg-canvas p-1.5 sm:inline-flex sm:w-auto">
            {(
              [
                ['all', t.discover.sourceAll, sourceBuckets.all.length],
                ['liberty', t.discover.sourceLiberty, sourceBuckets.liberty.length],
                ['mine', t.discover.sourceMine, sourceBuckets.mine.length],
              ] as const
            ).map(([key, label, count]) => {
              const active = sourceFilter === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setSourceFilter(key)}
                  className={`inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition ${
                    active
                      ? 'bg-surface text-accent-600 shadow-sm ring-1 ring-accent-100'
                      : 'text-graphite-500 hover:bg-surface/60 hover:text-graphite-900'
                  }`}
                >
                  <span>{label}</span>
                  <span
                    className={`rounded-full px-2 py-0.5 font-mono text-[11px] ${
                      active
                        ? 'bg-accent-50 text-accent-600'
                        : 'bg-graphite-100 text-graphite-500'
                    }`}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Filter Tabs + Sort + Grid/List + 3x/4x Density */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  ['all', `${t.discover.filterAll} (${stats.total})`],
                  ['active', `${t.discover.statActive} (${stats.activeCount})`],
                  ['near', `${t.discover.filterNear} (${stats.nearCount})`],
                  ['migrated', `${t.discover.statMigrated} (${stats.migratedCount})`],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setFilter(key)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                    filter === key
                      ? key === 'migrated'
                        ? 'bg-emerald-600 text-white'
                        : 'bg-accent-600 text-white'
                      : 'border border-graphite-100 bg-canvas text-graphite-700 hover:border-accent-600 hover:text-accent-600'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as SortOption)}
                aria-label="Sort tokens"
                className="rounded-lg border border-graphite-100 bg-canvas px-2.5 py-1.5 text-xs font-medium text-graphite-700 focus:border-accent-600 focus:outline-none"
              >
                <option value="reserve">{t.discover.sortReserve}</option>
                <option value="newest">{t.discover.sortNewest}</option>
                <option value="closest">{t.discover.sortClosest}</option>
              </select>

              <div className="inline-flex rounded-lg border border-graphite-100 bg-canvas p-0.5">
                <button
                  type="button"
                  onClick={() => setViewMode('grid')}
                  title="Grid view"
                  aria-label="Grid view"
                  className={`rounded-md p-1.5 transition ${
                    viewMode === 'grid'
                      ? 'bg-surface text-accent-600 shadow-sm'
                      : 'text-graphite-500 hover:text-graphite-900'
                  }`}
                >
                  <LayoutGrid className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('list')}
                  title="List view"
                  aria-label="List view"
                  className={`rounded-md p-1.5 transition ${
                    viewMode === 'list'
                      ? 'bg-surface text-accent-600 shadow-sm'
                      : 'text-graphite-500 hover:text-graphite-900'
                  }`}
                >
                  <List className="h-3.5 w-3.5" />
                </button>
              </div>

              {viewMode === 'grid' && (
                <div className="hidden rounded-lg border border-graphite-100 bg-canvas p-0.5 text-[11px] font-medium 2xl:inline-flex">
                  {([3, 4] as const).map((cols) => (
                    <button
                      key={cols}
                      type="button"
                      onClick={() => setDensity(cols)}
                      className={`rounded-md px-2 py-1 transition ${
                        density === cols
                          ? 'bg-surface text-accent-600 shadow-sm'
                          : 'text-graphite-500 hover:text-graphite-900'
                      }`}
                    >
                      {cols}×
                    </button>
                  ))}
                </div>
              )}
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

          {filtered.length === 0 && directLookupLoading && (
            <div className="flex items-center justify-center gap-2 rounded-lg border border-graphite-100 bg-canvas p-8 text-xs text-graphite-500">
              <RefreshCw className="h-4 w-4 animate-spin text-accent-600" />
              <span>Looking up contract on GIWA Sepolia…</span>
            </div>
          )}

          {filtered.length === 0 && !directLookupLoading && directLookupNotFound && (
            <div className="rounded-lg border border-dashed border-graphite-100 bg-canvas p-8 text-center text-xs text-graphite-500">
              <p>Contract not found on Ammora LaunchFactory.</p>
            </div>
          )}

          {!error && filtered.length === 0 && !directLookupLoading && !directLookupNotFound && (!loading || sourceFilter === 'mine') && (
            <div className="rounded-lg border border-graphite-100 bg-canvas p-8 text-center text-xs text-graphite-500">
              {sourceFilter === 'mine' && creatorQueryLoading ? (
                <div className="inline-flex items-center gap-2">
                  <RefreshCw className="h-3.5 w-3.5 animate-spin text-accent-600" />
                  <span>{t.discover.scanning}</span>
                </div>
              ) : (
                <>
                  <p>
                    {sourceFilter === 'liberty'
                      ? t.discover.emptyLiberty
                      : sourceFilter === 'mine'
                        ? address
                          ? t.discover.emptyMine
                          : t.discover.connectWalletHint
                        : t.discover.emptyState}
                  </p>
                  <Link href="/create" className="mt-2 inline-block font-medium text-accent-600 hover:underline">
                    {t.discover.launchLink}
                  </Link>
                </>
              )}
            </div>
          )}

          {/* Pulsing Skeleton Cards on Initial Empty Load */}
          {launches.length === 0 && loading && !error && !directLookupLoading && !directLookupNotFound && (
            <div className={`grid ${gridColsCls}`} aria-busy="true" aria-label="Loading launches">
              {[0, 1, 2, 3, 4, 5].map((idx) => (
                <div
                  key={idx}
                  className="animate-pulse space-y-3 rounded-xl border border-graphite-100 bg-canvas p-4"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <div className="h-10 w-10 shrink-0 rounded-xl bg-graphite-100" />
                      <div className="space-y-1.5">
                        <div className="h-4 w-20 rounded bg-graphite-100" />
                        <div className="h-3 w-24 rounded bg-graphite-100/70" />
                      </div>
                    </div>
                    <div className="h-5 w-12 rounded-full bg-graphite-100" />
                  </div>
                  <div className="flex items-end justify-between gap-3 pt-1">
                    <div className="space-y-1.5">
                      <div className="h-2.5 w-12 rounded bg-graphite-100/70" />
                      <div className="h-4 w-24 rounded bg-graphite-100" />
                    </div>
                    <div className="h-7 w-24 rounded bg-graphite-100/60" />
                  </div>
                  <div className="space-y-1.5">
                    <div className="flex justify-between">
                      <div className="h-2.5 w-16 rounded bg-graphite-100/60" />
                      <div className="h-2.5 w-8 rounded bg-graphite-100/60" />
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-graphite-100" />
                  </div>
                  <div className="flex items-center gap-2 pt-1">
                    <div className="h-7 flex-1 rounded-lg bg-graphite-100" />
                    <div className="h-7 w-12 rounded-lg bg-graphite-100/70" />
                    <div className="h-7 w-7 rounded-lg bg-graphite-100/70" />
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Full-Bleed Visual Grid View */}
          {filtered.length > 0 && viewMode === 'grid' && (
            <div className={`grid ${gridColsCls}`}>
              {visibleLaunches.map((item) => {
                const reserve = BigInt(item.quoteReserve || '0');
                const pct = progressFor(item);
                const isGraduated = item.status === 3;
                const badge = statusBadge(item.status);
                const shareHref = buildShareOnXUrl({
                  text: `Trading $${item.symbol} (${item.name}) on ${BRAND_CONFIG.name} (GIWA Sepolia)! Reserve: ${formatWethReserve(reserve)} WETH (${pct.toFixed(1)}%).`,
                  url:
                    typeof window !== 'undefined'
                      ? `${window.location.origin}/token/${item.curveAddress}`
                      : undefined,
                });

                return (
                  <article
                    key={item.curveAddress}
                    className={`token-card group relative flex flex-col justify-between overflow-hidden rounded-xl border p-4 text-xs transition duration-200 hover:-translate-y-0.5 ${
                      isGraduated
                        ? 'token-card-migrated'
                        : item.status === 2
                          ? 'token-card-ready'
                          : 'token-card-active'
                    }`}
                  >
                    {/* Subtle dark-mode vignette overlay (hidden in light mode) */}
                    <div
                      className="token-card-vignette pointer-events-none absolute inset-0"
                      aria-hidden="true"
                    />

                    <div className="relative z-10 space-y-3">
                      <Link href={`/token/${item.curveAddress}`} className="block space-y-3">
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-2.5">
                            <TokenAvatar
                              symbol={item.symbol}
                              name={item.name}
                              seed={item.curveAddress}
                              status={item.status}
                              imageUrl={item.imageUrl}
                              size="md"
                            />
                            <div className="min-w-0">
                              <div className="token-card-title truncate text-sm font-bold transition-colors">
                                <span dir="ltr">${item.symbol}</span>
                              </div>
                              <div className="token-card-sub truncate text-[11px]">
                                {item.name && item.name !== item.symbol
                                  ? item.name
                                  : item.blockNumber > 0
                                    ? `Block #${item.blockNumber}`
                                    : shortAddress(item.curveAddress)}
                              </div>
                            </div>
                          </div>

                          <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${badge.cls}`}>
                            {badge.label}
                          </span>
                        </div>

                        {/* Sparkline + Key Stats */}
                        <div className="flex items-end justify-between gap-3 pt-1">
                          <div>
                            <div className="token-card-muted text-[10px]">{t.discover.reserveLabel}</div>
                            <div dir="ltr" className="token-card-value font-mono text-sm font-bold">
                              {formatWethReserve(reserve)} WETH
                            </div>
                          </div>
                          <MiniSparkline
                            progressPct={pct}
                            seed={item.curveAddress}
                            isGraduated={isGraduated}
                          />
                        </div>

                        <div className="space-y-1">
                          <div className="token-card-sub flex justify-between font-mono text-[10px]">
                            <span>{item.blockNumber > 0 ? `#${item.blockNumber}` : shortAddress(item.curveAddress)}</span>
                            <span dir="ltr" className="token-card-value font-semibold">
                              {pct.toFixed(1)}%
                            </span>
                          </div>
                          <div className="token-card-track h-1.5 overflow-hidden rounded-full">
                            <div
                              className={`h-full rounded-full transition-all ${
                                isGraduated ? 'bg-emerald-500' : 'bg-violet-500'
                              }`}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </div>
                      </Link>

                      <div className="flex items-center gap-2 pt-1">
                        <Link
                          href={`/token/${item.curveAddress}`}
                          className="flex-1 rounded-lg bg-accent-600 px-3 py-1.5 text-center text-[11px] font-medium text-white transition hover:bg-accent-500"
                        >
                          {t.discover.trade}
                        </Link>
                        <Link
                          href={`/swap?curve=${item.curveAddress}`}
                          className="token-card-btn-secondary rounded-lg px-2.5 py-1.5 text-[11px] font-medium transition"
                        >
                          {t.discover.swapBtn}
                        </Link>
                        <a
                          href={shareHref}
                          target="_blank"
                          rel="noreferrer"
                          title={t.discover.shareOnX}
                          className="token-card-btn-secondary inline-flex items-center justify-center rounded-lg p-1.5 transition"
                        >
                          <Share2 className="h-3.5 w-3.5" />
                        </a>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}

          {/* Compact List View */}
          {filtered.length > 0 && viewMode === 'list' && (
            <div className="overflow-x-auto rounded-xl border border-graphite-100">
              <table className="w-full text-left text-xs">
                <thead className="bg-canvas text-[11px] text-graphite-500">
                  <tr>
                    <th className="px-3.5 py-2.5 font-medium">Token</th>
                    <th className="px-3.5 py-2.5 font-medium">Status</th>
                    <th className="px-3.5 py-2.5 font-medium">Reserve</th>
                    <th className="px-3.5 py-2.5 font-medium">Progress</th>
                    <th className="hidden px-3.5 py-2.5 font-medium sm:table-cell">Curve</th>
                    <th className="px-3.5 py-2.5 text-right font-medium">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-graphite-100 bg-surface">
                  {visibleLaunches.map((item) => {
                    const reserve = BigInt(item.quoteReserve || '0');
                    const pct = progressFor(item);
                    const isGraduated = item.status === 3;
                    return (
                      <tr key={item.curveAddress} className="transition hover:bg-canvas/70">
                        <td className="px-3.5 py-2.5">
                          <Link
                            href={`/token/${item.curveAddress}`}
                            className="flex items-center gap-2.5 font-semibold text-graphite-900 hover:text-accent-600"
                          >
                            <TokenAvatar
                              symbol={item.symbol}
                              name={item.name}
                              seed={item.curveAddress}
                              status={item.status}
                              imageUrl={item.imageUrl}
                              size="sm"
                            />
                            <div className="min-w-0">
                              <div dir="ltr" className="truncate">${item.symbol}</div>
                              <div className="truncate text-[10px] font-normal text-graphite-500">{item.name}</div>
                            </div>
                          </Link>
                        </td>
                        <td className="px-3.5 py-2.5">
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                              isGraduated
                                ? 'status-pill-migrated'
                                : item.status === 2
                                  ? 'status-pill-ready'
                                  : 'status-pill-active'
                            }`}
                          >
                            {isGraduated ? t.status.migrated : item.status === 2 ? t.status.ready : t.status.active}
                          </span>
                        </td>
                        <td dir="ltr" className="px-3.5 py-2.5 font-mono font-semibold text-graphite-900">
                          {formatWethReserve(reserve)} WETH
                        </td>
                        <td dir="ltr" className="px-3.5 py-2.5">
                          <div className="flex items-center gap-2">
                            <div className="h-1.5 w-16 overflow-hidden rounded-full bg-graphite-100">
                              <div
                                className={`h-full rounded-full ${isGraduated ? 'bg-emerald-500' : 'bg-accent-600'}`}
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                            <span className="font-mono text-[11px] text-graphite-700">{pct.toFixed(1)}%</span>
                          </div>
                        </td>
                        <td className="hidden px-3.5 py-2.5 sm:table-cell">
                          <MiniSparkline
                            progressPct={pct}
                            seed={item.curveAddress}
                            isGraduated={isGraduated}
                            width={72}
                            height={22}
                          />
                        </td>
                        <td className="px-3.5 py-2.5 text-right">
                          <Link
                            href={`/token/${item.curveAddress}`}
                            className="inline-flex rounded-lg bg-accent-600 px-3 py-1 text-[11px] font-medium text-white hover:bg-accent-500"
                          >
                            {t.discover.trade}
                          </Link>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {/* Centered Theme-Aware "See more" Pagination */}
          {filtered.length > visibleCount && (
            <div className="flex justify-center pt-2">
              <button
                type="button"
                onClick={() => setVisibleCount((n) => n + PAGE_SIZE)}
                className="inline-flex items-center gap-2 rounded-lg border border-graphite-100 bg-canvas px-6 py-2.5 text-xs sm:text-sm font-medium text-graphite-900 transition hover:border-accent-600 hover:bg-accent-50 hover:text-accent-600"
              >
                <span>{t.discover.seeMore}</span>
                <span dir="ltr" className="font-mono text-[11px] text-graphite-500">
                  ({visibleLaunches.length} / {filtered.length})
                </span>
              </button>
            </div>
          )}
        </section>

        {/* Right Side Column: Pulse, Leaderboard, Official X Community */}
        <div className="space-y-4">
          <section className="space-y-3 rounded-xl border border-graphite-100 bg-surface p-4 text-xs sm:text-sm lg:p-5">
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
                  const isGraduated = item.status === 3;
                  return (
                    <li
                      key={item.curveAddress}
                      className="flex items-center justify-between gap-2 rounded-lg border border-graphite-100 bg-canvas px-2.5 py-2"
                    >
                      <div className="min-w-0">
                        <Link
                          href={`/token/${item.curveAddress}`}
                          dir="ltr"
                          className="block truncate font-semibold text-graphite-900 hover:text-accent-600"
                        >
                          ${item.symbol}
                        </Link>
                        <span dir="ltr" className="font-mono text-[10px] text-graphite-500">
                          {item.blockNumber > 0 ? `#${item.blockNumber}` : shortAddress(item.curveAddress)}
                        </span>
                      </div>
                      <span
                        className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${
                          isGraduated
                            ? 'status-pill-migrated'
                            : item.status === 2
                              ? 'status-pill-ready'
                              : 'status-pill-active'
                        }`}
                      >
                        {isGraduated ? t.status.migrated : item.status === 2 ? t.status.ready : t.status.active}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section className="space-y-3 rounded-xl border border-graphite-100 bg-surface p-4 text-xs sm:text-sm lg:p-5">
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
                        href={`/token/${item.curveAddress}`}
                        dir="ltr"
                        className="truncate font-semibold text-graphite-900 hover:text-accent-600"
                      >
                        ${item.symbol}
                      </Link>
                    </div>
                    <span dir="ltr" className="shrink-0 font-mono text-[10px] text-graphite-700">
                      {formatWethReserve(BigInt(item.quoteReserve || '0'))} WETH
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </section>

          <section className="space-y-3 rounded-xl border border-accent-100 bg-accent-50/60 p-4 text-xs sm:text-sm lg:p-5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-semibold text-graphite-900">{t.discover.xCommunityTitle}</h3>
              <span dir="ltr" className="font-mono text-xs text-accent-600">
                {BRAND_CONFIG.twitterHandle || 'X'}
              </span>
            </div>
            <p className="text-xs text-graphite-500">{t.discover.xCommunityDesc}</p>
            <a
              href={BRAND_CONFIG.twitterUrl || 'https://x.com/1417_Paradigma'}
              target="_blank"
              rel="noopener noreferrer"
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
