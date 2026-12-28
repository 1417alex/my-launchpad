import { defineChain } from 'viem';

export const GIWA_SEPOLIA_CHAIN_ID = 91342;
export const GIWA_SEPOLIA_CHAIN_HEX = '0x164ce';
/**
 * Official public GIWA Sepolia RPC URL from docs.giwa.io.
 * Note: Rate-limited; configure NEXT_PUBLIC_GIWA_SEPOLIA_RPC_URL for production.
 */
export const GIWA_SEPOLIA_PUBLIC_RPC_URL = 'https://sepolia-rpc.giwa.io';
export const GIWA_SEPOLIA_EXPLORER_URL = 'https://sepolia-explorer.giwa.io';

/**
 * GIWA Sepolia Testnet (Chain ID 91342) profile.
 * Official Ammora Registry / LaunchFactory addresses are NOT published in
 * indexed docs snippets and are NOT invented here. Supply verified addresses
 * via `.env.local` or Vercel Environment Variables after running
 * `npm run quickstart:verify` in `AmmoraLabs/ammora-examples`.
 */
export const giwaSepolia = defineChain({
  id: GIWA_SEPOLIA_CHAIN_ID,
  name: 'GIWA Sepolia',
  nativeCurrency: {
    name: 'Ether',
    symbol: 'ETH',
    decimals: 18,
  },
  rpcUrls: {
    default: {
      http: [process.env.NEXT_PUBLIC_GIWA_SEPOLIA_RPC_URL || GIWA_SEPOLIA_PUBLIC_RPC_URL],
    },
  },
  blockExplorers: {
    default: {
      name: 'GIWA Sepolia Explorer',
      url: process.env.NEXT_PUBLIC_GIWA_SEPOLIA_EXPLORER_URL || GIWA_SEPOLIA_EXPLORER_URL,
    },
  },
  testnet: true,
});

export const AMMORA_DEPLOYMENT_PROFILE = {
  chainId: GIWA_SEPOLIA_CHAIN_ID,
  chainHex: GIWA_SEPOLIA_CHAIN_HEX,
  chainName: 'GIWA Sepolia',
  generation: process.env.AMMORA_GIWA_GENERATION || 'auto-route',
  rpcIntervalMs: Number(process.env.AMMORA_RPC_INTERVAL_MS || 600),
  sdkVersion: '0.4.3',
  mathVersion: '0.3.0',
  viemVersion: '2.55.18',
  quoteAssetSymbol: 'WETH',
  quoteAssetDecimals: 18,
  sendEnabled: process.env.AMMORA_SEND === '1',
  registryAddress: (process.env.NEXT_PUBLIC_AMMORA_REGISTRY_ADDRESS || '').trim(),
  launchFactoryAddress: (process.env.NEXT_PUBLIC_AMMORA_LAUNCH_FACTORY_ADDRESS || '').trim(),
  configId: (process.env.NEXT_PUBLIC_AMMORA_CONFIG_ID || '').trim(),
} as const;

export function getMissingDeploymentEnvVars(): string[] {
  const missing: string[] = [];
  if (!AMMORA_DEPLOYMENT_PROFILE.launchFactoryAddress) {
    missing.push('NEXT_PUBLIC_AMMORA_LAUNCH_FACTORY_ADDRESS');
  }
  if (!AMMORA_DEPLOYMENT_PROFILE.configId) {
    missing.push('NEXT_PUBLIC_AMMORA_CONFIG_ID');
  }
  if (!AMMORA_DEPLOYMENT_PROFILE.registryAddress) {
    missing.push('NEXT_PUBLIC_AMMORA_REGISTRY_ADDRESS');
  }
  return missing;
}

export function isOnChainLaunchConfigured(): boolean {
  return Boolean(
    AMMORA_DEPLOYMENT_PROFILE.launchFactoryAddress &&
      AMMORA_DEPLOYMENT_PROFILE.configId,
  );
}

export function isAppDemoMode(): boolean {
  return (process.env.NEXT_PUBLIC_APP_MODE || 'demo').toLowerCase() !== 'live';
}

export function getExplorerTxUrl(txHash: string): string {
  const base = giwaSepolia.blockExplorers.default.url.replace(/\/$/, '');
  return `${base}/tx/${txHash}`;
}

export function getExplorerAddressUrl(address: string): string {
  const base = giwaSepolia.blockExplorers.default.url.replace(/\/$/, '');
  return `${base}/address/${address}`;
}
