'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Loader2 } from 'lucide-react';
import { useI18n } from '@/i18n/I18nProvider';
import { discoverGiwaLaunches, getDiscoverySnapshot } from '@/lib/discover-giwa-launches';
import { readSavedCurves } from '@/lib/launched-tokens';

export default function TerminalIndexPage() {
  const router = useRouter();
  const { t } = useI18n();
  const [empty, setEmpty] = useState(false);

  useEffect(() => {
    let cancelled = false;

    const pickActive = (list: ReadonlyArray<{ curveAddress: string; status?: number }>) => {
      return list.find((c) => c.status === 1)?.curveAddress ?? '';
    };

    (async () => {
      // 1. Instant redirect if store or localStorage already has an active curve
      const snap = getDiscoverySnapshot();
      const saved = readSavedCurves();
      const immediate = pickActive(snap.launches) || pickActive(saved);
      if (immediate) {
        router.replace(`/token/${immediate}`);
        return;
      }

      // 2. Otherwise wait for live discovery
      try {
        await discoverGiwaLaunches({ force: false });
      } catch {
        // ignore transient errors; fallback below checks whatever loaded
      }
      if (cancelled) return;
      const fresh = getDiscoverySnapshot().launches;
      const target =
        pickActive(fresh) ||
        pickActive(readSavedCurves()) ||
        fresh[0]?.curveAddress ||
        readSavedCurves()[0]?.curveAddress ||
        '';
      if (target) {
        router.replace(`/token/${target}`);
      } else {
        setEmpty(true);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [router]);

  return (
    <div className="flex min-h-[55vh] flex-col items-center justify-center gap-3 rounded-xl border border-graphite-100 bg-surface p-8 text-center">
      {!empty ? (
        <>
          <Loader2 className="h-6 w-6 animate-spin text-accent-600" />
          <p className="text-sm font-medium text-graphite-700">{t.nav.terminal}…</p>
        </>
      ) : (
        <>
          <p className="text-sm text-graphite-500">No active bonding curves found yet.</p>
          <Link
            href="/"
            className="rounded-lg bg-accent-600 px-4 py-2 text-xs font-medium text-white hover:bg-accent-500"
          >
            {t.nav.discover}
          </Link>
        </>
      )}
    </div>
  );
}
