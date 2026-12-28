#!/usr/bin/env node
/**
 * Local launcher for My Launchpad (`npm run start:local`).
 * Adapted for the Ammora Launchpad baseline because the live remote
 * `https://docs.ammora.org/launchpad/start-local.mjs` could not be fetched
 * verbatim in this environment.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '127.0.0.1';
const CWD = process.cwd();
const DATA_DIR = path.join(CWD, '.local-data');
const MEDIA_DIR = path.join(DATA_DIR, 'media');
const META_DIR = path.join(DATA_DIR, 'metadata');
const HEARTBEAT_FILE = path.join(DATA_DIR, 'worker-heartbeat.json');
const HEALTH_URL = `http://${HOST}:${PORT}/api/health`;
const CHECK_ONLY = process.argv.includes('--check');

function ensureLocalState() {
  fs.mkdirSync(MEDIA_DIR, { recursive: true });
  fs.mkdirSync(META_DIR, { recursive: true });
  const heartbeat = {
    worker: 'local-metadata-and-health-worker',
    mode: process.env.NEXT_PUBLIC_APP_MODE || 'demo',
    pid: process.pid,
    startedAt: new Date().toISOString(),
    nodeVersion: process.version,
  };
  fs.writeFileSync(HEARTBEAT_FILE, JSON.stringify(heartbeat, null, 2), 'utf8');
}

function checkNodeVersion() {
  const major = Number(process.versions.node.split('.')[0]);
  if (major < 24) {
    console.warn(
      `[start-local] Warning: Running Node ${process.version}. Ammora SDK 0.4.3 targets Node 24.18.0 (see .nvmrc).`,
    );
  } else {
    console.log(`[start-local] Node ${process.version} meets target (>=24).`);
  }
}

async function pollHealth(retries = 30, delayMs = 1000) {
  for (let i = 0; i < retries; i++) {
    try {
      const res = await fetch(HEALTH_URL);
      if (res.ok) {
        const body = await res.json();
        console.log(`[start-local] /api/health OK -> status=${body.status} mode=${body.mode}`);
        return true;
      }
    } catch {
      // Server still starting
    }
    await new Promise((r) => setTimeout(r, delayMs));
  }
  console.warn(`[start-local] Timed out waiting for ${HEALTH_URL}`);
  return false;
}

checkNodeVersion();
ensureLocalState();
console.log(`[start-local] Local data directories verified at ${DATA_DIR}`);

if (CHECK_ONLY) {
  console.log('[start-local] --check complete (no server spawned).');
  process.exit(0);
}

const nextBin = path.join(CWD, 'node_modules', '.bin', process.platform === 'win32' ? 'next.cmd' : 'next');
if (!fs.existsSync(nextBin)) {
  console.error(
    '[start-local] Dependencies are not installed yet (`node_modules/.bin/next` missing). Run `npm install` on Node 24 first.',
  );
  process.exit(1);
}

const modeArg = process.argv.includes('--prod') ? 'start' : 'dev';
console.log(`[start-local] Starting Next.js (${modeArg}) on http://${HOST}:${PORT} ...`);

const child = spawn(nextBin, [modeArg, '-H', HOST, '-p', String(PORT)], {
  stdio: 'inherit',
  env: {
    ...process.env,
    NEXT_PUBLIC_APP_MODE: process.env.NEXT_PUBLIC_APP_MODE || 'demo',
    AMMORA_SEND: process.env.AMMORA_SEND || '0',
  },
});

const timer = setInterval(() => {
  try {
    fs.writeFileSync(
      HEARTBEAT_FILE,
      JSON.stringify({
        worker: 'local-metadata-and-health-worker',
        mode: process.env.NEXT_PUBLIC_APP_MODE || 'demo',
        pid: child.pid ?? process.pid,
        updatedAt: new Date().toISOString(),
        nodeVersion: process.version,
      }, null, 2),
      'utf8',
    );
  } catch {
    // Ignore transient heartbeat write error on exit
  }
}, 10000);

pollHealth().catch(() => {});

function shutdown() {
  clearInterval(timer);
  if (!child.killed) child.kill('SIGTERM');
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
child.on('exit', (code) => {
  clearInterval(timer);
  process.exit(code ?? 0);
});
