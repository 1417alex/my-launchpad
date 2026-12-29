'use client';

import React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  ArrowLeftRight,
  Coins,
  Compass,
  Droplets,
  ExternalLink,
  Layers,
  PlusCircle,
} from 'lucide-react';
import { BRAND_CONFIG } from '@/config/brand';
import { useLaunchpad } from '@/components/RoleProvider';
import { WalletButton } from '@/components/WalletButton';

const NAV_ITEMS = [
  { href: '/', label: 'Discover', icon: Compass },
  { href: '/create', label: 'Create Token', icon: PlusCircle },
  { href: '/swap', label: 'Swap', icon: ArrowLeftRight },
  { href: '/liquidity', label: 'Liquidity', icon: Droplets },
  { href: '/staking', label: 'Staking', icon: Layers },
  { href: '/earnings', label: 'Claims', icon: Coins },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { branding } = useLaunchpad();
  const displayName =
    branding.name && branding.name !== 'My Launchpad' ? branding.name : BRAND_CONFIG.name;

  return (
    <div className="min-h-screen bg-canvas text-graphite-900">
      {/* Clean top header */}
      <header className="sticky top-0 z-30 border-b border-graphite-100 bg-surface/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-3">
          <Link href="/" className="flex items-center gap-3">
            <img
              src="/liberty-logo.jpg"
              alt="Liberty"
              className="h-9 w-9 rounded-xl bg-white object-cover ring-1 ring-slate-200"
            />
            <div>
              <div className="text-sm font-semibold tracking-tight text-graphite-900">{displayName}</div>
              <div className="text-[11px] text-graphite-500">GIWA Sepolia · Chain 91342</div>
            </div>
          </Link>

          <div className="flex flex-wrap items-center gap-3">
            <WalletButton />
            <Link
              href="/create"
              className="rounded-lg bg-accent-600 px-3.5 py-2 text-xs font-medium text-white transition hover:bg-accent-500"
            >
              Create Token
            </Link>
          </div>
        </div>
      </header>

      <div className="mx-auto grid max-w-7xl grid-cols-1 gap-6 px-4 py-6 lg:grid-cols-[220px_1fr]">
        {/* Focused sidebar: 6 working on-chain pages */}
        <aside className="space-y-4">
          <nav className="rounded-xl border border-graphite-100 bg-surface p-2">
            <div className="px-2.5 pb-1.5 pt-1 text-[10px] font-semibold uppercase tracking-wider text-graphite-500">
              Liberty
            </div>
            <ul className="space-y-0.5">
              {NAV_ITEMS.map((item) => {
                const active = item.href === '/' ? pathname === '/' : pathname.startsWith(item.href);
                const Icon = item.icon;
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      className={`flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-xs font-medium transition ${
                        active
                          ? 'bg-accent-50 text-accent-600'
                          : 'text-graphite-700 hover:bg-canvas hover:text-graphite-900'
                      }`}
                    >
                      <Icon className="h-4 w-4 shrink-0" />
                      <span>{item.label}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </nav>

          {BRAND_CONFIG.socialLinks.length > 0 && (
            <div className="rounded-xl border border-graphite-100 bg-surface p-3.5 text-xs">
              <div className="mb-2 font-semibold text-graphite-900">Links</div>
              <ul className="space-y-1.5">
                {BRAND_CONFIG.socialLinks.map((link) => (
                  <li key={link.label}>
                    <a
                      href={link.href}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 text-graphite-500 hover:text-accent-600"
                    >
                      <span>{link.label}</span>
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </aside>

        <main className="min-w-0 space-y-6">{children}</main>
      </div>
    </div>
  );
}
