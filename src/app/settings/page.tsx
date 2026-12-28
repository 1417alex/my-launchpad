'use client';

import React from 'react';
import { AMMORA_DEPLOYMENT_PROFILE, giwaSepolia } from '@/config/chain';

export default function SettingsPage() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-graphite-900">Settings</h1>
        <p className="mt-1 text-sm text-graphite-500">
          Network profile and wallet connection reference for GIWA Sepolia (chain {AMMORA_DEPLOYMENT_PROFILE.chainId}).
        </p>
      </div>

      <div className="space-y-3 rounded-xl border border-graphite-100 bg-surface p-5 text-xs">
        <h2 className="text-sm font-semibold text-graphite-900">GIWA Sepolia Network Details</h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="rounded-lg bg-canvas p-3">
            <div className="text-graphite-500">Network Name</div>
            <div className="mt-0.5 font-medium text-graphite-900">{giwaSepolia.name}</div>
          </div>
          <div className="rounded-lg bg-canvas p-3">
            <div className="text-graphite-500">Chain ID</div>
            <div className="mt-0.5 font-mono font-medium text-graphite-900">{giwaSepolia.id}</div>
          </div>
          <div className="rounded-lg bg-canvas p-3">
            <div className="text-graphite-500">Native Gas Currency</div>
            <div className="mt-0.5 font-medium text-graphite-900">{giwaSepolia.nativeCurrency.symbol}</div>
          </div>
          <div className="rounded-lg bg-canvas p-3">
            <div className="text-graphite-500">Block Explorer</div>
            <a
              href={giwaSepolia.blockExplorers.default.url}
              target="_blank"
              rel="noreferrer"
              className="mt-0.5 block font-mono text-accent-600 hover:underline"
            >
              {giwaSepolia.blockExplorers.default.url}
            </a>
          </div>
        </div>
        <p className="pt-2 text-graphite-500">
          Desktop & mobile wallet connect/disconnect is disabled in Stage 1 DEMO mode. See <code>OWNER_GUIDE.md</code>{' '}
          for step-by-step instructions once live RPC & contract addresses are configured.
        </p>
      </div>
    </div>
  );
}
