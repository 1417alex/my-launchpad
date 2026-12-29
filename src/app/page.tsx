'use client';

import React from 'react';
import Link from 'next/link';
import { LiveLaunchesStrip } from '@/components/LiveLaunchesStrip';
import { useI18n } from '@/i18n/I18nProvider';

export default function DiscoverPage() {
  const { t } = useI18n();

  return (
    <div className="space-y-5">
      <section className="flex flex-wrap items-end justify-between gap-4 rounded-xl border border-graphite-100 bg-surface p-5">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight text-graphite-900">{t.discover.heroTitle}</h1>
          <p className="max-w-2xl text-sm text-graphite-500">{t.discover.heroSubtitle}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/swap"
            className="rounded-lg border border-graphite-100 bg-canvas px-3.5 py-2 text-xs font-medium text-graphite-700 transition hover:border-accent-600 hover:text-accent-600"
          >
            {t.discover.openSwap}
          </Link>
          <Link
            href="/staking"
            className="rounded-lg border border-graphite-100 bg-canvas px-3.5 py-2 text-xs font-medium text-graphite-700 transition hover:border-accent-600 hover:text-accent-600"
          >
            {t.discover.ethStaking}
          </Link>
          <Link
            href="/create"
            className="rounded-lg bg-accent-600 px-3.5 py-2 text-xs font-medium text-white transition hover:bg-accent-500"
          >
            {t.header.createToken}
          </Link>
        </div>
      </section>

      <LiveLaunchesStrip />
    </div>
  );
}
