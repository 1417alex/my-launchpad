'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { RefreshCw } from 'lucide-react';
import { curveStatusLabel, formatUnits } from '@/lib/ammora-onchain-encoder';
import { discoverGiwaLaunches, type DiscoveredLaunch } from '@/lib/discover-giwa-launches';
import { shortAddress } from '@/lib/wallet';

export function LiveLaunchesStrip() {
  const [launches, setLaunches] = useState<DiscoveredLaunch[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (force = false) => {
    setLoading(true);
    setError(null);
    try {
      const list = await discoverGiwaLaunches({ force });
      setLaunches(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not scan GIWA Sepolia factory logs.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(false);
  }, [load]);

  return (
    <section className="space-y-3 rounded-xl border border-accent-100 bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-graphite-900">Live GIWA Sepolia Launches</h2>
          <p className="text-[11px] text-graphite-500">
            Auto-discovered from verified <code>ALCSegmentedFactoryV4</code> logs — no contract pasting needed.
          </p>
        </div>
        <button
          type="button"
          disabled={loading}
          onClick={() => void load(true)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-graphite-100 bg-canvas px-2.5 py-1.5 text-[11px] font-medium text-graphite-700 hover:border-accent-600 hover:text-accent-600 disabled:opacity-50"
        >
          <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
          {loading ? 'Scanning…' : 'Refresh'}
        </button>
      </div>

      {error && (
        <p className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-[11px] text-amber-900">{error}</p>
      )}

      {!loading && !error && launches.length === 0 && (
        <p className="rounded-lg bg-canvas p-3 text-xs text-graphite-500">
          No live bonding curve launches found in the recent GIWA Sepolia scan window yet. Launch a token on{' '}
          <Link href="/create" className="font-medium text-accent-600 hover:underline">
            /create
          </Link>{' '}
          or click Refresh to rescan.
        </p>
      )}

      {launches.length > 0 && (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {launches.map((item) => {
            const reserve = BigInt(item.quoteReserve || '0');
            const threshold = BigInt(item.migrationQuoteThreshold || '0');
            const pct =
              threshold > 0n
                ? Math.max(0, Math.min(100, Number((reserve * 10000n) / threshold) / 100))
                : 0;
            const statusText = curveStatusLabel(item.status);
            return (
              <div
                key={item.curveAddress}
                className="flex flex-col justify-between space-y-3 rounded-lg border border-graphite-100 bg-canvas p-3.5 text-xs"
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate font-semibold text-graphite-900">
                        {item.symbol}
                        {item.name && item.name !== item.symbol ? (
                          <span className="ml-1 font-normal text-graphite-500">· {item.name}</span>
                        ) : null}
                      </div>
                      <div className="font-mono text-[10px] text-graphite-500">
                        Curve: {shortAddress(item.curveAddress)}
                      </div>
                    </div>
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${
                        item.status === 2
                          ? 'bg-emerald-50 text-emerald-700'
                          : item.status === 3
                            ? 'bg-accent-50 text-accent-600'
                            : 'bg-amber-50 text-amber-800'
                      }`}
                    >
                      {statusText}
                    </span>
                  </div>

                  <div className="space-y-1">
                    <div className="flex justify-between font-mono text-[10px] text-graphite-600">
                      <span>Reserve / Threshold</span>
                      <span>
                        {formatUnits(reserve, 18, 10)} / {formatUnits(threshold, 18, 10)} WETH
                      </span>
                    </div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-graphite-100">
                      <div className="h-full bg-accent-600 transition-all" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                </div>

                <div className="flex gap-2">
                  <Link
                    href={`/swap?curve=${item.curveAddress}`}
                    className="flex-1 rounded-md bg-accent-600 px-2.5 py-1.5 text-center text-[11px] font-medium text-white hover:bg-accent-500"
                  >
                    Swap
                  </Link>
                  <Link
                    href={`/liquidity?curve=${item.curveAddress}`}
                    className="flex-1 rounded-md border border-graphite-100 bg-surface px-2.5 py-1.5 text-center text-[11px] font-medium text-graphite-800 hover:border-accent-600 hover:text-accent-600"
                  >
                    Liquidity
                  </Link>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
