'use client';

import React, { useState } from 'react';
import { DEMO_FEES } from '@/lib/demo-data';

export default function EarningsClaimsPage() {
  const [notice, setNotice] = useState<string | null>(null);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-graphite-900">Revenue & Earnings Claims</h1>
        <p className="mt-1 text-sm text-graphite-500">
          Creator, Partner, and LP fee splits. A separate payout address can receive funds without gaining claim
          authority — the entitled wallet always signs its own claim.
        </p>
      </div>

      <div className="space-y-3">
        {DEMO_FEES.map((fee) => (
          <div
            key={fee.id}
            className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-graphite-100 bg-surface p-4 text-xs"
          >
            <div>
              <div className="font-semibold text-graphite-900">
                {fee.tokenSymbol} · {fee.role} Fee Share
              </div>
              <div className="mt-0.5 text-graphite-500">{fee.payoutNote}</div>
            </div>
            <div className="flex items-center gap-4">
              <div className="text-right">
                <div className="font-mono text-sm font-semibold text-graphite-900">{fee.amountWeth}</div>
                <div className="text-[11px] text-accent-600">{fee.status}</div>
              </div>
              <button
                type="button"
                onClick={() =>
                  setNotice(
                    `DEMO preview for ${fee.role} claim (${fee.amountWeth}). Connect the actual entitled wallet on GIWA Sepolia to claim real fees.`,
                  )
                }
                className="rounded-lg border border-graphite-100 bg-canvas px-3 py-2 font-medium text-graphite-700 hover:border-accent-600 hover:text-accent-600"
              >
                Preview Claim
              </button>
            </div>
          </div>
        ))}
      </div>

      {notice && (
        <div className="rounded-xl border border-accent-100 bg-accent-50 p-3 text-xs text-graphite-700">{notice}</div>
      )}
    </div>
  );
}
