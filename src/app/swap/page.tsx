'use client';

import React from 'react';
import Link from 'next/link';
import { CurveSwapPanel } from '@/components/CurveSwapPanel';

export default function SwapPage() {
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-graphite-900">Swap (GIWA Sepolia)</h1>
          <p className="mt-1 text-sm text-graphite-500">
            Trade tokens directly against any live <code>ALCSegmentedPoolV4</code> curve using your connected browser
            wallet. Wrap ETH to WETH, check live quotes, approve allowances, and swap on-chain.
          </p>
        </div>
        <Link
          href="/liquidity"
          className="rounded-lg border border-graphite-100 bg-surface px-3 py-2 text-xs font-medium text-graphite-700 hover:border-accent-600 hover:text-accent-600"
        >
          Curve Status &amp; Migration →
        </Link>
      </div>

      <div className="max-w-xl">
        <CurveSwapPanel />
      </div>
    </div>
  );
}
