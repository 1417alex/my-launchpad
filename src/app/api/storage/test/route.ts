import { NextResponse } from 'next/server';
import { z } from 'zod';
import {
  getStorageAdapter,
  listStorageProviderSummaries,
  resolveActiveStorageProvider,
} from '@/lib/storage-adapters';

export const dynamic = 'force-dynamic';

const TestBodySchema = z.object({
  provider: z.enum(['local_demo', 'cloudinary', 'supabase', 'pinata']),
});

export async function GET() {
  return NextResponse.json({
    activeProvider: resolveActiveStorageProvider(),
    providers: listStorageProviderSummaries(),
  });
}

export async function POST(request: Request) {
  try {
    const json = await request.json();
    const parsed = TestBodySchema.safeParse(json);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid storage provider key' }, { status: 400 });
    }
    const adapter = getStorageAdapter(parsed.data.provider);
    const result = await adapter.testConnection();
    return NextResponse.json(result);
  } catch {
    return NextResponse.json({ error: 'Could not run storage connection test' }, { status: 500 });
  }
}
