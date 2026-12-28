'use client';

import React from 'react';

export default function PoliciesPage() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-graphite-900">Policies & Safety Boundaries</h1>
        <p className="mt-1 text-sm text-graphite-500">
          Operational rules aligned with the Ammora SDK 0.4.3 permission and review boundaries.
        </p>
      </div>

      <div className="space-y-3 rounded-xl border border-graphite-100 bg-surface p-5 text-xs text-graphite-700">
        <ul className="list-disc space-y-2 pl-5">
          <li>
            <strong>DEMO vs. Live isolation:</strong> Sample data is never silently mixed with live chain reads. The
            DEMO Scenario Selector cannot grant wallet signing authority.
          </li>
          <li>
            <strong>Local policy vs. Ammora approval:</strong> Your approved Config ID/hash is your operator
            wallet&apos;s own policy, not an Ammora allowlist. Registry governance still retains Config disabling
            authority.
          </li>
          <li>
            <strong>Dual graduation checks:</strong> Reaching the net quote reserve target (6.5 WETH proposal) and
            funding the destination pool with sufficient base tokens are separate safety checks.
          </li>
          <li>
            <strong>Claim authority:</strong> Creator, Partner, and LP fee claims are signed by each entitled wallet.
            Separate payout addresses receive funds without gaining claim rights.
          </li>
          <li>
            <strong>No community feeds or chat:</strong> This app intentionally excludes comment sections, feeds, and
            discussion tabs, keeping ordinary external social links and eligibility-gated Points.
          </li>
        </ul>
      </div>
    </div>
  );
}
