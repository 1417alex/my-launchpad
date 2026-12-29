'use client';

import React from 'react';
import Link from 'next/link';
import { BookOpen, ArrowRight } from 'lucide-react';
import { useI18n } from '@/i18n/I18nProvider';

export default function DocsPage() {
  const { t } = useI18n();

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-graphite-100 bg-surface p-5">
        <div className="flex items-center gap-2.5">
          <BookOpen className="h-5 w-5 text-accent-600" />
          <h1 className="text-2xl font-semibold tracking-tight text-graphite-900">{t.docs.title}</h1>
        </div>
        <p className="mt-1.5 max-w-2xl text-sm text-graphite-500">{t.docs.subtitle}</p>
      </section>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {t.docs.sections.map((section) => (
          <article
            key={section.title}
            className="space-y-2 rounded-xl border border-graphite-100 bg-surface p-5"
          >
            <h2 className="text-sm font-semibold text-graphite-900">{section.title}</h2>
            <p className="text-xs leading-relaxed text-graphite-500">{section.body}</p>
          </article>
        ))}
      </div>

      <div className="flex flex-wrap gap-3">
        <Link
          href="/create"
          className="inline-flex items-center gap-1.5 rounded-lg bg-accent-600 px-4 py-2 text-xs font-medium text-white hover:bg-accent-500"
        >
          {t.header.createToken}
          <ArrowRight className="h-3.5 w-3.5" />
        </Link>
        <Link
          href="/swap"
          className="inline-flex items-center gap-1.5 rounded-lg border border-graphite-100 bg-surface px-4 py-2 text-xs font-medium text-graphite-700 hover:border-accent-600 hover:text-accent-600"
        >
          {t.discover.openSwap}
        </Link>
      </div>
    </div>
  );
}
