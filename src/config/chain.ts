import { defineChain } from 'viem';

/**
 * GIWA Sepolia Testnet (Chain ID 91342) profile.
 * Contract addresses are NOT hardcoded here; supply them via `.env.local`
 * after running `npm run quickstart:verify` in `ammora-examples`.
 */
export const giwaSepolia = defineChain({
  id: 91342,
  name: 'GIWA Sepolia',
  nativeCurrency: {
    name: 'Ether',
    symbol: 'ETH',
    decimals: 18,
  },
  rpcUrls: {
    default: {
      http: [process.env.NEXT_PUBLIC_GIWA_SEPOLIA_RPC_URL || 'https://sepolia-rpc.giwa.io'],
    },
  },
  blockExplorers: {
    default: {
      name: 'GIWA Sepolia Explorer',
      url: process.env.NEXT_PUBLIC_GIWA_SEPOLIA_EXPLORER_URL || 'https://sepolia-explorer.giwa.io',
    },
  },
  testnet: true,
});

export const AMMORA_DEPLOYMENT_PROFILE = {
  chainId: 91342,
  chainName: 'GIWA Sepolia',
  generation: process.env.AMMORA_GIWA_GENERATION || 'auto-route',
  rpcIntervalMs: Number(process.env.AMMORA_RPC_INTERVAL_MS || 600),
  sdkVersion: '0.4.3',
  mathVersion: '0.3.0',
  viemVersion: '2.55.18',
  quoteAssetSymbol: 'WETH',
  quoteAssetDecimals: 18,
  sendEnabled: process.env.AMMORA_SEND === '1',
  registryAddress: process.env.NEXT_PUBLIC_AMMORA_REGISTRY_ADDRESS || '',
  launchFactoryAddress: process.env.NEXT_PUBLIC_AMMORA_LAUNCH_FACTORY_ADDRESS || '',
  configId: process.env.NEXT_PUBLIC_AMMORA_CONFIG_ID || '',
} as const;

export function isAppDemoMode(): boolean {
  return (process.env.NEXT_PUBLIC_APP_MODE || 'demo').toLowerCase() !== 'live';
}

export function getExplorerTxUrl(txHash: string): string {
  const base = giwaSepolia.blockExplorers.default.url.replace(/\/$/, '');
  return `${base}/tx/${txHash}`;
}
