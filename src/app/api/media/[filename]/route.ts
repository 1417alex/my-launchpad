import fs from 'node:fs';
import path from 'node:path';
import { NextResponse } from 'next/server';
import { getLocalDataPaths } from '@/lib/persistence';

export const dynamic = 'force-dynamic';

const MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.json': 'application/json; charset=utf-8',
};

export async function GET(
  _request: Request,
  context: { params: Promise<{ filename: string }> },
) {
  const { filename } = await context.params;
  const safeName = path.basename(filename);
  if (!safeName || safeName !== filename || safeName.includes('..')) {
    return NextResponse.json({ error: 'Invalid filename' }, { status: 400 });
  }

  const ext = path.extname(safeName).toLowerCase();
  const contentType = MIME_BY_EXT[ext];
  if (!contentType) {
    return NextResponse.json({ error: 'Unsupported media type' }, { status: 403 });
  }

  const { MEDIA_DIR, METADATA_DIR } = getLocalDataPaths();
  const targetDir = ext === '.json' ? METADATA_DIR : MEDIA_DIR;
  const targetPath = path.join(targetDir, safeName);

  if (!fs.existsSync(targetPath)) {
    return NextResponse.json({ error: 'Asset not found' }, { status: 404 });
  }

  const data = fs.readFileSync(targetPath);
  return new NextResponse(data, {
    status: 200,
    headers: {
      'Content-Type': contentType,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, max-age=300',
    },
  });
}
