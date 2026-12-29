'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { DICTIONARIES } from '@/i18n/dictionaries';
import { LOCALE_OPTIONS, type Locale, type TranslationDict } from '@/i18n/types';

interface I18nContextValue {
  locale: Locale;
  setLocale: (next: Locale) => void;
  dir: 'ltr' | 'rtl';
  isRtl: boolean;
  t: TranslationDict;
}

const LOCALE_STORAGE_KEY = 'liberty_locale';

const I18nContext = createContext<I18nContextValue>({
  locale: 'en',
  setLocale: () => undefined,
  dir: 'ltr',
  isRtl: false,
  t: DICTIONARIES.en,
});

function isValidLocale(val: string | null): val is Locale {
  return LOCALE_OPTIONS.some((opt) => opt.code === val);
}

export function I18nProvider({ children }: { children: React.ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>('en');

  useEffect(() => {
    let resolved: Locale = 'en';
    try {
      const saved = window.localStorage.getItem(LOCALE_STORAGE_KEY);
      if (isValidLocale(saved)) {
        resolved = saved;
      }
    } catch {
      // ignore storage errors
    }
    setLocaleState(resolved);
    const dir = resolved === 'ar' ? 'rtl' : 'ltr';
    document.documentElement.lang = resolved;
    document.documentElement.dir = dir;
  }, []);

  const setLocale = useCallback((next: Locale) => {
    setLocaleState(next);
    const dir = next === 'ar' ? 'rtl' : 'ltr';
    document.documentElement.lang = next;
    document.documentElement.dir = dir;
    try {
      window.localStorage.setItem(LOCALE_STORAGE_KEY, next);
    } catch {
      // ignore storage errors
    }
  }, []);

  const dir: 'ltr' | 'rtl' = locale === 'ar' ? 'rtl' : 'ltr';

  const value = useMemo<I18nContextValue>(
    () => ({
      locale,
      setLocale,
      dir,
      isRtl: dir === 'rtl',
      t: DICTIONARIES[locale],
    }),
    [locale, setLocale, dir],
  );

  return (
    <I18nContext.Provider value={value}>
      {children}
    </I18nContext.Provider>
  );
}

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}
