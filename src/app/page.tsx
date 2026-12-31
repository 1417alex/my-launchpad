import React from 'react';
import { DiscoverHero } from '@/components/DiscoverHero';
import { LiveLaunchesStrip } from '@/components/LiveLaunchesStrip';
import { readLaunchesFromSupabaseServer } from '@/lib/supabase-launches';

export const revalidate = 15;

export default async function DiscoverPage() {
  const initialLaunches = await readLaunchesFromSupabaseServer(5_000, { revalidate: 15 });

  return (
    <div className="space-y-5">
      <DiscoverHero />
      <LiveLaunchesStrip initialLaunches={initialLaunches} />
    </div>
  );
}
