'use client';

import React from 'react';
import Link from 'next/link';
import { DEMO_TOKENS } from '@/lib/demo-data';

export default function CreatorManagementPage() {
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-graphite-900">Creator Management</h1>
          <p className="mt-1 text-sm text-graphite-500">
            Track your launched tokens, metadata status, and graduation readiness (DEMO view).
          </p>
        </div>
        <Link
          href="/create"
          className="rounded-lg bg-accent-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-accent-500"
        >
          Start New Draft
        </Link>
      </div>

      <div className="overflow-x-auto rounded-xl border border-graphite-100 bg-surface">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-graphite-100 bg-canvas text-[11px] text-graphite-500">
            <tr>
              <th className="px-4 py-3">Token</th>
              <th className="px-4 py-3">Creator</th>
              <th className="px-4 py-3">Reserve</th>
              <th className="px-4 py-3">Fee</th>
              <th className="px-4 py-3">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-graphite-100">
            {DEMO_TOKENS.map((t) => (
              <tr key={t.slug}>
                <td className="px-4 py-3 font-medium text-graphite-900">{t.name} ({t.symbol})</td>
                <td className="px-4 py-3 text-graphite-500">{t.creatorName}</td>
                <td className="px-4 py-3 font-mono">{t.reserveWeth.toFixed(2)} / {t.targetReserveWeth.toFixed(1)} WETH</td>
                <td className="px-4 py-3 font-mono">{(t.feeBps / 100).toFixed(2)}%</td>
                <td className="px-4 py-3">
                  <Link href={`/tokens/${t.slug}`} className="text-accent-600 hover:underline">
                    Open Details
                  </Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
