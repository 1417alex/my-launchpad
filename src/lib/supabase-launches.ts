import type { DiscoveredLaunch } from '@/lib/discover-giwa-launches';

const DEFAULT_SUPABASE_TIMEOUT_MS = 5_000;
const SUPABASE_UPSERT_BATCH = 100;

export interface SupabaseLaunchRow {
  curve_address: string;
  token_address: string | null;
  symbol: string | null;
  name: string | null;
  decimals: number | null;
  status: number | null;
  quote_reserve: string | null;
  migration_quote_threshold: string | null;
  progress_bps: number | null;
  block_number: number | string | null;
  creator: string | null;
  config_id: string | null;
  metadata_uri: string | null;
  image_url: string | null;
  updated_at?: string | null;
}

function cleanEnvValue(raw: string | undefined): string {
  return (raw || '')
    .replace(/[\r\n]+/g, '')
    .trim()
    .replace(/^['"]+|['"]+$/g, '')
    .trim();
}

export function getSupabaseConfig(): { url: string; key: string } | null {
  const url = cleanEnvValue(process.env.SUPABASE_URL).replace(/\/+$/, '');
  const key = cleanEnvValue(process.env.SUPABASE_SERVICE_ROLE_KEY);
  if (!url || !key) return null;
  return { url, key };
}

/**
 * Builds Supabase REST headers compatible with both:
 * - New `sb_secret_...` / `sb_publishable_...` API keys (sent ONLY in `apikey`, never as Bearer JWT)
 * - Legacy `eyJ...` JWT keys (sent in both `apikey` and `Authorization: Bearer`)
 */
function getKeyKind(key: string): 'sb_secret' | 'sb_publishable' | 'jwt' | 'other' | 'missing' {
  if (!key) return 'missing';
  if (key.startsWith('sb_secret_')) return 'sb_secret';
  if (key.startsWith('sb_publishable_')) return 'sb_publishable';
  if (key.startsWith('eyJ')) return 'jwt';
  return 'other';
}

export function buildSupabaseHeaders(
  key: string,
  extra?: Record<string, string>,
): Record<string, string> {
  const headers: Record<string, string> = {
    apikey: key,
    ...(extra ?? {}),
  };
  if (!key.startsWith('sb_')) {
    headers.Authorization = `Bearer ${key}`;
  }
  return headers;
}

export function computeProgressBps(reserveStr: string, thresholdStr: string): number {
  try {
    const reserve = BigInt(reserveStr || '0');
    const threshold = BigInt(thresholdStr || '0');
    if (threshold <= 0n) return 0;
    const raw = Number((reserve * 10000n) / threshold);
    return Number.isFinite(raw) ? Math.max(0, Math.min(10000, raw)) : 0;
  } catch {
    return 0;
  }
}

export function rowToDiscoveredLaunch(row: SupabaseLaunchRow): DiscoveredLaunch | null {
  const curve = (row.curve_address || '').trim();
  const token = (row.token_address || '').trim();
  if (!/^0x[0-9a-fA-F]{40}$/.test(curve) || !/^0x[0-9a-fA-F]{40}$/.test(token)) {
    return null;
  }
  const bnRaw =
    typeof row.block_number === 'string'
      ? Number.parseInt(row.block_number, 10)
      : Number(row.block_number ?? 0);
  const blockNumber = Number.isFinite(bnRaw) && bnRaw >= 0 ? bnRaw : 0;
  const statusNum = Number(row.status);
  const status = statusNum === 1 || statusNum === 2 || statusNum === 3 ? statusNum : 1;
  const decRaw = Number(row.decimals ?? 9);
  const baseDecimals = Number.isInteger(decRaw) && decRaw >= 0 && decRaw <= 18 ? decRaw : 9;
  const symbol = (row.symbol || 'TOKEN').trim() || 'TOKEN';
  const name = (row.name || symbol).trim() || symbol;

  return {
    curveAddress: curve.toLowerCase() as `0x${string}`,
    tokenAddress: token.toLowerCase() as `0x${string}`,
    symbol,
    name,
    baseDecimals,
    status,
    quoteReserve: (row.quote_reserve || '0').trim() || '0',
    migrationQuoteThreshold: (row.migration_quote_threshold || '0').trim() || '0',
    blockNumber,
    ...(row.creator ? { creator: row.creator.toLowerCase() } : {}),
    ...(row.config_id !== null && row.config_id !== undefined && row.config_id !== ''
      ? { configId: String(row.config_id) }
      : {}),
    ...(row.metadata_uri && row.metadata_uri.length <= 512 && !row.metadata_uri.toLowerCase().includes('base64,')
      ? { metadataURI: row.metadata_uri }
      : {}),
    ...(row.image_url ? { imageUrl: row.image_url } : {}),
  };
}

export function launchToSupabaseRow(item: DiscoveredLaunch): SupabaseLaunchRow {
  return {
    curve_address: item.curveAddress.toLowerCase(),
    token_address: item.tokenAddress.toLowerCase(),
    symbol: item.symbol,
    name: item.name,
    decimals: item.baseDecimals,
    status: item.status,
    quote_reserve: item.quoteReserve,
    migration_quote_threshold: item.migrationQuoteThreshold,
    progress_bps: computeProgressBps(item.quoteReserve, item.migrationQuoteThreshold),
    block_number: item.blockNumber,
    creator: item.creator ? item.creator.toLowerCase() : null,
    config_id: item.configId !== undefined ? item.configId : null,
    metadata_uri:
      item.metadataURI &&
      item.metadataURI.length <= 512 &&
      !item.metadataURI.toLowerCase().includes('base64,')
        ? item.metadataURI
        : null,
    image_url:
      item.imageUrl &&
      !(item.imageUrl.length > 120_000 && item.imageUrl.toLowerCase().startsWith('data:'))
        ? item.imageUrl
        : null,
    updated_at: new Date().toISOString(),
  };
}

let loggedMissingSupabase = false;
let lastSupabaseError: string | null = null;
let lastSupabaseWriteError: string | null = null;

export function getLastSupabaseError(): string | null {
  return lastSupabaseError;
}

export function getLastSupabaseWriteError(): string | null {
  return lastSupabaseWriteError;
}

export async function readLaunchesFromSupabaseServer(
  timeoutMs: number = DEFAULT_SUPABASE_TIMEOUT_MS,
  options?: { noStore?: boolean; revalidate?: number },
): Promise<DiscoveredLaunch[]> {
  const cfg = getSupabaseConfig();
  if (!cfg) {
    lastSupabaseError = 'missing-env';
    if (!loggedMissingSupabase) {
      loggedMissingSupabase = true;
      console.error(
        '[supabase-launches] Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY — skipping Supabase read.',
      );
    }
    return [];
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const useNoStore = Boolean(options?.noStore);
  const revalidateSec = options?.revalidate ?? 15;
  try {
    const fetchInit: RequestInit & { next?: { revalidate: number } } = {
      method: 'GET',
      headers: buildSupabaseHeaders(cfg.key),
      signal: controller.signal,
      ...(useNoStore ? { cache: 'no-store' as const } : { next: { revalidate: revalidateSec } }),
    };
    const selectCols =
      'curve_address,token_address,symbol,name,decimals,status,quote_reserve,migration_quote_threshold,progress_bps,block_number,creator,config_id,image_url';
    let res = await fetch(
      `${cfg.url}/rest/v1/launches?select=${selectCols}&order=block_number.desc&limit=500`,
      fetchInit,
    );
    // Bulletproof fallback: if a live table differs in optional columns (HTTP 400),
    // fall back to select=* and drop bloated metadata_uri immediately in JS.
    if (!res.ok && res.status === 400) {
      console.error(
        `[supabase-launches] Explicit selectCols returned HTTP ${res.status}; falling back to select=*`,
      );
      res = await fetch(
        `${cfg.url}/rest/v1/launches?select=*&order=block_number.desc&limit=500`,
        fetchInit,
      );
    }
    if (!res.ok) {
      const keyKind = getKeyKind(cfg.key);
      const bodySnippet = await res
        .text()
        .then((t) =>
          t
            .replace(cfg.key, '[REDACTED]')
            .replace(/[\r\n]+/g, ' ')
            .trim()
            .slice(0, 100),
        )
        .catch(() => '');
      lastSupabaseError = `http-${res.status} [${keyKind}]${bodySnippet ? `: ${bodySnippet}` : ''}`;
      console.error(`[supabase-launches] readLaunches failed: ${lastSupabaseError}`);
      return [];
    }
    const json = (await res.json()) as unknown;
    if (!Array.isArray(json)) {
      lastSupabaseError = 'invalid-json';
      console.error('[supabase-launches] Unexpected non-array response from Supabase.');
      return [];
    }
    const out: DiscoveredLaunch[] = [];
    for (const raw of json) {
      if (!raw || typeof raw !== 'object') continue;
      const mapped = rowToDiscoveredLaunch(raw as SupabaseLaunchRow);
      if (mapped) out.push(mapped);
    }
    lastSupabaseError = null;
    return out;
  } catch (err) {
    const errName = err instanceof Error ? err.name : 'Error';
    const rawMsg = err instanceof Error ? err.message : String(err || 'unknown');
    // Never leak key values in diagnostic logs or API payloads
    const safeMsg = rawMsg
      .replace(cfg.key, '[REDACTED]')
      .replace(/[\r\n]+/g, ' ')
      .trim()
      .slice(0, 120);
    lastSupabaseError = errName === 'AbortError' ? 'abort-timeout' : `fetch-${errName}: ${safeMsg}`;
    console.error(`[supabase-launches] fetch exception (${errName}): ${safeMsg}`);
    return [];
  } finally {
    clearTimeout(timer);
  }
}

export async function upsertLaunchesToSupabase(
  items: ReadonlyArray<DiscoveredLaunch>,
  timeoutMs: number = DEFAULT_SUPABASE_TIMEOUT_MS,
): Promise<void> {
  const cfg = getSupabaseConfig();
  if (!cfg || items.length === 0) return;
  for (let i = 0; i < items.length; i += SUPABASE_UPSERT_BATCH) {
    const batch = items.slice(i, i + SUPABASE_UPSERT_BATCH);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const rows = batch.map(launchToSupabaseRow);
      const res = await fetch(`${cfg.url}/rest/v1/launches?on_conflict=curve_address`, {
        method: 'POST',
        headers: buildSupabaseHeaders(cfg.key, {
          'content-type': 'application/json',
          Prefer: 'resolution=merge-duplicates,return=minimal',
        }),
        body: JSON.stringify(rows),
        signal: controller.signal,
        cache: 'no-store',
      });
      if (!res.ok) {
        const keyKind = getKeyKind(cfg.key);
        const bodySnippet = await res
          .text()
          .then((t) =>
            t
              .replace(cfg.key, '[REDACTED]')
              .replace(/[\r\n]+/g, ' ')
              .trim()
              .slice(0, 100),
          )
          .catch(() => '');
        lastSupabaseWriteError = `http-${res.status} [${keyKind}]${bodySnippet ? `: ${bodySnippet}` : ''}`;
        console.error(`[supabase-launches] upsert batch failed: ${lastSupabaseWriteError}`);
      } else {
        lastSupabaseWriteError = null;
      }
    } catch (err) {
      const errName = err instanceof Error ? err.name : 'Error';
      const rawMsg = err instanceof Error ? err.message : String(err || 'unknown');
      const safeMsg = rawMsg
        .replace(cfg.key, '[REDACTED]')
        .replace(/[\r\n]+/g, ' ')
        .trim()
        .slice(0, 120);
      lastSupabaseWriteError = errName === 'AbortError' ? 'abort-timeout' : `fetch-${errName}: ${safeMsg}`;
      console.error(`[supabase-launches] upsert exception (${errName}): ${safeMsg}`);
    } finally {
      clearTimeout(timer);
    }
  }
}
