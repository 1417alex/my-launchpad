import { NextResponse } from 'next/server';
import { z } from 'zod';
import { readStore, writeStore } from '@/lib/persistence';
import type { PersistedStore } from '@/types/launchpad';

export const dynamic = 'force-dynamic';

const PatchSchema = z.object({
  savedTokenSlugs: z.array(z.string().min(1).max(80)).optional(),
  activeStorageProvider: z.enum(['local_demo', 'cloudinary', 'supabase', 'pinata']).optional(),
  branding: z
    .object({
      name: z.string().min(1).max(60),
      tagline: z.string().min(1).max(160),
      accentHex: z.string().regex(/^#[0-9a-fA-F]{6}$/),
    })
    .optional(),
  proposal: z
    .object({
      netQuoteReserveWeth: z.number().positive().max(10000),
      tokenDecimals: z.number().int().min(6).max(18),
      totalSupply: z.string().min(1).max(40),
      curveSalePercent: z.number().min(1).max(99),
      destinationPoolPercent: z.number().min(1).max(99),
      liquidityReserveWeth: z.number().positive().max(10000),
      tradingFeeBps: z.number().int().min(0).max(500),
      protocolShareBps: z.number().int().min(0).max(500),
      creatorShareBps: z.number().int().min(0).max(500),
      partnerShareBps: z.number().int().min(0).max(500),
      partnerFeeWallet: z.string().max(100),
      partnerLpWallet: z.string().max(100),
      leftoverReceiverWallet: z.string().max(100),
      configOwnerWallet: z.string().max(100),
      lpLockDays: z.number().int().min(0).max(3650),
      ownerConfirmedReserveCheck: z.boolean(),
      ownerConfirmedBaseTokenCheck: z.boolean(),
    })
    .optional(),
});

export async function GET() {
  const store = readStore();
  return NextResponse.json(store);
}

export async function PATCH(request: Request) {
  try {
    const json = await request.json();
    const parsed = PatchSchema.safeParse(json);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid store update payload', details: parsed.error.flatten() },
        { status: 400 },
      );
    }

    const current = readStore();
    const next: PersistedStore = {
      ...current,
      savedTokenSlugs: parsed.data.savedTokenSlugs ?? current.savedTokenSlugs,
      activeStorageProvider: parsed.data.activeStorageProvider ?? current.activeStorageProvider,
      branding: parsed.data.branding ?? current.branding,
      proposal: parsed.data.proposal
        ? { ...current.proposal, ...parsed.data.proposal, updatedAt: new Date().toISOString() }
        : current.proposal,
    };

    const saved = writeStore(next);
    return NextResponse.json(saved);
  } catch {
    return NextResponse.json({ error: 'Could not update local store' }, { status: 500 });
  }
}
