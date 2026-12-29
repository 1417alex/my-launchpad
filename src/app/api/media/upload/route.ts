import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { validateUploadedImage } from '@/lib/media-validation';
import { normalizeTwitterHandle } from '@/lib/social';
import { readStore, saveMediaAndMetadata, writeStore } from '@/lib/persistence';
import {
  isCloudinaryConfigured,
  resolveActiveStorageProvider,
  uploadImageToCloudinary,
  uploadJsonMetadataToCloudinary,
} from '@/lib/storage-adapters';
import type { DraftToken, MediaAssetMetadata } from '@/types/launchpad';

export const dynamic = 'force-dynamic';

/**
 * Uploads and validates a token image server-side (bytes, MIME, magic bytes,
 * dimensions; SVG/HTML blocked), computes SHA-256 digest, persists to
 * Cloudinary (when active & configured) or local `.local-data/`, and returns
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
    const rawTwitter = String(formData.get('twitterHandle') || '').trim().slice(0, 80);
    const twitterHandle = normalizeTwitterHandle(rawTwitter);

    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    const validation = validateUploadedImage(buffer, file.type, file.name);
    if (!validation.ok || !validation.mimeType || !validation.extension) {
      return NextResponse.json({ error: validation.error || 'Image validation failed.' }, { status: 400 });
    }

    const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
    const id = crypto.randomUUID().slice(0, 12);
    const imageFilename = `token-${id}.${validation.extension}`;
    const metadataFilename = `token-${id}.json`;
    const createdAt = new Date().toISOString();
    const safeDecimals = Number.isFinite(decimals) ? decimals : 18;

    const provider = resolveActiveStorageProvider();

    // Path 1: Real server-side Cloudinary upload
    if (provider === 'cloudinary' && isCloudinaryConfigured()) {
      let cloudImage;
      try {
        cloudImage = await uploadImageToCloudinary({
          buffer,
          mimeType: validation.mimeType,
          filename: imageFilename,
          publicId: `token-${id}`,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Cloudinary image upload failed.';
        return NextResponse.json({ error: msg }, { status: 502 });
      }

      const tokenJson: Record<string, unknown> = {
        name: tokenName,
        symbol: tokenSymbol,
        description,
        decimals: safeDecimals,
        totalSupply,
        external_url: externalUrl || undefined,
        twitter_handle: twitterHandle || undefined,
        image: cloudImage.secureUrl,
        image_meta: {
          public_id: cloudImage.publicId,
          filename: imageFilename,
          mimeType: validation.mimeType,
          bytes: cloudImage.bytes,
          sha256,
          width: cloudImage.width || validation.width || 0,
          height: cloudImage.height || validation.height || 0,
          provider: 'cloudinary',
        },
        createdAt,
        stage: 'cloudinary_persisted',
      };

      let metadataUrl = '';
      let metadataNote: string | undefined;
      try {
        const cloudMeta = await uploadJsonMetadataToCloudinary({
          jsonObject: tokenJson,
          publicId: metadataFilename,
        });
        metadataUrl = cloudMeta.secureUrl;
      } catch {
        // Gracefully handle read-only/serverless environments when raw upload is restricted
        metadataUrl = `data:application/json;base64,${Buffer.from(JSON.stringify(tokenJson), 'utf8').toString('base64')}`;
        metadataNote =
          'Image uploaded to Cloudinary. Raw JSON upload was unavailable, so validated token JSON is returned inline (no database attached).';
      }

      const metadata: MediaAssetMetadata = {
        id,
        tokenName,
        tokenSymbol,
        description,
        imageFilename,
        imageUrl: cloudImage.secureUrl,
        publicId: cloudImage.publicId,
        sha256,
        mimeType: validation.mimeType,
        bytes: cloudImage.bytes,
        width: cloudImage.width || validation.width || 0,
        height: cloudImage.height || validation.height || 0,
        provider: 'cloudinary',
        createdAt,
        metadataFilename,
        metadataUrl,
        metadataNote,
      };

      const draft: DraftToken = {
        id,
        name: tokenName,
        symbol: tokenSymbol,
        description,
        decimals: safeDecimals,
        totalSupply,
        externalUrl,
        ...(twitterHandle ? { twitterHandle } : {}),
        media: metadata,
        status: 'metadata_persisted',
        updatedAt: createdAt,
      } as DraftToken;

      // Best-effort local draft persistence (skip cleanly on read-only Vercel filesystem / EROFS)
      try {
        const store = readStore();
        writeStore({
          ...store,
          drafts: [draft, ...store.drafts].slice(0, 50),
        });
      } catch {
        // Serverless read-only filesystem — Cloudinary holds the uploaded asset.
      }

      return NextResponse.json({
        ok: true,
        provider: 'cloudinary',
        media: metadata,
        tokenJson,
        draft,
        message: metadataNote
          ? metadataNote
          : 'Image and separate token JSON metadata uploaded to Cloudinary.',
      });
    }

    // Path 2: Local demo fallback (`.local-data/media/` and `.local-data/metadata/`)
    const metadata: MediaAssetMetadata = {
      id,
      tokenName,
      tokenSymbol,
      description,
      imageFilename,
      imageUrl: `/api/media/${imageFilename}`,
      sha256,
      mimeType: validation.mimeType,
      bytes: validation.bytes ?? buffer.length,
      width: validation.width ?? 0,
      height: validation.height ?? 0,
      provider: 'local_demo',
      createdAt,
      metadataFilename,
      metadataUrl: `/api/media/${metadataFilename}`,
    };

    try {
      saveMediaAndMetadata(buffer, imageFilename, metadata);
      const store = readStore();
      const draft: DraftToken = {
        id,
        name: tokenName,
        symbol: tokenSymbol,
        description,
        decimals: safeDecimals,
        totalSupply,
        externalUrl,
        ...(twitterHandle ? { twitterHandle } : {}),
        media: metadata,
        status: 'metadata_persisted',
        updatedAt: createdAt,
      } as DraftToken;
      writeStore({
        ...store,
        drafts: [draft, ...store.drafts].slice(0, 50),
      });

      return NextResponse.json({
        ok: true,
        provider: 'local_demo',
        media: metadata,
        draft,
        message: 'Image verified and saved locally. Separate token JSON metadata persisted referencing this image.',
      });
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === 'EROFS' || code === 'EACCES') {
        return NextResponse.json(
          {
            error:
              'Local disk is read-only in this deployment. Configure STORAGE_PROVIDER=cloudinary and the Cloudinary environment variables to persist uploads.',
          },
          { status: 503 },
        );
      }
      throw err;
    }
  } catch {
    return NextResponse.json({ error: 'Upload failed on server.' }, { status: 500 });
  }
}
