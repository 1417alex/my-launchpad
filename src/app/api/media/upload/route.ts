import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { validateUploadedImage } from '@/lib/media-validation';
import { readStore, saveMediaAndMetadata, writeStore } from '@/lib/persistence';
import type { DraftToken, MediaAssetMetadata } from '@/types/launchpad';

export const dynamic = 'force-dynamic';

/**
 * Uploads and validates a token image server-side (bytes, MIME, magic bytes,
 * dimensions; SVG/HTML blocked), saves the image locally, and then persists
 * the separate token JSON metadata referencing that exact image.
 */
export async function POST(request: Request) {
  try {
    const formData = await request.formData();
    const file = formData.get('file');
    if (!(file instanceof File)) {
      return NextResponse.json({ error: 'No image file provided.' }, { status: 400 });
    }

    const tokenName = String(formData.get('tokenName') || 'Untitled Token').trim().slice(0, 80);
    const tokenSymbol = String(formData.get('tokenSymbol') || 'TKN').trim().toUpperCase().slice(0, 12);
    const description = String(formData.get('description') || '').trim().slice(0, 500);
    const decimals = Number(formData.get('decimals') || 18);
    const totalSupply = String(formData.get('totalSupply') || '1000000').trim().slice(0, 40);
    const externalUrl = String(formData.get('externalUrl') || '').trim().slice(0, 200);

    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    const validation = validateUploadedImage(buffer, file.type, file.name);
    if (!validation.ok || !validation.mimeType || !validation.extension) {
      return NextResponse.json({ error: validation.error || 'Image validation failed.' }, { status: 400 });
    }

    const id = crypto.randomUUID().slice(0, 12);
    const imageFilename = `token-${id}.${validation.extension}`;
    const metadataFilename = `token-${id}.json`;
    const createdAt = new Date().toISOString();

    const metadata: MediaAssetMetadata = {
      id,
      tokenName,
      tokenSymbol,
      description,
      imageFilename,
      imageUrl: `/api/media/${imageFilename}`,
      mimeType: validation.mimeType,
      bytes: validation.bytes ?? buffer.length,
      width: validation.width ?? 0,
      height: validation.height ?? 0,
      provider: 'local_demo',
      createdAt,
      metadataFilename,
      metadataUrl: `/api/media/${metadataFilename}`,
    };

    saveMediaAndMetadata(buffer, imageFilename, metadata);

    const store = readStore();
    const draft: DraftToken = {
      id,
      name: tokenName,
      symbol: tokenSymbol,
      description,
      decimals: Number.isFinite(decimals) ? decimals : 18,
      totalSupply,
      externalUrl,
      media: metadata,
      status: 'metadata_persisted',
      updatedAt: createdAt,
    };
    writeStore({
      ...store,
      drafts: [draft, ...store.drafts].slice(0, 50),
    });

    return NextResponse.json({
      ok: true,
      media: metadata,
      draft,
      message: 'Image verified and saved locally. Separate token JSON metadata persisted referencing this image.',
    });
  } catch {
    return NextResponse.json({ error: 'Upload failed on server.' }, { status: 500 });
  }
}
