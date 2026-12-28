'use client';

import React from 'react';
import Link from 'next/link';
import { Bookmark } from 'lucide-react';
import { DEMO_TOKENS } from '@/lib/demo-data';
import { useLaunchpad } from '@/components/RoleProvider';

export default function SavedTokensPage() {
  const { savedSlugs, toggleSaveToken } = useLaunchpad();
  const savedTokens = DEMO_TOKENS.filter((t) => savedSlugs.includes(t.slug));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-graphite-900">Saved Tokens</h1>
        <p className="mt-1 text-sm text-graphite-500">
          Your saved list is persisted locally in <code>.local-data/store.json</code> across restarts.
        </p>
      </div>

      {savedTokens.length === 0 ? (
        <div className="rounded-xl border border-graphite-100 bg-surface p-8 text-center text-sm text-graphite-500">
          No saved tokens yet. <Link href="/" className="text-accent-600 hover:underline">Browse launches</Link> to save one.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {savedTokens.map((token) => (
            <div key={token.slug} className="flex items-center justify-between rounded-xl border border-graphite-100 bg-surface p-4">
              <Link href={`/tokens/${token.slug}`} className="flex items-center gap-3">
                <span
                  className="flex h-10 w-10 items-center justify-center rounded-lg text-xs font-semibold text-white"
                  style={{ backgroundColor: token.logoColor }}
                >
                  {token.symbol.slice(0, 2)}
                </span>
                <div>
                  <div className="text-sm font-semibold text-graphite-900">{token.name} ({token.symbol})</div>
                  <div className="text-xs text-graphite-500">{token.priceWeth} WETH · {token.creatorName}</div>
                </div>
              </Link>
              <button
                type="button"
                onClick={() => toggleSaveToken(token.slug)}
                className="rounded-lg border border-accent-600 bg-accent-50 p-2 text-accent-600"
                title="Remove from Saved Tokens"
              >
                <Bookmark className="h-4 w-4" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
