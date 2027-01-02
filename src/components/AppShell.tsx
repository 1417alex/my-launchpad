'use client';

import React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  ArrowLeftRight,
  Terminal,
  AtSign,
  Blocks,
  BookOpen,
  Coins,
  Compass,
  Droplets,
  ExternalLink,
  FileText,
  Globe,
  Layers,
  MessageSquare,
  Moon,
  PlusCircle,
  Send,
  Sun,
  type LucideIcon,
} from 'lucide-react';
import { BRAND_CONFIG } from '@/config/brand';
import { useLaunchpad } from '@/components/RoleProvider';
import { useTheme } from '@/components/ThemeProvider';
import { LiveTickerStrip } from '@/components/LiveTickerStrip';
import { LibertyMascot } from '@/components/LibertyMascot';
import { WalletButton } from '@/components/WalletButton';
import { useI18n } from '@/i18n/I18nProvider';
import { LOCALE_OPTIONS, type Locale } from '@/i18n/types';

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { branding } = useLaunchpad();
  const { theme, toggleTheme } = useTheme();
  const { locale, setLocale, t } = useI18n();

  const displayName =
    branding.name && branding.name !== 'My Launchpad' ? branding.name : BRAND_CONFIG.name;

  const navItems = [
    { href: '/', label: t.nav.discover, icon: Compass },
    { href: '/create', label: t.nav.create, icon: PlusCircle },
    { href: '/terminal', label: t.nav.terminal, icon: Terminal },
    { href: '/swap', label: t.nav.swap, icon: ArrowLeftRight },
    { href: '/liquidity', label: t.nav.liquidity, icon: Droplets },
    { href: '/staking', label: t.nav.staking, icon: Layers },
    { href: '/earnings', label: t.nav.claims, icon: Coins },
    { href: '/docs', label: t.nav.docs, icon: BookOpen },
  ];

  interface SidebarLink {
    label: string;
    href: string;
    icon: LucideIcon;
  }

  const rawSocialItems: (SidebarLink | null)[] = [
    BRAND_CONFIG.twitterUrl ? { label: 'X / Twitter', href: BRAND_CONFIG.twitterUrl, icon: AtSign } : null,
    BRAND_CONFIG.telegramUrl ? { label: 'Telegram', href: BRAND_CONFIG.telegramUrl, icon: Send } : null,
    BRAND_CONFIG.discordUrl ? { label: 'Discord', href: BRAND_CONFIG.discordUrl, icon: MessageSquare } : null,
    BRAND_CONFIG.websiteUrl ? { label: 'Website', href: BRAND_CONFIG.websiteUrl, icon: Globe } : null,
    BRAND_CONFIG.docsUrl ? { label: 'Docs', href: BRAND_CONFIG.docsUrl, icon: FileText } : null,
    { label: 'Explorer', href: 'https://sepolia-explorer.giwa.io', icon: Blocks },
  ];
  const socialItems = rawSocialItems.filter((x): x is SidebarLink => x !== null);

  return (
    <div className="liberty-app-shell flex min-h-screen flex-col bg-canvas text-graphite-900">
      {/* Sleek trading-terminal top header */}
      <header className="sticky top-0 z-30 border-b border-graphite-100 bg-surface/90 backdrop-blur-md">
        <div className="mx-auto flex w-full max-w-[1920px] flex-wrap items-center justify-between gap-3 px-4 py-3 lg:px-6">
          <Link href="/" className="flex items-center gap-3.5">
            <img
              src={BRAND_CONFIG.logoSrc}
              alt={BRAND_CONFIG.logoAlt}
              className="h-10 w-10 rounded-xl bg-white object-cover ring-1 ring-graphite-100"
            />
            <div>
              <div className="text-base font-semibold tracking-tight text-graphite-900">{displayName}</div>
              <div dir="ltr" className="text-xs text-graphite-500">
                {t.header.network}
              </div>
            </div>
          </Link>

          <div className="flex flex-wrap items-center gap-2.5">
            {/* Language switcher */}
            <label className="inline-flex items-center gap-2 rounded-lg border border-graphite-100 bg-canvas px-2.5 py-2 text-xs sm:text-sm text-graphite-700">
              <Globe className="h-4 w-4 shrink-0 text-graphite-500" />
              <select
                aria-label={t.header.language}
                value={locale}
                onChange={(e) => setLocale(e.target.value as Locale)}
                className="bg-transparent text-xs sm:text-sm font-medium text-graphite-900 focus:outline-none"
              >
                {LOCALE_OPTIONS.map((opt) => (
                  <option key={opt.code} value={opt.code} className="bg-surface text-graphite-900">
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>

            {/* Light / Dark theme toggle */}
            <button
              type="button"
              onClick={toggleTheme}
              title={theme === 'dark' ? t.header.lightMode : t.header.darkMode}
              className="inline-flex items-center gap-1.5 rounded-lg border border-graphite-100 bg-canvas px-3 py-2 text-xs sm:text-sm font-medium text-graphite-700 transition hover:border-accent-600 hover:text-accent-600"
            >
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
              <span className="hidden sm:inline">
                {theme === 'dark' ? t.header.lightMode : t.header.darkMode}
              </span>
            </button>

            <WalletButton />

            <Link
              href="/create"
              className="rounded-lg bg-accent-600 px-4 py-2 text-xs sm:text-sm font-medium text-white transition hover:bg-accent-500"
            >
              {t.header.createToken}
            </Link>
          </div>
        </div>
      </header>

      {/* Live scrolling ticker strip */}
      <LiveTickerStrip />

      <div className="mx-auto grid w-full max-w-[1920px] flex-1 grid-cols-1 gap-6 px-4 py-6 lg:grid-cols-[244px_minmax(0,1fr)] lg:px-6 xl:gap-6">
        {/* Focused trading-terminal sidebar */}
        <aside className="space-y-4">
          <nav className="rounded-xl border border-graphite-100 bg-surface p-3">
            <div className="px-3 pb-2 pt-1 text-[11px] font-semibold uppercase tracking-wider text-graphite-500">
              {t.nav.sectionTitle}
            </div>
            <ul className="space-y-1">
              {navItems.map((item) => {
                const active = item.href === '/' ? pathname === '/' : pathname.startsWith(item.href);
                const Icon = item.icon;
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      className={`flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition ${
                        active
                          ? 'bg-accent-50 text-accent-600 ring-1 ring-accent-100'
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

          {socialItems.length > 0 && (
            <div className="rounded-xl border border-graphite-100 bg-surface p-3">
              <div className="px-3 pb-2 pt-1 text-[11px] font-semibold uppercase tracking-wider text-graphite-500">
                {t.nav.linksTitle}
              </div>
              <ul className="space-y-1">
                {socialItems.map((link) => {
                  const Icon = link.icon;
                  return (
                    <li key={link.label}>
                      <a
                        href={link.href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center justify-between gap-2 rounded-lg px-3 py-2 text-sm font-medium text-graphite-700 transition-colors hover:bg-canvas hover:text-graphite-900"
                      >
                        <span className="flex min-w-0 items-center gap-3">
                          <Icon className="h-4 w-4 shrink-0 text-graphite-500" />
                          <span className="truncate">{link.label}</span>
                        </span>
                        <ExternalLink className="h-3.5 w-3.5 shrink-0 text-graphite-400" />
                      </a>
                    </li>
                  );
                })}
              </ul>
              {BRAND_CONFIG.twitterUrl && (
                <div className="mt-2 border-t border-graphite-100 pt-2">
                  <a
                    href={BRAND_CONFIG.twitterUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-[11px] font-medium text-graphite-500 transition-colors hover:bg-canvas hover:text-accent-600"
                  >
                    <span className="truncate">{t.nav.creatorCredit}</span>
                  </a>
                </div>
              )}
            </div>
          )}

          <LibertyMascot />
        </aside>

        <main className="min-w-0 space-y-6">{children}</main>
      </div>

      {/* Compact white-label footer */}
      <footer className="border-t border-graphite-100 bg-surface/60">
        <div className="mx-auto flex w-full max-w-[1920px] flex-wrap items-center justify-between gap-3 px-4 py-5 text-xs text-graphite-500 lg:px-6">
          <span>
            <strong className="text-graphite-700">{displayName}</strong> · {t.header.footerTag}
          </span>
          <div className="flex flex-wrap items-center gap-3">
            {BRAND_CONFIG.twitterUrl && (
              <a
                href={BRAND_CONFIG.twitterUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="hover:text-accent-600"
              >
                {t.nav.creatorXLabel}
              </a>
            )}
            <Link href="/docs" className="hover:text-accent-600">
              {t.nav.docs}
            </Link>
            <a
              href="https://sepolia-explorer.giwa.io"
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-accent-600"
            >
              GIWA Explorer
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
