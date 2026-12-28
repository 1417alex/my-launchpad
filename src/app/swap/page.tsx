'use client';

import React, { Suspense } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { CurveSwapPanel } from '@/components/CurveSwapPanel';

function SwapContent() {
  const searchParams = useSearchParams();
  const initialCurveAddress = searchParams.get('curve') ?? undefined;

  return (
    <div className="max-w-xl">
      <CurveSwapPanel initialCurveAddress={initialCurveAddress} />
    </div>
  );
}

export default function SwapPage() {
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-graphite-900">Swap (GIWA Sepolia)</h1>
          <p className="mt-1 text-sm text-graphite-500">
            Trade tokens directly against live <code>ALCSegmentedPoolV4</code> bonding curves discovered automatically
            from GIWA Sepolia.
          </p>
        </div>
        <Link
          href="/liquidity"
          className="rounded-lg border border-graphite-100 bg-surface px-3 py-2 text-xs font-medium text-graphite-700 hover:border-accent-600 hover:text-accent-600"
        >
          Curve Status &amp; Migration →
        </Link>
      </div>

      <Suspense
        fallback={
          <div className="max-w-xl rounded-xl border border-graphite-100 bg-surface p-4 text-xs text-graphite-500">
            Loading swap panel…
          </div>
        }
      >
        <SwapContent />
      </Suspense>
    </div>
  );
}
