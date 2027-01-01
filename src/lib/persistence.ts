import fs from 'node:fs';
import path from 'node:path';
import { BRAND_CONFIG } from '@/config/brand';
import { DEFAULT_PROPOSAL } from '@/lib/demo-data';
import type { MediaAssetMetadata, PersistedStore } from '@/types/launchpad';

const IS_READONLY_FS =
  Boolean(process.env.VERCEL) || process.cwd().startsWith('/var/task');
const DATA_ROOT = IS_READONLY_FS
  ? path.join('/tmp', '.local-data')
  : path.join(process.cwd(), '.local-data');
const STORE_PATH = path.join(DATA_ROOT, 'store.json');
const MEDIA_DIR = path.join(DATA_ROOT, 'media');
const METADATA_DIR = path.join(DATA_ROOT, 'metadata');
const HEARTBEAT_PATH = path.join(DATA_ROOT, 'worker-heartbeat.json');

export function getLocalDataPaths() {
  return { DATA_ROOT, STORE_PATH, MEDIA_DIR, METADATA_DIR, HEARTBEAT_PATH };
}

export function ensureLocalDirectories(): void {
  try {
    fs.mkdirSync(MEDIA_DIR, { recursive: true });
    fs.mkdirSync(METADATA_DIR, { recursive: true });
  } catch (err) {
    const code = (err as { code?: string })?.code;
    if (code === 'EROFS' || code === 'EACCES') {
      return;
    }
    throw err;
  }
}

export function getDefaultStore(): PersistedStore {
  return {
    version: 1,
    savedTokenSlugs: ['northwind-credit'],
    drafts: [],
    proposal: DEFAULT_PROPOSAL,
    branding: {
      name: BRAND_CONFIG.name,
      tagline: BRAND_CONFIG.tagline,
      accentHex: BRAND_CONFIG.theme.accent,
    },
    activeStorageProvider: 'local_demo',
    updatedAt: new Date().toISOString(),
  };
}

export function readStore(): PersistedStore {
  ensureLocalDirectories();
  if (!fs.existsSync(STORE_PATH)) {
    const initial = getDefaultStore();
    try {
      writeStore(initial);
    } catch {
      // Non-fatal on ephemeral/read-only serverless filesystems
    }
    return initial;
  }
  try {
    const raw = fs.readFileSync(STORE_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Partial<PersistedStore>;
    const defaults = getDefaultStore();
    return {
      ...defaults,
      ...parsed,
      proposal: { ...defaults.proposal, ...(parsed.proposal ?? {}) },
      branding: { ...defaults.branding, ...(parsed.branding ?? {}) },
      savedTokenSlugs: Array.isArray(parsed.savedTokenSlugs) ? parsed.savedTokenSlugs : defaults.savedTokenSlugs,
      drafts: Array.isArray(parsed.drafts) ? parsed.drafts : defaults.drafts,
    };
  } catch {
    return getDefaultStore();
  }
}

export function writeStore(store: PersistedStore): PersistedStore {
  ensureLocalDirectories();
  const next: PersistedStore = {
    ...store,
    updatedAt: new Date().toISOString(),
  };
  const tmpPath = `${STORE_PATH}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(next, null, 2), 'utf8');
  fs.renameSync(tmpPath, STORE_PATH);
  return next;
}

export function saveMediaAndMetadata(
  imageBuffer: Buffer,
  imageFilename: string,
  metadata: MediaAssetMetadata,
): { imagePath: string; metadataPath: string } {
  ensureLocalDirectories();
  const safeImageName = path.basename(imageFilename);
  const safeMetaName = path.basename(metadata.metadataFilename);

  const imagePath = path.join(MEDIA_DIR, safeImageName);
  const metadataPath = path.join(METADATA_DIR, safeMetaName);

  // Step 1: persist final image bytes atomically
  const tmpImg = `${imagePath}.tmp`;
  fs.writeFileSync(tmpImg, imageBuffer);
  fs.renameSync(tmpImg, imagePath);

  // Step 2: persist separate token JSON metadata referencing that exact image
  const tokenJson = {
    name: metadata.tokenName,
    symbol: metadata.tokenSymbol,
    description: metadata.description,
    image: metadata.imageUrl,
    image_meta: {
      filename: safeImageName,
      mimeType: metadata.mimeType,
      bytes: metadata.bytes,
      width: metadata.width,
      height: metadata.height,
      provider: metadata.provider,
    },
    createdAt: metadata.createdAt,
    stage: 'local_demo_metadata',
  };
  const tmpMeta = `${metadataPath}.tmp`;
  fs.writeFileSync(tmpMeta, JSON.stringify(tokenJson, null, 2), 'utf8');
  fs.renameSync(tmpMeta, metadataPath);

  return { imagePath, metadataPath };
}
