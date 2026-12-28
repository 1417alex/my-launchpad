'use client';

import React from 'react';
import Link from 'next/link';
import { DEMO_TOKENS } from '@/lib/demo-data';

export default function LifecycleTerminalPage() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-graphite-900">Lifecycle Terminal</h1>
        <p className="mt-1 text-sm text-graphite-500">
          Monitor every launch from Ammora Launch Curve (ALC) opening through dual graduation reserve verification
          and ARL pool migration.
        </p>
      </div>

      <div className="space-y-4">
        {DEMO_TOKENS.map((token) => {
          const pct = Math.min(100, Math.round((token.reserveWeth / token.targetReserveWeth) * 100));
          return (
            <div key={token.slug} className="rounded-xl border border-graphite-100 bg-surface p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <Link
                    href={`/tokens/${token.slug}`}
                    className="text-base font-semibold text-graphite-900 hover:text-accent-600"
                  >
                    {token.name} ({token.symbol})
                  </Link>
                  <p className="text-xs text-graphite-500">Creator: {token.creatorName} · DEMO sample state</p>
                </div>
                <span className="rounded-full bg-accent-50 px-3 py-1 text-xs font-medium text-accent-600">
                  {token.reserveWeth.toFixed(2)} / {token.targetReserveWeth.toFixed(1)} WETH ({pct}%)
                </span>
              </div>

              <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-4">
                {token.lifecycleEvents.map((ev) => (
                  <div
                    key={ev.title}
                    className={`rounded-lg border p-3 text-xs ${
                      ev.status === 'done'
                        ? 'border-accent-100 bg-accent-50/60'
                        : ev.status === 'active'
                          ? 'border-amber-200 bg-amber-50'
                          : 'border-graphite-100 bg-canvas'
                    }`}
                  >
                    <div className="font-semibold text-graphite-900">{ev.title}</div>
                    <div className="mt-0.5 text-[11px] text-graphite-500">{ev.date}</div>
                    <p className="mt-1.5 text-graphite-700">{ev.detail}</p>
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
