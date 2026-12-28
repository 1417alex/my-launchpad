import type { StorageConnectionStatus, StorageProviderKey } from '@/types/launchpad';

export interface StorageProviderSummary {
  key: StorageProviderKey;
  label: string;
  isDefaultRemote: boolean;
  description: string;
  requiredEnvVars: string[];
  configured: boolean;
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
  isConfigured: () =>
    Boolean(process.env.CLOUDINARY_CLOUD_NAME && process.env.CLOUDINARY_API_KEY && process.env.CLOUDINARY_API_SECRET),
  async testConnection() {
    if (!this.isConfigured()) {
      return {
        provider: 'cloudinary',
        status: 'Not connected',
        message: 'Add CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET in .env.local to test Cloudinary.',
        checkedAt: new Date().toISOString(),
      };
    }
    return {
      provider: 'cloudinary',
      status: 'Ready',
      message: 'Environment credentials present. Live remote ping is disabled until network access & owner opt-in are enabled.',
      checkedAt: new Date().toISOString(),
    };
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
        message: 'Add SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, and SUPABASE_STORAGE_BUCKET in .env.local to enable Supabase Storage.',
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
        message: 'Add PINATA_JWT (and optional PINATA_GATEWAY_URL) in .env.local to enable Pinata IPFS pinning.',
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
  return [
    {
      key: 'local_demo',
      label: 'Local Demo Storage',
      isDefaultRemote: false,
      description: 'Durable local disk directory for Stage 1 DEMO uploads and separate token JSON metadata.',
      requiredEnvVars: [],
      configured: true,
      status: 'Local demo',
    },
    {
      key: 'cloudinary',
      label: 'Cloudinary',
      isDefaultRemote: true,
      description: 'Default remote image & metadata CDN adapter for production launches.',
      requiredEnvVars: ['CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET'],
      configured: cloudinaryAdapter.isConfigured(),
      status: cloudinaryAdapter.isConfigured() ? 'Ready' : 'Not connected',
    },
    {
      key: 'supabase',
      label: 'Supabase Storage',
      isDefaultRemote: false,
      description: 'Optional S3-compatible bucket adapter for teams hosting on Supabase.',
      requiredEnvVars: ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_STORAGE_BUCKET'],
      configured: supabaseAdapter.isConfigured(),
      status: supabaseAdapter.isConfigured() ? 'Ready' : 'Not connected',
    },
    {
      key: 'pinata',
      label: 'Pinata IPFS',
      isDefaultRemote: false,
      description: 'Optional immutable IPFS pinning adapter for decentralized token metadata.',
      requiredEnvVars: ['PINATA_JWT', 'PINATA_GATEWAY_URL'],
      configured: pinataAdapter.isConfigured(),
      status: pinataAdapter.isConfigured() ? 'Ready' : 'Not connected',
    },
  ];
}
