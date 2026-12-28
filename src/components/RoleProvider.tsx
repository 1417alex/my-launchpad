'use client';

import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { BRAND_CONFIG } from '@/config/brand';
import { DEFAULT_PROPOSAL } from '@/lib/demo-data';
import type { BrandingOverrides, DemoRole, GraduationProposal, StorageProviderKey } from '@/types/launchpad';

interface LaunchpadContextValue {
  role: DemoRole;
  setRole: (role: DemoRole) => void;
  savedSlugs: string[];
  toggleSaveToken: (slug: string) => void;
  branding: BrandingOverrides;
  updateBranding: (next: BrandingOverrides) => Promise<void>;
  proposal: GraduationProposal;
  updateProposal: (next: GraduationProposal) => Promise<void>;
  activeStorageProvider: StorageProviderKey;
  setActiveStorageProvider: (key: StorageProviderKey) => Promise<void>;
  hydrated: boolean;
}

const LaunchpadContext = createContext<LaunchpadContextValue | null>(null);

export function RoleProvider({ children }: { children: React.ReactNode }) {
  const [role, setRole] = useState<DemoRole>('visitor');
  const [savedSlugs, setSavedSlugs] = useState<string[]>(['northwind-credit']);
  const [branding, setBranding] = useState<BrandingOverrides>({
    name: BRAND_CONFIG.name,
    tagline: BRAND_CONFIG.tagline,
    accentHex: BRAND_CONFIG.theme.accent,
  });
  const [proposal, setProposal] = useState<GraduationProposal>(DEFAULT_PROPOSAL);
  const [activeStorageProvider, setStorageLocal] = useState<StorageProviderKey>('local_demo');
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    fetch('/api/store')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data) {
          if (Array.isArray(data.savedTokenSlugs)) setSavedSlugs(data.savedTokenSlugs);
          if (data.branding) setBranding(data.branding);
          if (data.proposal) setProposal(data.proposal);
          if (data.activeStorageProvider) setStorageLocal(data.activeStorageProvider);
        }
      })
      .catch(() => {})
      .finally(() => setHydrated(true));
  }, []);

  const persistPatch = useCallback(async (patch: Record<string, unknown>) => {
    await fetch('/api/store', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    }).catch(() => {});
  }, []);

  const toggleSaveToken = useCallback(
    (slug: string) => {
      setSavedSlugs((prev) => {
        const next = prev.includes(slug) ? prev.filter((s) => s !== slug) : [...prev, slug];
        void persistPatch({ savedTokenSlugs: next });
        return next;
      });
    },
    [persistPatch],
  );

  const updateBranding = useCallback(
    async (next: BrandingOverrides) => {
      setBranding(next);
      await persistPatch({ branding: next });
    },
    [persistPatch],
  );

  const updateProposal = useCallback(
    async (next: GraduationProposal) => {
      setProposal(next);
      await persistPatch({ proposal: next });
    },
    [persistPatch],
  );

  const setActiveStorageProvider = useCallback(
    async (key: StorageProviderKey) => {
      setStorageLocal(key);
      await persistPatch({ activeStorageProvider: key });
    },
    [persistPatch],
  );

  return (
    <LaunchpadContext.Provider
      value={{
        role,
        setRole,
        savedSlugs,
        toggleSaveToken,
        branding,
        updateBranding,
        proposal,
        updateProposal,
        activeStorageProvider,
        setActiveStorageProvider,
        hydrated,
      }}
    >
      {children}
    </LaunchpadContext.Provider>
  );
}

export function useLaunchpad() {
  const ctx = useContext(LaunchpadContext);
  if (!ctx) {
    throw new Error('useLaunchpad must be used inside RoleProvider');
  }
  return ctx;
}
