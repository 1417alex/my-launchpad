'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  discoverGiwaLaunches,
  subscribeDiscoveryState,
  type DiscoveredLaunch,
} from '@/lib/discover-giwa-launches';
import { formatUnits } from '@/lib/ammora-onchain-encoder';
import { useI18n } from '@/i18n/I18nProvider';

const MAX_TICKER_CURVES = 14;

export function LiveTickerStrip() {
  const { t } = useI18n();
  const [launches, setLaunches] = useState<DiscoveredLaunch[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const unsubscribe = subscribeDiscoveryState((snapshot) => {
      setLaunches(snapshot.launches);
      setLoading(snapshot.loading);
      setError(snapshot.error);
    });
    // Triggers the single shared in-flight scan only if cache is stale/empty
    discoverGiwaLaunches({ force: false }).catch(() => {
      // error is published via subscribeDiscoveryState
    });
    return unsubscribe;
  }, []);

  // Deduplicate and cap to at most 14 top curves (highest quoteReserve first, then newest block)
  const topCurves = useMemo(() => {
    const seen = new Set<string>();
    const deduped: DiscoveredLaunch[] = [];
    for (const item of launches) {
      const key = item.curveAddress.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      deduped.push(item);
    }
    return deduped
      .sort((a, b) => {
        const ra = BigInt(a.quoteReserve || '0');
        const rb = BigInt(b.quoteReserve || '0');
        if (rb > ra) return 1;
        if (rb < ra) return -1;
        return b.blockNumber - a.blockNumber;
      })
      .slice(0, MAX_TICKER_CURVES);
  }, [launches]);

  if (topCurves.length === 0) {
    return (
      <div className="border-b border-graphite-100 bg-surface px-4 py-2 text-xs text-graphite-500 sm:px-6 xl:px-10">
        <div className="mx-auto flex max-w-[1720px] items-center gap-2.5">
          <span className="inline-flex items-center gap-1.5 rounded bg-accent-50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-accent-600">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent-600" />
            {t.discover.tickerLive}
          </span>
          <span className={error ? 'text-amber-500' : undefined}>
            {error ? error : loading ? t.discover.scanning : t.discover.tickerEmpty}
          </span>
        </div>
      </div>
    );
  }

  // Duplicate exactly once for seamless infinite loop without frantic width
  const trackItems = topCurves.length >= 3 ? [...topCurves, ...topCurves] : [...topCurves, ...topCurves, ...topCurves, ...topCurves];

  return (
    <div className="overflow-hidden border-b border-graphite-100 bg-surface py-2 text-xs">
      <div className="mx-auto flex max-w-[1720px] items-center px-4 sm:px-6 xl:px-10">
        {/* Opaque z-10 LIVE badge wrapper so ticker items never slide underneath it */}
        <div className="relative z-10 shrink-0 border-e border-graphite-100 bg-surface pe-3">
          <span className="inline-flex items-center gap-1.5 rounded bg-accent-50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-accent-600">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent-600" />
            {t.discover.tickerLive}
          </span>
        </div>

        <div className="min-w-0 flex-1 overflow-hidden ps-3">
          <div className="ticker-track gap-5" style={{ animationDuration: '55s' }}>
            {trackItems.map((item, idx) => {
              const reserve = BigInt(item.quoteReserve || '0');
              const threshold = BigInt(item.migrationQuoteThreshold || '0');
              const pct =
                threshold > 0n
                  ? Math.max(0, Math.min(100, Number((reserve * 10000n) / threshold) / 100))
                  : 0;
              const statusLabel =
                item.status === 2
                  ? t.status.ready
                  : item.status === 3
                    ? t.status.migrated
                    : t.status.active;
              return (
                <Link
                  key={`${item.curveAddress}-${idx}`}
                  href={`/swap?curve=${item.curveAddress}`}
                  className="inline-flex shrink-0 items-center gap-2 rounded-md border border-graphite-100 bg-canvas px-2.5 py-0.5 transition hover:border-accent-600"
                >
                  <span dir="ltr" className="font-semibold text-graphite-900">
                    {item.symbol}
                  </span>
                  <span
                    className={`rounded px-1.5 py-0 text-[10px] font-medium ${
                      item.status === 2
                        ? 'bg-emerald-50 text-emerald-700'
                        : item.status === 3
                          ? 'bg-accent-50 text-accent-600'
                          : 'bg-amber-50 text-amber-800'
                    }`}
                  >
                    {statusLabel}
                  </span>
                  <span dir="ltr" className="font-mono text-[11px] text-graphite-500">
                    {formatUnits(reserve, 18, 4)} WETH ({pct.toFixed(0)}%)
                  </span>
                </Link>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
