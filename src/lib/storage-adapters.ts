import type { StorageConnectionStatus, StorageProviderKey } from '@/types/launchpad';
import crypto from 'node:crypto';

export interface StorageProviderSummary {
  key: StorageProviderKey;
  label: string;
  isDefaultRemote: boolean;
  description: string;
  requiredEnvVars: string[];
  configured: boolean;
  active: boolean;
  status: StorageConnectionStatus;
}

export interface StorageTestResult {
  provider: StorageProviderKey;
  status: StorageConnectionStatus;
  message: string;
  checkedAt: string;
}

export interface StorageAdapter {
  key: StorageProviderKey;
  label: string;
  isConfigured(): boolean;
  testConnection(): Promise<StorageTestResult>;
}

export interface CloudinaryUploadResult {
  secureUrl: string;
  publicId: string;
  bytes: number;
  width: number;
  height: number;
  format?: string;
}

export interface CloudinaryRawUploadResult {
  secureUrl: string;
  publicId: string;
  bytes: number;
}

function getCloudinaryConfig() {
  const cloudName = (process.env.CLOUDINARY_CLOUD_NAME || '').trim();
  const apiKey = (process.env.CLOUDINARY_API_KEY || '').trim();
  const apiSecret = (process.env.CLOUDINARY_API_SECRET || '').trim();
  const folder = (process.env.CLOUDINARY_UPLOAD_FOLDER || 'my-launchpad').trim().replace(/^\/+|\/+$/g, '');
  return { cloudName, apiKey, apiSecret, folder };
}

export function isCloudinaryConfigured(): boolean {
  const { cloudName, apiKey, apiSecret } = getCloudinaryConfig();
  return Boolean(cloudName && apiKey && apiSecret);
}

/**
 * Determines which storage provider handles uploads:
 * - Respects explicit STORAGE_PROVIDER (`local_demo`, `cloudinary`, `supabase`, `pinata`).
 * - If STORAGE_PROVIDER is not `local_demo` and all 3 Cloudinary env vars are present, uses `cloudinary`.
 * - Falls back to `local_demo` otherwise.
 */
export function resolveActiveStorageProvider(): StorageProviderKey {
  const envProvider = (process.env.STORAGE_PROVIDER || '').trim().toLowerCase();
  if (envProvider === 'local_demo') return 'local_demo';
  if (envProvider === 'cloudinary') return isCloudinaryConfigured() ? 'cloudinary' : 'local_demo';
  if (envProvider === 'supabase') return 'supabase';
  if (envProvider === 'pinata') return 'pinata';
  return isCloudinaryConfigured() ? 'cloudinary' : 'local_demo';
}

/**
 * Computes Cloudinary SHA-1 upload signature strictly on the server.
 * Never expose CLOUDINARY_API_SECRET to client components or responses.
 */
export function signCloudinaryParams(
  params: Record<string, string | number | undefined>,
  apiSecret: string,
): string {
  const toSign = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== '')
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${String(v)}`)
    .join('&');
  return crypto.createHash('sha1').update(`${toSign}${apiSecret}`).digest('hex');
}

export async function uploadImageToCloudinary(opts: {
  buffer: Buffer;
  mimeType: string;
  filename: string;
  publicId: string;
}): Promise<CloudinaryUploadResult> {
  const { cloudName, apiKey, apiSecret, folder } = getCloudinaryConfig();
  if (!cloudName || !apiKey || !apiSecret) {
    throw new Error('Cloudinary environment variables are not fully configured.');
  }

  const timestamp = Math.floor(Date.now() / 1000);
  const signedParams: Record<string, string | number> = {
    folder,
    public_id: opts.publicId,
    timestamp,
  };
  const signature = signCloudinaryParams(signedParams, apiSecret);

  const form = new FormData();
  const blob = new Blob([new Uint8Array(opts.buffer)], { type: opts.mimeType });
  form.append('file', blob, opts.filename);
  form.append('api_key', apiKey);
  form.append('timestamp', String(timestamp));
  form.append('folder', folder);
  form.append('public_id', opts.publicId);
  form.append('signature', signature);

  const endpoint = `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/image/upload`;
  const res = await fetch(endpoint, { method: 'POST', body: form });
  const payload = (await res.json().catch(() => ({}))) as {
    secure_url?: string;
    public_id?: string;
    bytes?: number;
    width?: number;
    height?: number;
    format?: string;
    error?: { message?: string };
  };

  if (!res.ok || !payload.secure_url || !payload.public_id) {
    const errMsg = payload.error?.message || `Cloudinary image upload failed (HTTP ${res.status}).`;
    throw new Error(errMsg);
  }

  return {
    secureUrl: payload.secure_url,
    publicId: payload.public_id,
    bytes: payload.bytes ?? opts.buffer.length,
    width: payload.width ?? 0,
    height: payload.height ?? 0,
    format: payload.format,
  };
}

export async function uploadJsonMetadataToCloudinary(opts: {
  jsonObject: Record<string, unknown>;
  publicId: string;
}): Promise<CloudinaryRawUploadResult> {
  const { cloudName, apiKey, apiSecret, folder } = getCloudinaryConfig();
  if (!cloudName || !apiKey || !apiSecret) {
    throw new Error('Cloudinary environment variables are not fully configured.');
  }

  const jsonString = JSON.stringify(opts.jsonObject, null, 2);
  const jsonBytes = Buffer.from(jsonString, 'utf8');
  const rawPublicId = opts.publicId.endsWith('.json') ? opts.publicId : `${opts.publicId}.json`;
  const timestamp = Math.floor(Date.now() / 1000);

  const signedParams: Record<string, string | number> = {
    folder,
    public_id: rawPublicId,
    timestamp,
  };
  const signature = signCloudinaryParams(signedParams, apiSecret);

  const form = new FormData();
  const blob = new Blob([new Uint8Array(jsonBytes)], { type: 'application/json' });
  form.append('file', blob, rawPublicId);
  form.append('api_key', apiKey);
  form.append('timestamp', String(timestamp));
  form.append('folder', folder);
  form.append('public_id', rawPublicId);
  form.append('signature', signature);

  const endpoint = `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/raw/upload`;
  const res = await fetch(endpoint, { method: 'POST', body: form });
  const payload = (await res.json().catch(() => ({}))) as {
    secure_url?: string;
    public_id?: string;
    bytes?: number;
    error?: { message?: string };
  };

  if (!res.ok || !payload.secure_url || !payload.public_id) {
    const errMsg = payload.error?.message || `Cloudinary metadata JSON upload failed (HTTP ${res.status}).`;
    throw new Error(errMsg);
  }

  return {
    secureUrl: payload.secure_url,
    publicId: payload.public_id,
    bytes: payload.bytes ?? jsonBytes.length,
  };
}

const localDemoAdapter: StorageAdapter = {
  key: 'local_demo',
  label: 'Local Demo Storage',
  isConfigured: () => true,
  async testConnection() {
    return {
      provider: 'local_demo',
      status: 'Local demo',
      message: 'Project-scoped local storage (.local-data/media and .local-data/metadata) is ready for DEMO assets.',
      checkedAt: new Date().toISOString(),
    };
  },
};

const cloudinaryAdapter: StorageAdapter = {
  key: 'cloudinary',
  label: 'Cloudinary (Default Remote)',
  isConfigured: isCloudinaryConfigured,
  async testConnection() {
    const { cloudName, apiKey, apiSecret, folder } = getCloudinaryConfig();
    if (!cloudName || !apiKey || !apiSecret) {
      return {
        provider: 'cloudinary',
        status: 'Not connected',
        message: 'Add CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET to connect Cloudinary.',
        checkedAt: new Date().toISOString(),
      };
    }

    const endpoint = `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/ping`;
    const authHeader = `Basic ${Buffer.from(`${apiKey}:${apiSecret}`).toString('base64')}`;

    try {
      const res = await fetch(endpoint, {
        method: 'GET',
        headers: { Authorization: authHeader },
        cache: 'no-store',
      });

      if (res.ok) {
        return {
          provider: 'cloudinary',
          status: 'Ready',
          message: `Connected to Cloudinary cloud "${cloudName}" (upload folder: ${folder || 'root'}).`,
          checkedAt: new Date().toISOString(),
        };
      }

      if (res.status === 401 || res.status === 403) {
        return {
          provider: 'cloudinary',
          status: 'Error',
          message: 'Cloudinary authentication failed. Verify your API key and API secret in Vercel or .env.local.',
          checkedAt: new Date().toISOString(),
        };
      }

      if (res.status === 429) {
        return {
          provider: 'cloudinary',
          status: 'Quota reached',
          message: 'Cloudinary rate limit or quota reached. Please try again later.',
          checkedAt: new Date().toISOString(),
        };
      }

      return {
        provider: 'cloudinary',
        status: 'Error',
        message: `Cloudinary ping returned HTTP ${res.status}. Verify CLOUDINARY_CLOUD_NAME and account status.`,
        checkedAt: new Date().toISOString(),
      };
    } catch {
      return {
        provider: 'cloudinary',
        status: 'Error',
        message: 'Could not reach Cloudinary API. Check outbound network access and CLOUDINARY_CLOUD_NAME.',
        checkedAt: new Date().toISOString(),
      };
    }
  },
};

const supabaseAdapter: StorageAdapter = {
  key: 'supabase',
  label: 'Supabase Storage',
  isConfigured: () => Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY),
  async testConnection() {
    if (!this.isConfigured()) {
      return {
        provider: 'supabase',
        status: 'Not connected',
        message: 'Add SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, and SUPABASE_STORAGE_BUCKET to enable Supabase Storage.',
        checkedAt: new Date().toISOString(),
      };
    }
    return {
      provider: 'supabase',
      status: 'Ready',
      message: 'Environment credentials present. Ready for live bucket verification.',
      checkedAt: new Date().toISOString(),
    };
  },
};

const pinataAdapter: StorageAdapter = {
  key: 'pinata',
  label: 'Pinata IPFS',
  isConfigured: () => Boolean(process.env.PINATA_JWT),
  async testConnection() {
    if (!this.isConfigured()) {
      return {
        provider: 'pinata',
        status: 'Not connected',
        message: 'Add PINATA_JWT (and optional PINATA_GATEWAY_URL) to enable Pinata IPFS pinning.',
        checkedAt: new Date().toISOString(),
      };
    }
    return {
      provider: 'pinata',
      status: 'Ready',
      message: 'PINATA_JWT detected. Ready for authenticated IPFS pin test.',
      checkedAt: new Date().toISOString(),
    };
  },
};

const ADAPTERS: Record<StorageProviderKey, StorageAdapter> = {
  local_demo: localDemoAdapter,
  cloudinary: cloudinaryAdapter,
  supabase: supabaseAdapter,
  pinata: pinataAdapter,
};

export function getStorageAdapter(key: StorageProviderKey): StorageAdapter {
  return ADAPTERS[key] ?? localDemoAdapter;
}

export function listStorageProviderSummaries(): StorageProviderSummary[] {
  const activeKey = resolveActiveStorageProvider();
  return [
    {
      key: 'local_demo',
      label: 'Local Demo Storage',
      isDefaultRemote: false,
      description: 'Durable local disk directory for Stage 1 DEMO uploads and separate token JSON metadata.',
      requiredEnvVars: [],
      configured: true,
      active: activeKey === 'local_demo',
      status: 'Local demo',
    },
    {
      key: 'cloudinary',
      label: 'Cloudinary',
      isDefaultRemote: true,
      description: 'Default remote image & metadata CDN adapter for production launches.',
      requiredEnvVars: ['CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET'],
      configured: isCloudinaryConfigured(),
      active: activeKey === 'cloudinary',
      status: isCloudinaryConfigured() ? 'Ready' : 'Not connected',
    },
    {
      key: 'supabase',
      label: 'Supabase Storage',
      isDefaultRemote: false,
      description: 'Optional S3-compatible bucket adapter for teams hosting on Supabase.',
      requiredEnvVars: ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_STORAGE_BUCKET'],
      configured: supabaseAdapter.isConfigured(),
      active: activeKey === 'supabase',
      status: supabaseAdapter.isConfigured() ? 'Ready' : 'Not connected',
    },
    {
      key: 'pinata',
      label: 'Pinata IPFS',
      isDefaultRemote: false,
      description: 'Optional immutable IPFS pinning adapter for decentralized token metadata.',
      requiredEnvVars: ['PINATA_JWT', 'PINATA_GATEWAY_URL'],
      configured: pinataAdapter.isConfigured(),
      active: activeKey === 'pinata',
      status: pinataAdapter.isConfigured() ? 'Ready' : 'Not connected',
    },
  ];
}
