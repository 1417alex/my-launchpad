'use client';

import React, { createContext, useContext, useEffect, useState } from 'react';
import { BRAND_CONFIG } from '@/config/brand';

export type ThemeMode = 'dark' | 'light';
export type SkyThemeId = 'violet' | 'sunset' | 'night' | 'azure' | 'sakura' | 'dawn';

export interface SkyThemeOption {
  id: SkyThemeId;
  mode: ThemeMode;
  labelEn: string;
  labelRu: string;
  swatch: string;
}

export const SKY_THEMES: ReadonlyArray<SkyThemeOption> = [
  { id: 'violet', mode: 'dark', labelEn: 'Twilight', labelRu: 'Сумерки', swatch: 'linear-gradient(135deg, #7c5cff 0%, #1e1b4b 100%)' },
  { id: 'sunset', mode: 'dark', labelEn: 'Sunset', labelRu: 'Закат', swatch: 'linear-gradient(135deg, #f97316 0%, #7e22ce 100%)' },
  { id: 'night', mode: 'dark', labelEn: 'Meteor Night', labelRu: 'Ночь', swatch: 'linear-gradient(135deg, #38bdf8 0%, #0f172a 100%)' },
  { id: 'azure', mode: 'light', labelEn: 'Azure Day', labelRu: 'День', swatch: 'linear-gradient(135deg, #38bdf8 0%, #e0f2fe 100%)' },
  { id: 'sakura', mode: 'light', labelEn: 'Sakura', labelRu: 'Сакура', swatch: 'linear-gradient(135deg, #f472b6 0%, #fef3c7 100%)' },
  { id: 'dawn', mode: 'light', labelEn: 'Mint Dawn', labelRu: 'Утро', swatch: 'linear-gradient(135deg, #34d399 0%, #bae6fd 100%)' },
];

export const THEME_STORAGE_KEY = 'liberty_theme';
export const SKY_THEME_STORAGE_KEY = 'liberty:sky-theme:v1';

function isValidSkyTheme(raw: string | null): raw is SkyThemeId {
  return (
    raw === 'violet' ||
    raw === 'sunset' ||
    raw === 'night' ||
    raw === 'azure' ||
    raw === 'sakura' ||
    raw === 'dawn'
  );
}

function getSkyOption(id: SkyThemeId): SkyThemeOption {
  return SKY_THEMES.find((t) => t.id === id) ?? SKY_THEMES[0]!;
}

function defaultSkyForMode(mode: ThemeMode): SkyThemeId {
  return mode === 'light' ? 'azure' : 'violet';
}

interface ThemeContextValue {
  theme: ThemeMode;
  skyTheme: SkyThemeId;
  setTheme: (mode: ThemeMode) => void;
  setSkyTheme: (id: SkyThemeId) => void;
  toggleTheme: () => void;
}

const initialMode: ThemeMode = BRAND_CONFIG.theme.defaultMode;
const initialSky: SkyThemeId = defaultSkyForMode(initialMode);

const ThemeContext = createContext<ThemeContextValue>({
  theme: initialMode,
  skyTheme: initialSky,
  setTheme: () => undefined,
  setSkyTheme: () => undefined,
  toggleTheme: () => undefined,
});

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setThemeState] = useState<ThemeMode>(initialMode);
  const [skyTheme, setSkyThemeState] = useState<SkyThemeId>(initialSky);

  useEffect(() => {
    let resolvedMode: ThemeMode = BRAND_CONFIG.theme.defaultMode;
    let resolvedSky: SkyThemeId = defaultSkyForMode(resolvedMode);
    try {
      const savedMode = window.localStorage.getItem(THEME_STORAGE_KEY);
      if (savedMode === 'dark' || savedMode === 'light') {
        resolvedMode = savedMode;
        resolvedSky = defaultSkyForMode(savedMode);
      }
      const savedSky = window.localStorage.getItem(SKY_THEME_STORAGE_KEY);
      if (isValidSkyTheme(savedSky)) {
        resolvedSky = savedSky;
        resolvedMode = getSkyOption(savedSky).mode;
      }
    } catch {
      // ignore storage errors
    }
    setThemeState(resolvedMode);
    setSkyThemeState(resolvedSky);
    document.documentElement.setAttribute('data-theme', resolvedMode);
    document.documentElement.setAttribute('data-sky', resolvedSky);
  }, []);

  const setSkyTheme = (id: SkyThemeId) => {
    const opt = getSkyOption(id);
    setSkyThemeState(opt.id);
    setThemeState(opt.mode);
    document.documentElement.setAttribute('data-theme', opt.mode);
    document.documentElement.setAttribute('data-sky', opt.id);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, opt.mode);
      window.localStorage.setItem(SKY_THEME_STORAGE_KEY, opt.id);
    } catch {
      // ignore storage errors
    }
  };

  const setTheme = (mode: ThemeMode) => {
    const currentOpt = getSkyOption(skyTheme);
    const nextSky = currentOpt.mode === mode ? skyTheme : defaultSkyForMode(mode);
    setSkyTheme(nextSky);
  };

  const toggleTheme = () => {
    setTheme(theme === 'dark' ? 'light' : 'dark');
  };

  return (
    <ThemeContext.Provider value={{ theme, skyTheme, setTheme, setSkyTheme, toggleTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}
