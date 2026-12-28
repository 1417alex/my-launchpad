'use client';

import React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Activity,
  ArrowLeftRight,
  Bookmark,
  BookOpen,
  Briefcase,
  Coins,
  Compass,
  Droplets,
  ExternalLink,
  HelpCircle,
  Lock,
  PlusCircle,
  Scale,
  Settings,
  ShieldCheck,
  Sliders,
  Sparkles,
  Wallet,
} from 'lucide-react';
import { BRAND_CONFIG } from '@/config/brand';
import { useLaunchpad } from '@/components/RoleProvider';
import { WalletButton } from '@/components/WalletButton';
import type { DemoRole } from '@/types/launchpad';

const ROLE_LABELS: Record<DemoRole, string> = {
  visitor: 'Visitor',
  holder: 'Holder',
  creator: 'Creator',
  recipient: 'Recipient',
  operator: 'Operator',
};

const NAV_ITEMS = [
  { href: '/', label: 'Discover', icon: Compass },
  { href: '/lifecycle', label: 'Lifecycle Terminal', icon: Activity },
  { href: '/create', label: 'Create Token', icon: PlusCircle },
  { href: '/swap', label: 'Swap', icon: ArrowLeftRight },
  { href: '/policy', label: '6.5 WETH Policy', icon: Scale },
  { href: '/saved', label: 'Saved Tokens', icon: Bookmark },
  { href: '/portfolio', label: 'Portfolio', icon: Wallet },
  { href: '/creator', label: 'Creator Management', icon: Briefcase },
  { href: '/earnings', label: 'Revenue & Claims', icon: Coins },
  { href: '/releases', label: 'Token Releases', icon: Lock },
  { href: '/liquidity', label: 'Liquidity', icon: Droplets },
  { href: '/earn', label: 'Earn & Points', icon: Sparkles },
  { href: '/operator', label: 'Operator Workspace', icon: Sliders },
];

const FOOTER_ITEMS = [
  { href: '/getting-started', label: 'Getting Started', icon: BookOpen },
  { href: '/settings', label: 'Settings', icon: Settings },
  { href: '/help', label: 'Help', icon: HelpCircle },
  { href: '/policies', label: 'Policies', icon: ShieldCheck },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { role, setRole, branding } = useLaunchpad();

  return (
    <div className="min-h-screen bg-canvas text-graphite-900">
      {/* Persistent DEMO banner */}
      <div className="border-b border-accent-100 bg-accent-50 px-4 py-2 text-xs text-graphite-700">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2">
          <span>
            <strong className="font-semibold text-accent-600">DEMO Data + Optional Live Wallet</strong> — Sample
            catalog data is shown for GIWA Sepolia (chain 91342). The Scenario Selector cannot grant live wallet
            authority; use the separate <strong>Connect Wallet</strong> control for real GIWA Sepolia reads.
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-graphite-100 bg-surface px-2.5 py-0.5 text-[11px] font-medium text-graphite-700">
            <span className="h-1.5 w-1.5 rounded-full bg-accent-600" />
            Viewing as: {ROLE_LABELS[role]} (DEMO)
          </span>
        </div>
      </div>

      {/* Top header */}
      <header className="sticky top-0 z-30 border-b border-graphite-100 bg-surface/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-3">
          <Link href="/" className="flex items-center gap-3">
            <span
              className="flex h-9 w-9 items-center justify-center rounded-lg text-sm font-semibold text-white"
              style={{ backgroundColor: branding.accentHex || BRAND_CONFIG.theme.accent }}
            >
              {BRAND_CONFIG.logoMark}
            </span>
            <div>
              <div className="text-sm font-semibold tracking-tight text-graphite-900">{branding.name}</div>
              <div className="text-[11px] text-graphite-500">Foundation & Project Launchpad</div>
            </div>
          </Link>

          <div className="flex flex-wrap items-center gap-3">
            {/* DEMO scenario selector (clearly separated from live wallet) */}
            <label className="hidden items-center gap-2 rounded-lg border border-graphite-100 bg-canvas px-2.5 py-1 text-xs text-graphite-500 sm:flex">
              <span>Scenario (DEMO):</span>
              <select
                value={role}
                onChange={(e) => setRole(e.target.value as DemoRole)}
                className="bg-transparent py-0.5 text-xs font-medium text-graphite-900 focus:outline-none"
              >
                {Object.entries(ROLE_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </label>

            <div className="hidden h-6 w-px bg-graphite-100 sm:block" aria-hidden="true" />

            {/* Live GIWA Sepolia wallet connect */}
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

      <div className="mx-auto grid max-w-7xl grid-cols-1 gap-6 px-4 py-6 lg:grid-cols-[230px_1fr]">
        {/* Sidebar navigation (no community/comments/chat tabs) */}
        <aside className="space-y-6">
          <nav className="rounded-xl border border-graphite-100 bg-surface p-2">
            <div className="px-2.5 pb-1.5 pt-1 text-[10px] font-semibold uppercase tracking-wider text-graphite-500">
              Launchpad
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
            <div className="mt-4 border-t border-graphite-100 pt-2">
              <div className="px-2.5 pb-1 pt-1 text-[10px] font-semibold uppercase tracking-wider text-graphite-500">
                Guidance
              </div>
              <ul className="space-y-0.5">
                {FOOTER_ITEMS.map((item) => {
                  const active = pathname.startsWith(item.href);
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
            </div>
          </nav>

          {/* Ordinary external social links only */}
          <div className="rounded-xl border border-graphite-100 bg-surface p-3.5 text-xs">
            <div className="mb-2 font-semibold text-graphite-900">Official Links</div>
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
        </aside>

        <main className="min-w-0 space-y-6">{children}</main>
      </div>
    </div>
  );
}
