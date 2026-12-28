'use client';

import React from 'react';
import { useLaunchpad } from '@/components/RoleProvider';

export default function PortfolioPage() {
  const { role } = useLaunchpad();

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-graphite-900">Portfolio & Activity</h1>
        <p className="mt-1 text-sm text-graphite-500">
          Viewing sample balances for scenario <strong className="capitalize">{role}</strong> (DEMO only). WETH and
          native ETH are separate balances on GIWA Sepolia.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-xl border border-graphite-100 bg-surface p-4">
          <div className="text-xs text-graphite-500">Sample ETH (Gas)</div>
          <div className="mt-1 text-xl font-semibold font-mono text-graphite-900">0.4800 ETH</div>
        </div>
        <div className="rounded-xl border border-graphite-100 bg-surface p-4">
          <div className="text-xs text-graphite-500">Sample WETH (Trading)</div>
          <div className="mt-1 text-xl font-semibold font-mono text-graphite-900">1.2500 WETH</div>
        </div>
        <div className="rounded-xl border border-graphite-100 bg-surface p-4">
          <div className="text-xs text-graphite-500">Pending Transactions</div>
          <div className="mt-1 text-xl font-semibold text-graphite-900">0</div>
        </div>
      </div>

      <div className="rounded-xl border border-graphite-100 bg-surface p-5 text-xs">
        <h2 className="mb-3 text-sm font-semibold text-graphite-900">Sample Activity Log (DEMO)</h2>
        <div className="space-y-2">
          <div className="flex justify-between rounded-lg bg-canvas p-3">
            <span>Previewed NWC / WETH graduation checklist</span>
            <span className="text-graphite-500">2026-12-20</span>
          </div>
          <div className="flex justify-between rounded-lg bg-canvas p-3">
            <span>Saved 6.5 WETH reserve proposal draft locally</span>
            <span className="text-graphite-500">2026-12-28</span>
          </div>
        </div>
      </div>
    </div>
  );
}
