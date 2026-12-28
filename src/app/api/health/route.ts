import fs from 'node:fs';
import { NextResponse } from 'next/server';
import { AMMORA_DEPLOYMENT_PROFILE, isAppDemoMode } from '@/config/chain';
import { ensureLocalDirectories, getLocalDataPaths, readStore } from '@/lib/persistence';
import { listStorageProviderSummaries } from '@/lib/storage-adapters';

export const dynamic = 'force-dynamic';

/**
 * Health check verifying app, durable local JSON store, project-scoped media
 * storage, and worker readiness without leaking any secrets or credentials.
 */
export async function GET() {
  const { STORE_PATH, MEDIA_DIR, METADATA_DIR, HEARTBEAT_PATH } = getLocalDataPaths();

  let dbOk = false;
  let storageOk = false;
  let workerStatus: 'ready' | 'idle' = 'idle';

  try {
    ensureLocalDirectories();
    readStore();
    dbOk = fs.existsSync(STORE_PATH);
    storageOk = fs.existsSync(MEDIA_DIR) && fs.existsSync(METADATA_DIR);
  } catch {
    dbOk = false;
    storageOk = false;
  }

  try {
    if (fs.existsSync(HEARTBEAT_PATH)) {
      const hbRaw = fs.readFileSync(HEARTBEAT_PATH, 'utf8');
      const hb = JSON.parse(hbRaw) as { updatedAt?: string; startedAt?: string };
      if (hb.updatedAt || hb.startedAt) workerStatus = 'ready';
    }
  } catch {
    workerStatus = 'idle';
  }

  const ok = dbOk && storageOk;
  const providers = listStorageProviderSummaries().map((p) => ({
    key: p.key,
    label: p.label,
    status: p.status,
    configured: p.configured,
    isDefaultRemote: p.isDefaultRemote,
  }));

  return NextResponse.json(
    {
      status: ok ? 'ok' : 'degraded',
      mode: isAppDemoMode() ? 'demo' : 'live',
      chain: {
        id: AMMORA_DEPLOYMENT_PROFILE.chainId,
        name: AMMORA_DEPLOYMENT_PROFILE.chainName,
        generation: AMMORA_DEPLOYMENT_PROFILE.generation,
        sendEnabled: AMMORA_DEPLOYMENT_PROFILE.sendEnabled,
      },
      checks: {
        app: 'ready',
        database: dbOk ? 'ready' : 'error',
        storage: storageOk ? 'ready' : 'error',
        worker: workerStatus,
      },
      storageProviders: providers,
      timestamp: new Date().toISOString(),
    },
    { status: ok ? 200 : 503 },
  );
}
