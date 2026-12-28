'use client';

import React from 'react';
import { DEMO_VESTING } from '@/lib/demo-data';

export default function TokenReleasesPage() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-graphite-900">Token Releases & Vesting</h1>
        <p className="mt-1 text-sm text-graphite-500">
          Sample cliff and linear release schedules for foundation vaults and contributors (DEMO).
        </p>
      </div>

      <div className="overflow-x-auto rounded-xl border border-graphite-100 bg-surface">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-graphite-100 bg-canvas text-[11px] text-graphite-500">
            <tr>
              <th className="px-4 py-3">Vault / Recipient</th>
              <th className="px-4 py-3">Token</th>
              <th className="px-4 py-3">Total</th>
              <th className="px-4 py-3">Released</th>
              <th className="px-4 py-3">Claimable</th>
              <th className="px-4 py-3">Cliff</th>
              <th className="px-4 py-3">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-graphite-100">
            {DEMO_VESTING.map((v) => (
              <tr key={v.id}>
                <td className="px-4 py-3 font-medium text-graphite-900">{v.recipientLabel}</td>
                <td className="px-4 py-3">{v.tokenSymbol}</td>
                <td className="px-4 py-3 font-mono">{v.totalAmount}</td>
                <td className="px-4 py-3 font-mono">{v.releasedAmount}</td>
                <td className="px-4 py-3 font-mono text-accent-600">{v.claimableAmount}</td>
                <td className="px-4 py-3 text-graphite-500">{v.cliffDate}</td>
                <td className="px-4 py-3">{v.status}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
