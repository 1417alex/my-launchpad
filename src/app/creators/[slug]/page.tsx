'use client';

import React from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ExternalLink } from 'lucide-react';
import { DEMO_CREATORS, DEMO_TOKENS } from '@/lib/demo-data';

export default function CreatorProfilePage() {
  const params = useParams<{ slug: string }>();
  const creator = DEMO_CREATORS.find((c) => c.slug === params.slug);

  if (!creator) {
    return (
      <div className="rounded-xl border border-graphite-100 bg-surface p-8 text-center text-sm text-graphite-500">
        Creator profile not found. <Link href="/" className="text-accent-600 hover:underline">Back to Discover</Link>
      </div>
    );
  }

  const tokens = DEMO_TOKENS.filter((t) => creator.tokenSlugs.includes(t.slug));

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-graphite-100 bg-surface p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <span className="rounded-full bg-accent-50 px-2.5 py-0.5 text-[11px] font-medium text-accent-600">
              {creator.verifiedLabel}
            </span>
            <h1 className="mt-2 text-2xl font-semibold text-graphite-900">{creator.name}</h1>
            <div className="text-xs text-graphite-500">{creator.role}</div>
            <p className="mt-3 max-w-2xl text-sm text-graphite-700">{creator.bio}</p>
          </div>
          <a
            href={creator.externalSite}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 rounded-lg border border-graphite-100 bg-canvas px-3 py-2 text-xs font-medium text-graphite-700 hover:text-accent-600"
          >
            Official Website <ExternalLink className="h-3.5 w-3.5" />
          </a>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {tokens.map((token) => (
          <Link
            key={token.slug}
            href={`/tokens/${token.slug}`}
            className="rounded-xl border border-graphite-100 bg-surface p-4 hover:border-accent-600/40"
          >
            <div className="text-sm font-semibold text-graphite-900">
              {token.name} ({token.symbol})
            </div>
            <p className="mt-1 text-xs text-graphite-500">{token.summary}</p>
          </Link>
        ))}
      </div>
    </div>
  );
}
