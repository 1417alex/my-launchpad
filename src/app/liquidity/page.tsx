'use client';

import React from 'react';
import { DEMO_LIQUIDITY } from '@/lib/demo-data';

export default function LiquidityPage() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-graphite-900">Liquidity Management</h1>
        <p className="mt-1 text-sm text-graphite-500">
          Inspect concentrated ARL pool positions and lock statuses after curve graduation (DEMO sample data).
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {DEMO_LIQUIDITY.map((pos) => (
          <div key={pos.id} className="space-y-2 rounded-xl border border-graphite-100 bg-surface p-5 text-xs">
            <div className="flex items-center justify-between">
              <div className="text-sm font-semibold text-graphite-900">{pos.pair}</div>
              <span className="rounded-full bg-accent-50 px-2.5 py-0.5 text-[10px] font-medium text-accent-600">
                {pos.poolType}
              </span>
            </div>
            <div className="flex justify-between pt-2">
              <span className="text-graphite-500">Price Range</span>
              <span className="font-mono text-graphite-900">{pos.rangeLabel}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-graphite-500">Liquidity</span>
              <span className="font-mono text-graphite-900">{pos.liquidityWeth}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-graphite-500">Unclaimed Fees</span>
              <span className="font-mono text-accent-600">{pos.unclaimedFeesWeth}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-graphite-500">Lock Status</span>
              <span className="text-graphite-700">{pos.lockStatus}</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
