'use client';

import React, { Suspense } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Share2 } from 'lucide-react';
import { BRAND_CONFIG } from '@/config/brand';
import { CurveSwapPanel } from '@/components/CurveSwapPanel';
import { buildShareOnXUrl } from '@/lib/social';
import { useI18n } from '@/i18n/I18nProvider';

function SwapContent() {
  const searchParams = useSearchParams();
  const initialCurveAddress = searchParams.get('curve') ?? undefined;

  return (
    <div className="max-w-2xl">
      <CurveSwapPanel initialCurveAddress={initialCurveAddress} />
    </div>
  );
}

export default function SwapPage() {
  const { t } = useI18n();
  const shareHref = buildShareOnXUrl({
    text: `Swap live bonding curve tokens on ${BRAND_CONFIG.name} (GIWA Sepolia)!`,
    url: typeof window !== 'undefined' ? `${window.location.origin}/swap` : undefined,
  });

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-graphite-900">{t.swap.title}</h1>
          <p className="mt-1 text-sm text-graphite-500">{t.swap.subtitle}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <a
            href={shareHref}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 rounded-lg border border-graphite-100 bg-surface px-3 py-2 text-xs font-medium text-graphite-700 transition hover:border-accent-600 hover:text-accent-600"
          >
            <Share2 className="h-3.5 w-3.5" />
            {t.swap.shareOnX}
          </a>
          <Link
            href="/liquidity"
            className="rounded-lg border border-graphite-100 bg-surface px-3 py-2 text-xs font-medium text-graphite-700 transition hover:border-accent-600 hover:text-accent-600"
          >
            {t.swap.liquidityLink}
          </Link>
        </div>
      </div>

      <Suspense
        fallback={
          <div className="max-w-2xl rounded-xl border border-graphite-100 bg-surface p-4 text-xs text-graphite-500">
            Loading swap panel…
          </div>
        }
      >
        <SwapContent />
      </Suspense>
    </div>
  );
}
