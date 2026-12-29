'use client';

import React from 'react';
import Link from 'next/link';
import { LiveLaunchesStrip } from '@/components/LiveLaunchesStrip';

export default function DiscoverPage() {
  return (
    <div className="space-y-6">
      <section className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-graphite-900">Liberty — Discover Launches</h1>
          <p className="mt-1 text-sm text-graphite-500">
            Live tokens launched on GIWA Sepolia (chain 91342) — auto-discovered directly from{' '}
            <code>ALCSegmentedFactoryV4</code>.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/swap"
            className="rounded-lg border border-graphite-100 bg-surface px-3.5 py-2 text-xs font-medium text-graphite-700 hover:border-accent-600 hover:text-accent-600"
          >
            Open Swap
          </Link>
          <Link
            href="/staking"
            className="rounded-lg border border-graphite-100 bg-surface px-3.5 py-2 text-xs font-medium text-graphite-700 hover:border-accent-600 hover:text-accent-600"
          >
            ETH Staking
          </Link>
          <Link
            href="/create"
            className="rounded-lg bg-accent-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-accent-500"
          >
            Create Token
          </Link>
        </div>
      </section>

      <LiveLaunchesStrip />
    </div>
  );
}
