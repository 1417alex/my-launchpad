'use client';

import React from 'react';

export default function HelpPage() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-graphite-900">Help & Troubleshooting</h1>
        <p className="mt-1 text-sm text-graphite-500">Common questions for operating My Launchpad locally.</p>
      </div>

      <div className="space-y-3 text-xs">
        {[
          [
            'Why are SVG and HTML images rejected?',
            'SVG and HTML can contain embedded scripts. For safety, My Launchpad only accepts PNG, JPEG, WebP, or GIF images verified by content signature and pixel dimensions.',
          ],
          [
            'Why does my wallet show ETH but not WETH?',
            'On GIWA Sepolia, native ETH pays gas fees while WETH is a separate ERC-20 token used as the default launch quote asset.',
          ],
          [
            'What should I do if a live transaction looks stuck or pending?',
            'Do not re-send right away. Check the transaction hash on sepolia-explorer.giwa.io first, reconcile the receipt, and only retry if the prior attempt failed or dropped.',
          ],
          [
            'Will restarting the local server delete my drafts or uploaded images?',
            'No. Drafts, saved tokens, branding settings, and uploaded DEMO images live in .local-data/ and persist across restarts.',
          ],
        ].map(([q, a]) => (
          <div key={q} className="rounded-xl border border-graphite-100 bg-surface p-4">
            <h2 className="text-sm font-semibold text-graphite-900">{q}</h2>
            <p className="mt-1 text-graphite-600">{a}</p>
          </div>
        ))}
      </div>
    </div>
  );
}
