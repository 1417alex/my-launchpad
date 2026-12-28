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
 * Verified official GIWA Sepolia auto-route contract defaults
 * (`v4-auto-route-20260917`, verified via `npm run quickstart:verify` at block 45130398
 * and https://docs.ammora.org/guides/fee-sharing).
 * All remain overridable via NEXT_PUBLIC_AMMORA_* environment variables.
 */
export const AMMORA_GIWA_LAUNCH_FACTORY_DEFAULT = '0x35353a2Dab7426EcCAe6f5FB267702a542ab68fA';
export const AMMORA_GIWA_FEE_VAULT_DEFAULT = '0x414Be4a093fDFd7292dCa95C4D6fdD3905Ee6800';
export const AMMORA_GIWA_CONFIG_REGISTRY_DEFAULT = '0x6d043014972b87406C4757a5f2d655A24e0b0aF9';

/**
 * Verified reference implementation addresses from `quickstart:verify` (block 45130398).
 */
export const AMMORA_GIWA_TOKEN_IMPL_DEFAULT = '0xdc578698C39E874eE5df1e12FD68F9ad38A4b4CA';
export const AMMORA_GIWA_CURVE_IMPL_DEFAULT = '0x014133029714f185D976549Dd4Ea2d6Aca9EC031';

/**
 * Blocked Config IDs per docs.ammora.org new-launch safety guidance.
 */
export const BLOCKED_NEW_LAUNCH_CONFIG_IDS = new Set(['6']);

/**
 * Local browser storage key holding a wallet-registered Config ID
 * confirmed on GIWA Sepolia directly via MetaMask / Rabby.
 */
export const REGISTERED_CONFIG_ID_STORAGE_KEY = 'my_launchpad_registered_config_id';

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
  registryAddress: (
    process.env.NEXT_PUBLIC_AMMORA_REGISTRY_ADDRESS || AMMORA_GIWA_CONFIG_REGISTRY_DEFAULT
  ).trim(),
  launchFactoryAddress: (
    process.env.NEXT_PUBLIC_AMMORA_LAUNCH_FACTORY_ADDRESS || AMMORA_GIWA_LAUNCH_FACTORY_DEFAULT
  ).trim(),
  feeVaultAddress: (
    process.env.NEXT_PUBLIC_AMMORA_FEE_VAULT_ADDRESS || AMMORA_GIWA_FEE_VAULT_DEFAULT
  ).trim(),
  tokenImplAddress: AMMORA_GIWA_TOKEN_IMPL_DEFAULT,
  curveImplAddress: AMMORA_GIWA_CURVE_IMPL_DEFAULT,
  configId: (process.env.NEXT_PUBLIC_AMMORA_CONFIG_ID || '').trim(),
} as const;

export function isBlockedLaunchConfigId(configId: string): boolean {
  return BLOCKED_NEW_LAUNCH_CONFIG_IDS.has(configId.trim());
}

/**
 * Returns only the environment variables that still lack a verified value.
 * LaunchFactory, FeeVault, and ConfigRegistry all have verified GIWA Sepolia
 * auto-route defaults built in.
 */
export function getMissingDeploymentEnvVars(overrideConfigId?: string): string[] {
  const effectiveConfigId = (overrideConfigId || AMMORA_DEPLOYMENT_PROFILE.configId).trim();
  const missing: string[] = [];
  if (!effectiveConfigId) {
    missing.push('NEXT_PUBLIC_AMMORA_CONFIG_ID');
  }
  return missing;
}

export function isOnChainLaunchConfigured(overrideConfigId?: string): boolean {
  const effectiveConfigId = (overrideConfigId || AMMORA_DEPLOYMENT_PROFILE.configId).trim();
  return Boolean(
    AMMORA_DEPLOYMENT_PROFILE.launchFactoryAddress &&
      effectiveConfigId &&
      !isBlockedLaunchConfigId(effectiveConfigId),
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
