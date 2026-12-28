'use client';

import React from 'react';
import { DEMO_EARN_PROGRAMS } from '@/lib/demo-data';

export default function EarnProgramsPage() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-graphite-900">Earn Programs & Gated Points</h1>
        <p className="mt-1 text-sm text-graphite-500">
          Supported liquidity reward programs and eligibility-gated Points. Community feeds and chat are excluded.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {DEMO_EARN_PROGRAMS.map((p) => (
          <div key={p.id} className="space-y-2 rounded-xl border border-graphite-100 bg-surface p-5 text-xs">
            <span className="rounded-full bg-accent-50 px-2.5 py-0.5 text-[10px] font-medium text-accent-600">
              {p.type}
            </span>
            <h2 className="pt-1 text-sm font-semibold text-graphite-900">{p.title}</h2>
            <div className="text-graphite-500">Asset: {p.asset}</div>
            <div className="text-graphite-500">Eligibility: {p.eligibility}</div>
            <div className="pt-2 font-medium text-graphite-900">Status: {p.status}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
