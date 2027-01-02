'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Moon, Sun } from 'lucide-react';
import { SKY_THEMES, useTheme, type SkyThemeOption } from '@/components/ThemeProvider';
import { useI18n } from '@/i18n/I18nProvider';

export function ThemeSwitcher() {
  const { theme, skyTheme, setSkyTheme } = useTheme();
  const { locale, t } = useI18n();
  const isRu = locale === 'ru';
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const activeOpt = SKY_THEMES.find((o) => o.id === skyTheme) ?? SKY_THEMES[0]!;
  const darkThemes = SKY_THEMES.filter((o) => o.mode === 'dark');
  const lightThemes = SKY_THEMES.filter((o) => o.mode === 'light');

  const renderRow = (opt: SkyThemeOption) => {
    const active = opt.id === skyTheme;
    return (
      <button
        key={opt.id}
        type="button"
        onClick={() => {
          setSkyTheme(opt.id);
          setOpen(false);
        }}
        className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium transition ${
          active
            ? 'bg-accent-50 text-accent-600'
            : 'text-graphite-700 hover:bg-canvas hover:text-graphite-900'
        }`}
      >
        <span className="flex min-w-0 items-center gap-2">
          <span
            className="h-3.5 w-3.5 shrink-0 rounded-full ring-1 ring-black/15"
            style={{ background: opt.swatch }}
          />
          <span className="truncate">{isRu ? opt.labelRu : opt.labelEn}</span>
        </span>
        {active && <Check className="h-3.5 w-3.5 shrink-0" />}
      </button>
    );
  };

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-haspopup="menu"
        aria-expanded={open}
        title={isRu ? 'Выбрать тему' : 'Choose theme'}
        className="inline-flex items-center gap-1.5 rounded-lg border border-graphite-100 bg-canvas px-2.5 py-2 text-xs font-medium text-graphite-700 transition hover:border-accent-600 hover:text-accent-600 sm:px-3 sm:text-sm"
      >
        <span
          className="h-3.5 w-3.5 shrink-0 rounded-full ring-1 ring-black/15"
          style={{ background: activeOpt.swatch }}
        />
        {theme === 'dark' ? <Moon className="h-3.5 w-3.5 shrink-0" /> : <Sun className="h-3.5 w-3.5 shrink-0" />}
        <span className="hidden sm:inline">{isRu ? activeOpt.labelRu : activeOpt.labelEn}</span>
        <ChevronDown className={`h-3.5 w-3.5 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 top-full z-50 mt-2 w-48 space-y-2 rounded-xl border border-graphite-100 bg-surface p-2 shadow-xl shadow-black/25 backdrop-blur-md"
        >
          <div className="space-y-0.5">
            <div className="px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-graphite-500">
              {t.header.darkMode}
            </div>
            {darkThemes.map(renderRow)}
          </div>
          <div className="border-t border-graphite-100 pt-2">
            <div className="px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-graphite-500">
              {t.header.lightMode}
            </div>
            <div className="mt-0.5 space-y-0.5">{lightThemes.map(renderRow)}</div>
          </div>
        </div>
      )}
    </div>
  );
}
