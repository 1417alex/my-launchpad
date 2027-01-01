import React from 'react';
import { readLaunchesFromSupabaseServer } from '@/lib/supabase-launches';
import { LiquidityClient } from './LiquidityClient';

export const revalidate = 15;

export default async function LiquidityPage() {
  const initialLaunches = await readLaunchesFromSupabaseServer(5_000, { revalidate: 15 });

  return <LiquidityClient initialLaunches={initialLaunches} />;
}
