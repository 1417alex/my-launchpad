/**
 * Pure, runtime-agnostic helpers for decoding ABI-encoded LaunchCreated metadataURI
 * strings and resolving token image URLs (direct image, IPFS, data: URI, or JSON metadata).
 * Safe for both Node.js API routes and browser client components (zero browser globals).
 */

const IMAGE_EXT_RE = /\.(?:png|jpe?g|gif|webp|svg|avif)(?:[?#].*)?$/i;
const MAX_URI_CACHE_SIZE = 500;
const DEFAULT_FETCH_TIMEOUT_MS = 2_500;

const resolvedImageCache = new Map<string, string | null>();

function cacheSet(key: string, value: string | null): void {
  if (resolvedImageCache.size >= MAX_URI_CACHE_SIZE) {
    const firstKey = resolvedImageCache.keys().next().value;
    if (firstKey !== undefined) {
      resolvedImageCache.delete(firstKey);
    }
  }
  resolvedImageCache.set(key, value);
}

/**
 * Safely decodes a dynamic ABI-encoded `string` from event log `data` hex.
 * `wordIndex` is the 0-based index of the 32-byte word holding the byte offset.
 * For Ammora LaunchCreated(configId, configHash, protocolVersion, metadataURI),
 * `wordIndex` is `3`.
 */
export function decodeAbiStringFromData(dataHex: string, wordIndex: number): string | undefined {
  if (!dataHex || !dataHex.startsWith('0x')) return undefined;
  const body = dataHex.slice(2);
  if (body.length < (wordIndex + 1) * 64) return undefined;

  const offsetHex = body.slice(wordIndex * 64, (wordIndex + 1) * 64);
  if (!/^[0-9a-fA-F]{64}$/.test(offsetHex)) return undefined;

  let byteOffset: number;
  try {
    const offsetBig = BigInt(`0x${offsetHex}`);
    if (offsetBig > 1024n * 1024n) return undefined;
    byteOffset = Number(offsetBig);
  } catch {
    return undefined;
  }

  const lenCharStart = byteOffset * 2;
  const lenCharEnd = lenCharStart + 64;
  if (lenCharStart < 0 || body.length < lenCharEnd) return undefined;

  const lenHex = body.slice(lenCharStart, lenCharEnd);
  if (!/^[0-9a-fA-F]{64}$/.test(lenHex)) return undefined;

  let byteLen: number;
  try {
    const lenBig = BigInt(`0x${lenHex}`);
    if (lenBig <= 0n || lenBig > 64n * 1024n) return undefined;
    byteLen = Number(lenBig);
  } catch {
    return undefined;
  }

  const strCharStart = lenCharEnd;
  const strCharEnd = strCharStart + byteLen * 2;
  if (body.length < strCharEnd) return undefined;

  const strHex = body.slice(strCharStart, strCharEnd);
  if (!/^[0-9a-fA-F]*$/.test(strHex)) return undefined;

  const bytes = new Uint8Array(byteLen);
  for (let i = 0; i < byteLen; i++) {
    const pair = strHex.slice(i * 2, i * 2 + 2);
    bytes[i] = Number.parseInt(pair, 16);
  }

  try {
    const decoded = new TextDecoder('utf-8', { fatal: false }).decode(bytes).trim();
    return decoded || undefined;
  } catch {
    return undefined;
  }
}

/**
 * Normalizes a raw image or metadata URI:
 * - Converts `ipfs://...` -> `https://ipfs.io/ipfs/...`
 * - Accepts `https://`, `http://`, and `data:image/...`
 * - Rejects unsafe or malformed schemes.
 */
export function normalizeMediaUrl(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;

  if (/^ipfs:\/\//i.test(trimmed)) {
    const rest = trimmed.replace(/^ipfs:\/\//i, '').replace(/^ipfs\//i, '');
    return rest ? `https://ipfs.io/ipfs/${rest}` : undefined;
  }
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }
  if (/^data:image\//i.test(trimmed)) {
    return trimmed;
  }
  return undefined;
}

export function isDirectImageUrl(url: string): boolean {
  if (/^data:image\//i.test(url)) return true;
  return IMAGE_EXT_RE.test(url);
}

function extractImageFromJson(obj: unknown): string | undefined {
  if (!obj || typeof obj !== 'object') return undefined;
  const rec = obj as Record<string, unknown>;
  const candidates = [rec.image, rec.imageUrl, rec.image_url, rec.logo, rec.logoURI];
  for (const val of candidates) {
    if (typeof val === 'string') {
      const normalized = normalizeMediaUrl(val);
      if (normalized) return normalized;
    }
  }
  return undefined;
}

function decodeBase64Utf8(b64: string): string | undefined {
  try {
    const cleaned = b64.replace(/\s+/g, '');
    if (typeof Buffer !== 'undefined') {
      return Buffer.from(cleaned, 'base64').toString('utf-8');
    }
    const binary = atob(cleaned);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder('utf-8').decode(bytes);
  } catch {
    return undefined;
  }
}

function tryResolveDataJsonSync(metadataURI: string): string | undefined {
  const lower = metadataURI.toLowerCase();
  if (!lower.startsWith('data:application/json')) return undefined;
  const commaIdx = metadataURI.indexOf(',');
  if (commaIdx < 0) return undefined;
  const header = metadataURI.slice(0, commaIdx).toLowerCase();
  const payload = metadataURI.slice(commaIdx + 1);
  try {
    const rawJson = header.includes(';base64')
      ? decodeBase64Utf8(payload)
      : decodeURIComponent(payload);
    if (!rawJson) return undefined;
    return extractImageFromJson(JSON.parse(rawJson));
  } catch {
    return undefined;
  }
}

/**
 * Resolves a token image URL from a raw `metadataURI` string:
 * - Direct image URLs or `data:image/...` -> returned immediately.
 * - `data:application/json;base64,...` or `data:application/json,...` -> parsed synchronously.
 * - `https://` / `http://` / `ipfs://` JSON URLs -> fetched with a short timeout and cached by URI.
 */
export async function resolveImageUrlFromMetadataUri(
  metadataURI: string | undefined,
  timeoutMs: number = DEFAULT_FETCH_TIMEOUT_MS,
): Promise<string | undefined> {
  if (!metadataURI) return undefined;
  const trimmed = metadataURI.trim();
  if (!trimmed) return undefined;

  if (resolvedImageCache.has(trimmed)) {
    const hit = resolvedImageCache.get(trimmed);
    return hit ?? undefined;
  }

  // Synchronous data:application/json decoding
  if (/^data:application\/json/i.test(trimmed)) {
    const img = tryResolveDataJsonSync(trimmed);
    cacheSet(trimmed, img ?? null);
    return img;
  }

  const normalized = normalizeMediaUrl(trimmed);
  if (!normalized) {
    cacheSet(trimmed, null);
    return undefined;
  }

  // Direct image URL or data:image/...
  if (isDirectImageUrl(normalized)) {
    cacheSet(trimmed, normalized);
    return normalized;
  }

  // Best-effort JSON metadata fetch (or content-type: image/* fallback)
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(normalized, {
      method: 'GET',
      headers: { Accept: 'application/json, image/*;q=0.8, */*;q=0.5' },
      signal: controller.signal,
    });
    if (!res.ok) {
      cacheSet(trimmed, null);
      return undefined;
    }
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (contentType.startsWith('image/')) {
      cacheSet(trimmed, normalized);
      return normalized;
    }
    const text = await res.text();
    const parsed = JSON.parse(text) as unknown;
    const img = extractImageFromJson(parsed);
    cacheSet(trimmed, img ?? null);
    return img;
  } catch {
    cacheSet(trimmed, null);
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}
