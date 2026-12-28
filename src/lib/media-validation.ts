/**
 * Server-side media validation for token images.
 * Rejects SVG, HTML, XML, oversized payloads, mismatched MIME/magic bytes,
 * and out-of-range dimensions.
 */

export const MAX_IMAGE_BYTES = 2 * 1024 * 1024; // 2 MB
export const MIN_IMAGE_DIM = 64;
export const MAX_IMAGE_DIM = 4096;

export const ALLOWED_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
]);

export interface ImageValidationResult {
  ok: boolean;
  error?: string;
  mimeType?: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif';
  extension?: 'png' | 'jpg' | 'webp' | 'gif';
  width?: number;
  height?: number;
  bytes?: number;
}

function looksLikeSvgOrHtml(buffer: Buffer): boolean {
  const head = buffer.subarray(0, 512).toString('utf8').toLowerCase().trimStart();
  return (
    head.startsWith('<svg') ||
    head.startsWith('<?xml') ||
    head.startsWith('<!doctype html') ||
    head.startsWith('<html') ||
    head.includes('<script') ||
    head.includes('<svg')
  );
}

function detectMimeFromMagicBytes(
  buffer: Buffer,
): { mimeType: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif'; extension: 'png' | 'jpg' | 'webp' | 'gif' } | null {
  if (buffer.length < 12) return null;

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return { mimeType: 'image/png', extension: 'png' };
  }

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { mimeType: 'image/jpeg', extension: 'jpg' };
  }

  // GIF: GIF87a or GIF89a
  const gifSig = buffer.subarray(0, 6).toString('ascii');
  if (gifSig === 'GIF87a' || gifSig === 'GIF89a') {
    return { mimeType: 'image/gif', extension: 'gif' };
  }

  // WEBP: RIFF....WEBP
  const riff = buffer.subarray(0, 4).toString('ascii');
  const webp = buffer.subarray(8, 12).toString('ascii');
  if (riff === 'RIFF' && webp === 'WEBP') {
    return { mimeType: 'image/webp', extension: 'webp' };
  }

  return null;
}

function getImageDimensions(
  buffer: Buffer,
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif',
): { width: number; height: number } | null {
  try {
    if (mimeType === 'image/png' && buffer.length >= 24) {
      return {
        width: buffer.readUInt32BE(16),
        height: buffer.readUInt32BE(20),
      };
    }

    if (mimeType === 'image/gif' && buffer.length >= 10) {
      return {
        width: buffer.readUInt16LE(6),
        height: buffer.readUInt16LE(8),
      };
    }

    if (mimeType === 'image/jpeg') {
      let offset = 2;
      while (offset + 9 < buffer.length) {
        if (buffer[offset] !== 0xff) {
          offset += 1;
          continue;
        }
        const marker = buffer[offset + 1];
        if (marker === undefined) break;
        // SOF0 / SOF2 markers
        if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
          return {
            height: buffer.readUInt16BE(offset + 5),
            width: buffer.readUInt16BE(offset + 7),
          };
        }
        const len = buffer.readUInt16BE(offset + 2);
        if (len < 2) break;
        offset += 2 + len;
      }
    }

    if (mimeType === 'image/webp' && buffer.length >= 30) {
      const chunk = buffer.subarray(12, 16).toString('ascii');
      if (chunk === 'VP8X' && buffer.length >= 30) {
        const w = 1 + buffer.readUIntLE(24, 3);
        const h = 1 + buffer.readUIntLE(27, 3);
        return { width: w, height: h };
      }
      if (chunk === 'VP8L' && buffer.length >= 25) {
        const bits = buffer.readUInt32LE(21);
        return {
          width: (bits & 0x3fff) + 1,
          height: ((bits >> 14) & 0x3fff) + 1,
        };
      }
      if (chunk === 'VP8 ' && buffer.length >= 30) {
        return {
          width: buffer.readUInt16LE(26) & 0x3fff,
          height: buffer.readUInt16LE(28) & 0x3fff,
        };
      }
    }
  } catch {
    return null;
  }
  return null;
}

export function validateUploadedImage(
  buffer: Buffer,
  declaredMime: string,
  originalFilename: string,
): ImageValidationResult {
  const lowerName = originalFilename.toLowerCase();
  if (lowerName.endsWith('.svg') || lowerName.endsWith('.svgz') || lowerName.endsWith('.html') || lowerName.endsWith('.htm')) {
    return { ok: false, error: 'SVG and HTML files are not allowed. Upload a PNG, JPEG, WebP, or GIF image.' };
  }

  if (buffer.length === 0) {
    return { ok: false, error: 'Uploaded file is empty.' };
  }

  if (buffer.length > MAX_IMAGE_BYTES) {
    return { ok: false, error: `File exceeds the ${MAX_IMAGE_BYTES / (1024 * 1024)} MB limit.` };
  }

  if (looksLikeSvgOrHtml(buffer)) {
    return { ok: false, error: 'SVG, XML, or HTML content was detected and blocked for safety.' };
  }

  if (declaredMime && !ALLOWED_MIME_TYPES.has(declaredMime.toLowerCase())) {
    return { ok: false, error: 'Unsupported file type. Use PNG, JPEG, WebP, or GIF.' };
  }

  const detected = detectMimeFromMagicBytes(buffer);
  if (!detected) {
    return { ok: false, error: 'File contents do not match a valid PNG, JPEG, WebP, or GIF image.' };
  }

  const dims = getImageDimensions(buffer, detected.mimeType);
  if (!dims || dims.width < MIN_IMAGE_DIM || dims.height < MIN_IMAGE_DIM) {
    return {
      ok: false,
      error: `Image dimensions must be at least ${MIN_IMAGE_DIM}x${MIN_IMAGE_DIM} pixels.`,
    };
  }
  if (dims.width > MAX_IMAGE_DIM || dims.height > MAX_IMAGE_DIM) {
    return {
      ok: false,
      error: `Image dimensions must not exceed ${MAX_IMAGE_DIM}x${MAX_IMAGE_DIM} pixels.`,
    };
  }

  return {
    ok: true,
    mimeType: detected.mimeType,
    extension: detected.extension,
    width: dims.width,
    height: dims.height,
    bytes: buffer.length,
  };
}
