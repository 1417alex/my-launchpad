'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { ArrowRight, ExternalLink, Share2, TrendingUp } from 'lucide-react';
import { BRAND_CONFIG } from '@/config/brand';
import { CurveSwapPanel } from '@/components/CurveSwapPanel';
import { MiniSparkline, TokenAvatar } from '@/components/TokenVisuals';
import { curveStatusLabel, formatWethReserve } from '@/lib/ammora-onchain-encoder';
import {
  discoverGiwaLaunches,
  subscribeDiscoveryState,
  type DiscoveredLaunch,
} from '@/lib/discover-giwa-launches';
import { buildShareOnXUrl } from '@/lib/social';
import { shortAddress } from '@/lib/wallet';
import { useI18n } from '@/i18n/I18nProvider';

function progressFor(item: DiscoveredLaunch): number {
  const reserve = BigInt(item.quoteReserve || '0');
  const threshold = BigInt(item.migrationQuoteThreshold || '0');
  if (threshold <= 0n) return 0;
  return Math.max(0, Math.min(100, Number((reserve * 10000n) / threshold) / 100));
}

function SwapContent() {
  const { t } = useI18n();
  const searchParams = useSearchParams();
  const initialCurveAddress = searchParams.get('curve') ?? undefined;

  const [selectedCurve, setSelectedCurve] = useState<string>(initialCurveAddress?.trim() || '');
  const [panelKey, setPanelKey] = useState<number>(0);
  const [launches, setLaunches] = useState<DiscoveredLaunch[]>([]);
  const [loading, setLoading] = useState<boolean>(false);

  useEffect(() => {
    const unsubscribe = subscribeDiscoveryState((snap) => {
      setLaunches(snap.launches);
      setLoading(snap.loading);
    });
    discoverGiwaLaunches({ force: false }).catch(() => {
      // errors handled in discovery store
    });
    return unsubscribe;
  }, []);

  const handleSelectCurve = useCallback((addr: string) => {
    setSelectedCurve(addr);
  }, []);

  const handleQuickSwitch = useCallback((addr: string) => {
    setSelectedCurve(addr);
    setPanelKey((k) => k + 1);
  }, []);

  const activeLaunch = useMemo(() => {
    if (!selectedCurve) {
      const activeFirst = [...launches]
        .filter((l) => l.status === 1)
        .sort((a, b) => {
          const ra = BigInt(a.quoteReserve || '0');
          const rb = BigInt(b.quoteReserve || '0');
          if (rb > ra) return 1;
          if (rb < ra) return -1;
          return b.blockNumber - a.blockNumber;
        });
      return activeFirst[0] ?? launches[0] ?? null;
    }
    const lower = selectedCurve.toLowerCase();
    return (
      launches.find(
        (l) => l.curveAddress.toLowerCase() === lower || l.tokenAddress.toLowerCase() === lower,
      ) ?? null
    );
  }, [launches, selectedCurve]);

  const topActiveCurves = useMemo(() => {
    return [...launches]
      .sort((a, b) => {
        // Prioritize active curves with highest WETH reserve first
        const aAct = a.status === 1 || a.status === 2 ? 1 : 0;
        const bAct = b.status === 1 || b.status === 2 ? 1 : 0;
        if (bAct !== aAct) return bAct - aAct;
        const ra = BigInt(a.quoteReserve || '0');
        const rb = BigInt(b.quoteReserve || '0');
        if (rb > ra) return 1;
        if (rb < ra) return -1;
        return b.blockNumber - a.blockNumber;
      })
      .slice(0, 7);
  }, [launches]);

  const activeReserve = activeLaunch ? BigInt(activeLaunch.quoteReserve || '0') : 0n;
  const activeThreshold = activeLaunch ? BigInt(activeLaunch.migrationQuoteThreshold || '0') : 0n;
  const activePct = activeLaunch ? progressFor(activeLaunch) : 0;
  const activeGraduated = activeLaunch?.status === 3;

  return (
    <div className="grid w-full grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.25fr)_minmax(340px,0.85fr)]">
      {/* Left Column: Roomier Main Swap Card */}
      <div className="min-w-0">
        <CurveSwapPanel
          key={panelKey}
          initialCurveAddress={selectedCurve || initialCurveAddress}
          size="comfortable"
          onSelectedCurveChange={handleSelectCurve}
        />
      </div>

      {/* Right Column: Live Selected Token Context + Quick-Switch Top Active Curves */}
      <aside className="min-w-0 space-y-4">
        {/* Selected Token Snapshot Card */}
        {activeLaunch && (
          <section
            className={`token-card relative overflow-hidden rounded-xl border p-5 ${
              activeGraduated
                ? 'token-card-migrated'
                : activeLaunch.status === 2
                  ? 'token-card-ready'
                  : 'token-card-active'
            }`}
          >
            <div className="space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3">
                  <TokenAvatar
                    symbol={activeLaunch.symbol}
                    name={activeLaunch.name}
                    seed={activeLaunch.curveAddress}
                    status={activeLaunch.status}
                    imageUrl={activeLaunch.imageUrl}
                    size="md"
                  />
                  <div className="min-w-0">
                    <div dir="ltr" className="token-card-title truncate text-base font-bold">
                      ${activeLaunch.symbol}
                    </div>
                    <div className="token-card-sub truncate text-xs">
                      {activeLaunch.name || shortAddress(activeLaunch.curveAddress)}
                    </div>
                  </div>
                </div>
                <span
                  className={`shrink-0 rounded-full px-2.5 py-0.5 text-[10px] font-medium ${
                    activeGraduated
                      ? 'status-pill-migrated'
                      : activeLaunch.status === 2
                        ? 'status-pill-ready'
                        : 'status-pill-active'
                  }`}
                >
                  {activeLaunch.status === 3 ? t.status.migrated : activeLaunch.status === 2 ? t.status.ready : t.status.active}
                </span>
              </div>

              <div className="flex items-end justify-between gap-3">
                <div>
                  <div className="token-card-muted text-[11px]">{t.swap.reserveThreshold}</div>
                  <div dir="ltr" className="token-card-value font-mono text-sm font-bold">
                    {formatWethReserve(activeReserve)} / {formatWethReserve(activeThreshold)} WETH
                  </div>
                </div>
                <MiniSparkline
                  progressPct={activePct}
                  seed={activeLaunch.curveAddress}
                  isGraduated={activeGraduated}
                  width={108}
                  height={30}
                />
              </div>

              <div className="space-y-1.5">
                <div className="token-card-sub flex justify-between font-mono text-[11px]">
                  <span>{t.swap.graduationProgress}</span>
                  <span dir="ltr" className="token-card-value font-semibold">
                    {activePct.toFixed(1)}%
                  </span>
                </div>
                <div className="token-card-track h-2 overflow-hidden rounded-full">
                  <div
                    className={`h-full rounded-full transition-all ${
                      activeGraduated ? 'bg-emerald-500' : 'bg-violet-500'
                    }`}
                    style={{ width: `${activePct}%` }}
                  />
                </div>
              </div>

              <div className="flex flex-wrap gap-2 pt-1">
                <Link
                  href={`/token/${activeLaunch.curveAddress}`}
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-accent-600 px-3 py-2 text-xs font-medium text-white transition hover:bg-accent-500"
                >
                  {t.swap.openFullTerminal}
                  <ExternalLink className="h-3.5 w-3.5" />
                </Link>
                <Link
                  href={`/liquidity?curve=${activeLaunch.curveAddress}`}
                  className="token-card-btn-secondary inline-flex items-center justify-center rounded-lg px-3 py-2 text-xs font-medium transition"
                >
                  {t.token.liquidityBtn}
                </Link>
              </div>
            </div>
          </section>
        )}

        {/* Quick Select / Top Active Curves */}
        <section className="space-y-3 rounded-xl border border-graphite-100 bg-surface p-4 lg:p-5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <TrendingUp className="h-4 w-4 text-accent-600" />
              <h2 className="text-sm font-semibold text-graphite-900">{t.swap.topActiveCurves}</h2>
            </div>
            <span className="text-[11px] text-graphite-500">
              {loading && launches.length === 0 ? 'Scanning…' : `${launches.length} live`}
            </span>
          </div>

          {topActiveCurves.length === 0 ? (
            <div className="space-y-2 animate-pulse">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="h-12 rounded-lg border border-graphite-100 bg-canvas" />
              ))}
            </div>
          ) : (
            <ul className="space-y-2">
              {topActiveCurves.map((item) => {
                const isSelected =
                  activeLaunch?.curveAddress.toLowerCase() === item.curveAddress.toLowerCase();
                const res = BigInt(item.quoteReserve || '0');
                const pct = progressFor(item);
                return (
                  <li key={item.curveAddress}>
                    <button
                      type="button"
                      onClick={() => handleQuickSwitch(item.curveAddress)}
                      className={`flex w-full items-center justify-between gap-2.5 rounded-lg border px-3 py-2.5 text-left transition ${
                        isSelected
                          ? 'border-accent-600 bg-accent-50/40'
                          : 'border-graphite-100 bg-canvas hover:border-accent-600/60'
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <TokenAvatar
                          symbol={item.symbol}
                          name={item.name}
                          seed={item.curveAddress}
                          status={item.status}
                          imageUrl={item.imageUrl}
                          size="sm"
                        />
                        <div className="min-w-0">
                          <div dir="ltr" className="truncate text-xs font-semibold text-graphite-900">
                            ${item.symbol}
                          </div>
                          <div className="truncate text-[10px] text-graphite-500">
                            {pct.toFixed(0)}% · {curveStatusLabel(item.status)}
                          </div>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5 font-mono text-[11px] font-semibold text-graphite-800">
                        <span dir="ltr">{formatWethReserve(res)} WETH</span>
                        <ArrowRight className="h-3 w-3 text-graphite-400" />
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </aside>
    </div>
  );
}

export default function SwapPage() {
  const { t } = useI18n();
  const shareHref = buildShareOnXUrl({
    text: `Swap live bonding curve tokens on ${BRAND_CONFIG.name} (GIWA Sepolia)!`,
    url: typeof window !== 'undefined' ? `${window.location.origin}/swap` : undefined,
  });

  return (
    <div className="w-full max-w-[1440px] space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-graphite-900">{t.swap.title}</h1>
          <p className="mt-1 text-sm text-graphite-500">{t.swap.subtitle}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <a
            href={shareHref}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 rounded-lg border border-graphite-100 bg-surface px-3 py-2 text-xs font-medium text-graphite-700 transition hover:border-accent-600 hover:text-accent-600"
          >
            <Share2 className="h-3.5 w-3.5" />
            {t.swap.shareOnX}
          </a>
          <Link
            href="/liquidity"
            className="rounded-lg border border-graphite-100 bg-surface px-3 py-2 text-xs font-medium text-graphite-700 transition hover:border-accent-600 hover:text-accent-600"
          >
            {t.swap.liquidityLink}
          </Link>
        </div>
      </div>

      <Suspense
        fallback={
          <div className="grid w-full grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.25fr)_minmax(340px,0.85fr)]">
            <div className="h-[520px] animate-pulse rounded-xl border border-graphite-100 bg-surface" />
            <div className="h-[520px] animate-pulse rounded-xl border border-graphite-100 bg-surface" />
          </div>
        }
      >
        <SwapContent />
      </Suspense>
    </div>
  );
}
