'use client';

import React from 'react';
import Link from 'next/link';

export default function GettingStartedPage() {
  const steps = [
    {
      title: '1. Explore in DEMO mode',
      detail: 'Use the Scenario Selector in the top bar to preview Visitor, Holder, Creator, Recipient, or Operator views.',
      href: '/',
      cta: 'Open Discover',
    },
    {
      title: '2. Review the 6.5 WETH reserve proposal',
      detail: 'Check token supply, curve share, destination pool share, fee splits, and recipient wallets before signing anything.',
      href: '/policy',
      cta: 'Open 6.5 WETH Policy',
    },
    {
      title: '3. Test image upload & separate JSON metadata',
      detail: 'Try uploading a PNG, JPEG, WebP, or GIF on Create Token. The app validates it and saves a matching metadata JSON file locally.',
      href: '/create',
      cta: 'Open Create Token',
    },
    {
      title: '4. Configure Operator settings & storage',
      detail: 'Adjust your site name, accent color, and check Cloudinary / Supabase / Pinata adapter status.',
      href: '/operator',
      cta: 'Open Operator Workspace',
    },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-graphite-900">Getting Started</h1>
        <p className="mt-1 text-sm text-graphite-500">
          Plain-language walkthrough for project owners and non-developers.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {steps.map((s) => (
          <div key={s.title} className="space-y-2 rounded-xl border border-graphite-100 bg-surface p-5 text-xs">
            <h2 className="text-sm font-semibold text-graphite-900">{s.title}</h2>
            <p className="text-graphite-600">{s.detail}</p>
            <Link href={s.href} className="inline-block pt-1 font-medium text-accent-600 hover:underline">
              {s.cta} →
            </Link>
          </div>
        ))}
      </div>
    </div>
  );
}
