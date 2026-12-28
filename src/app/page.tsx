'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { Bookmark, Grid, List, Search } from 'lucide-react';
import { DEMO_TOKENS } from '@/lib/demo-data';
import { useLaunchpad } from '@/components/RoleProvider';
import type { LifecycleStage } from '@/types/launchpad';

const STAGE_LABELS: Record<LifecycleStage, string> = {
  curve: 'On Curve (ALC)',
  final_fill: 'Final Fill',
  ready_to_graduate: 'Ready to Graduate',
  graduated: 'Graduated (ARL)',
};

export default function DiscoverPage() {
  const { savedSlugs, toggleSaveToken, proposal } = useLaunchpad();
  const [query, setQuery] = useState('');
  const [stageFilter, setStageFilter] = useState<'all' | LifecycleStage>('all');
  const [viewMode, setViewMode] = useState<'grid' | 'table'>('grid');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return DEMO_TOKENS.filter((t) => {
      const matchesStage = stageFilter === 'all' || t.stage === stageFilter;
      const matchesQuery =
        !q ||
        t.name.toLowerCase().includes(q) ||
        t.symbol.toLowerCase().includes(q) ||
        t.creatorName.toLowerCase().includes(q);
      return matchesStage && matchesQuery;
    });
  }, [query, stageFilter]);

  const totalVolume = DEMO_TOKENS.reduce((acc, t) => acc + t.volume24hWeth, 0);
  const totalReserves = DEMO_TOKENS.reduce((acc, t) => acc + t.reserveWeth, 0);

  return (
    <div className="space-y-6">
      <section className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-graphite-900">Discover Launches</h1>
          <p className="mt-1 text-sm text-graphite-500">
            Track sample foundation launches from bonding curve (ALC) through graduation into concentrated ARL pools.
          </p>
        </div>
        <Link
          href="/policy"
          className="rounded-lg border border-graphite-100 bg-surface px-3.5 py-2 text-xs font-medium text-graphite-700 hover:border-accent-600 hover:text-accent-600"
        >
          Review {proposal.netQuoteReserveWeth} WETH Policy Proposal
        </Link>
      </section>

      {/* Market summary */}
      <section className="grid grid-cols-2 gap-4 md:grid-cols-4">
        <div className="rounded-xl border border-graphite-100 bg-surface p-4">
          <div className="text-[11px] font-medium text-graphite-500">Sample Launches</div>
          <div className="mt-1 text-xl font-semibold text-graphite-900">{DEMO_TOKENS.length}</div>
          <div className="text-[11px] text-graphite-500">DEMO dataset</div>
        </div>
        <div className="rounded-xl border border-graphite-100 bg-surface p-4">
          <div className="text-[11px] font-medium text-graphite-500">24h Sample Volume</div>
          <div className="mt-1 text-xl font-semibold text-graphite-900">{totalVolume.toFixed(1)} WETH</div>
          <div className="text-[11px] text-graphite-500">Illustrative only</div>
        </div>
        <div className="rounded-xl border border-graphite-100 bg-surface p-4">
          <div className="text-[11px] font-medium text-graphite-500">Curve Reserves Held</div>
          <div className="mt-1 text-xl font-semibold text-graphite-900">{totalReserves.toFixed(2)} WETH</div>
          <div className="text-[11px] text-graphite-500">Across 4 launches</div>
        </div>
        <div className="rounded-xl border border-graphite-100 bg-surface p-4">
          <div className="text-[11px] font-medium text-graphite-500">Proposed Target</div>
          <div className="mt-1 text-xl font-semibold text-accent-600">{proposal.netQuoteReserveWeth} WETH</div>
          <div className="text-[11px] text-graphite-500">Owner review pending</div>
        </div>
      </section>

      {/* Featured strip */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-graphite-900">Featured Launches (DEMO)</h2>
          <span className="text-xs text-graphite-500">No live funds involved</span>
        </div>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          {DEMO_TOKENS.filter((t) => t.featured).map((token) => {
            const pct = Math.min(100, Math.round((token.reserveWeth / token.targetReserveWeth) * 100));
            return (
              <Link
                key={token.slug}
                href={`/tokens/${token.slug}`}
                className="group rounded-xl border border-graphite-100 bg-surface p-4 transition hover:border-accent-600/40"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <span
                      className="flex h-9 w-9 items-center justify-center rounded-lg text-xs font-semibold text-white"
                      style={{ backgroundColor: token.logoColor }}
                    >
                      {token.symbol.slice(0, 2)}
                    </span>
                    <div>
                      <div className="text-sm font-semibold text-graphite-900 group-hover:text-accent-600">
                        {token.name}
                      </div>
                      <div className="text-[11px] text-graphite-500">{token.symbol}</div>
                    </div>
                  </div>
                  <span className="rounded-full bg-accent-50 px-2 py-0.5 text-[10px] font-medium text-accent-600">
                    {STAGE_LABELS[token.stage]}
                  </span>
                </div>
                <p className="mt-3 line-clamp-2 text-xs text-graphite-500">{token.summary}</p>
                <div className="mt-3 space-y-1">
                  <div className="flex justify-between text-[11px]">
                    <span className="text-graphite-500">Reserve progress</span>
                    <span className="font-medium text-graphite-900">
                      {token.reserveWeth.toFixed(2)} / {token.targetReserveWeth.toFixed(1)} WETH ({pct}%)
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-graphite-100">
                    <div className="h-full bg-accent-600" style={{ width: `${pct}%` }} />
                  </div>
                </div>
              </Link>
            );
          })}
        </div>
      </section>

      {/* Search, filter & view controls */}
      <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-graphite-100 bg-surface p-3">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-graphite-500" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search token name, symbol, or creator..."
            className="w-full rounded-lg border border-graphite-100 bg-canvas py-2 pl-9 pr-3 text-xs text-graphite-900 focus:border-accent-600 focus:outline-none"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={stageFilter}
            onChange={(e) => setStageFilter(e.target.value as 'all' | LifecycleStage)}
            className="rounded-lg border border-graphite-100 bg-canvas px-2.5 py-2 text-xs text-graphite-700 focus:border-accent-600 focus:outline-none"
          >
            <option value="all">All stages</option>
            <option value="curve">On Curve (ALC)</option>
            <option value="final_fill">Final Fill</option>
            <option value="ready_to_graduate">Ready to Graduate</option>
            <option value="graduated">Graduated (ARL)</option>
          </select>
          <div className="inline-flex rounded-lg border border-graphite-100 bg-canvas p-0.5">
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              aria-label="Grid view"
              className={`rounded-md p-1.5 ${viewMode === 'grid' ? 'bg-surface text-accent-600 shadow-sm' : 'text-graphite-500'}`}
            >
              <Grid className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setViewMode('table')}
              aria-label="Table view"
              className={`rounded-md p-1.5 ${viewMode === 'table' ? 'bg-surface text-accent-600 shadow-sm' : 'text-graphite-500'}`}
            >
              <List className="h-4 w-4" />
            </button>
          </div>
        </div>
      </section>

      {/* Grid or Table */}
      {viewMode === 'grid' ? (
        <section className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {filtered.map((token) => {
            const isSaved = savedSlugs.includes(token.slug);
            return (
              <div key={token.slug} className="rounded-xl border border-graphite-100 bg-surface p-4">
                <div className="flex items-start justify-between gap-2">
                  <Link href={`/tokens/${token.slug}`} className="flex items-center gap-3">
                    <span
                      className="flex h-10 w-10 items-center justify-center rounded-lg text-xs font-semibold text-white"
                      style={{ backgroundColor: token.logoColor }}
                    >
                      {token.symbol.slice(0, 2)}
                    </span>
                    <div>
                      <div className="text-sm font-semibold text-graphite-900 hover:text-accent-600">
                        {token.name} <span className="font-normal text-graphite-500">({token.symbol})</span>
                      </div>
                      <div className="text-[11px] text-graphite-500">by {token.creatorName}</div>
                    </div>
                  </Link>
                  <button
                    type="button"
                    onClick={() => toggleSaveToken(token.slug)}
                    className={`rounded-lg border p-1.5 ${
                      isSaved ? 'border-accent-600 bg-accent-50 text-accent-600' : 'border-graphite-100 text-graphite-500'
                    }`}
                    title={isSaved ? 'Remove from Saved Tokens' : 'Save Token'}
                  >
                    <Bookmark className="h-4 w-4" />
                  </button>
                </div>
                <div className="mt-4 grid grid-cols-3 gap-2 text-xs">
                  <div>
                    <div className="text-[10px] text-graphite-500">Price</div>
                    <div className="font-mono font-medium text-graphite-900">{token.priceWeth} WETH</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-graphite-500">24h Change</div>
                    <div className={`font-medium ${token.change24hPct >= 0 ? 'text-accent-600' : 'text-graphite-500'}`}>
                      {token.change24hPct >= 0 ? '+' : ''}
                      {token.change24hPct}%
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-graphite-500">Stage</div>
                    <div className="font-medium text-graphite-700">{STAGE_LABELS[token.stage]}</div>
                  </div>
                </div>
              </div>
            );
          })}
        </section>
      ) : (
        <section className="overflow-x-auto rounded-xl border border-graphite-100 bg-surface">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-graphite-100 bg-canvas text-[11px] text-graphite-500">
              <tr>
                <th className="px-4 py-3 font-medium">Token</th>
                <th className="px-4 py-3 font-medium">Stage</th>
                <th className="px-4 py-3 font-medium">Price (WETH)</th>
                <th className="px-4 py-3 font-medium">24h</th>
                <th className="px-4 py-3 font-medium">Reserve</th>
                <th className="px-4 py-3 font-medium">Save</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-graphite-100">
              {filtered.map((token) => {
                const isSaved = savedSlugs.includes(token.slug);
                return (
                  <tr key={token.slug} className="hover:bg-canvas/60">
                    <td className="px-4 py-3">
                      <Link href={`/tokens/${token.slug}`} className="font-semibold text-graphite-900 hover:text-accent-600">
                        {token.name} <span className="font-normal text-graphite-500">({token.symbol})</span>
                      </Link>
                    </td>
                    <td className="px-4 py-3 text-graphite-700">{STAGE_LABELS[token.stage]}</td>
                    <td className="px-4 py-3 font-mono">{token.priceWeth}</td>
                    <td className="px-4 py-3">{token.change24hPct >= 0 ? `+${token.change24hPct}%` : `${token.change24hPct}%`}</td>
                    <td className="px-4 py-3 font-mono">
                      {token.reserveWeth.toFixed(2)} / {token.targetReserveWeth.toFixed(1)}
                    </td>
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        onClick={() => toggleSaveToken(token.slug)}
                        className="text-accent-600 hover:underline"
                      >
                        {isSaved ? 'Saved' : 'Save'}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
}
