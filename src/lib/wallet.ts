import { createPublicClient, createWalletClient, custom, formatEther, http, type Address, type EIP1193Provider } from 'viem';
import { GIWA_SEPOLIA_CHAIN_HEX, GIWA_SEPOLIA_CHAIN_ID, giwaSepolia } from '@/config/chain';

declare global {
  interface Window {
    ethereum?: EIP1193Provider & {
      on?: (event: string, listener: (...args: unknown[]) => void) => void;
      removeListener?: (event: string, listener: (...args: unknown[]) => void) => void;
    };
  }
}

export function getEthereumProvider(): Window['ethereum'] | null {
  if (typeof window === 'undefined') return null;
  return window.ethereum ?? null;
}

export function shortAddress(address: string): string {
  if (address.length < 10) return address;
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

export async function connectInjectedWallet(): Promise<{ address: Address; chainId: number }> {
  const provider = getEthereumProvider();
  if (!provider) {
    throw new Error('No browser wallet detected. Install MetaMask, Rabby, or Coinbase Wallet, or open this site in your mobile wallet browser.');
  }

  const accounts = (await provider.request({ method: 'eth_requestAccounts' })) as string[];
  const first = accounts?.[0];
  if (!first) {
    throw new Error('No wallet account was authorized.');
  }

  const chainHex = (await provider.request({ method: 'eth_chainId' })) as string;
  const chainId = Number.parseInt(chainHex, 16);

  return {
    address: first as Address,
    chainId: Number.isFinite(chainId) ? chainId : 0,
  };
}

export async function readConnectedChainId(): Promise<number | null> {
  const provider = getEthereumProvider();
  if (!provider) return null;
  try {
    const chainHex = (await provider.request({ method: 'eth_chainId' })) as string;
    const id = Number.parseInt(chainHex, 16);
    return Number.isFinite(id) ? id : null;
  } catch {
    return null;
  }
}

export async function switchOrAddGiwaSepolia(): Promise<number> {
  const provider = getEthereumProvider();
  if (!provider) {
    throw new Error('No browser wallet detected.');
  }

  try {
    await provider.request({
      method: 'wallet_switchEthereumChain',
      params: [{ chainId: GIWA_SEPOLIA_CHAIN_HEX }],
    });
  } catch (err) {
    const code = (err as { code?: number })?.code;
    if (code === 4902) {
      await provider.request({
        method: 'wallet_addEthereumChain',
        params: [
          {
            chainId: GIWA_SEPOLIA_CHAIN_HEX,
            chainName: giwaSepolia.name,
            nativeCurrency: giwaSepolia.nativeCurrency,
            rpcUrls: [...giwaSepolia.rpcUrls.default.http],
            blockExplorerUrls: [giwaSepolia.blockExplorers.default.url],
          },
        ],
      });
    } else {
      throw err;
    }
  }

  const nextId = await readConnectedChainId();
  return nextId ?? GIWA_SEPOLIA_CHAIN_ID;
}

export async function fetchGiwaEthBalance(address: Address): Promise<string> {
  const client = createPublicClient({
    chain: giwaSepolia,
    transport: http(giwaSepolia.rpcUrls.default.http[0]),
  });
  const wei = await client.getBalance({ address });
  const eth = Number(formatEther(wei));
  if (!Number.isFinite(eth)) return formatEther(wei);
  return eth.toFixed(4);
}

export function getGiwaWalletClient() {
  const provider = getEthereumProvider();
  if (!provider) return null;
  return createWalletClient({
    chain: giwaSepolia,
    transport: custom(provider),
  });
}

/**
 * Parameter shape matching Ammora SDK 0.4.3 `launch:create-launch`:
 * `<configId> <name> <symbol> <metadataURI> [decimals]`
 * Note: Exact LaunchFactory ABI encoding should be imported from
 * `@ammora-protocol/sdk` once contract addresses are verified via `quickstart:verify`.
 */
export interface LaunchTransactionDraft {
  configId: string;
  factoryAddress: string;
  name: string;
  symbol: string;
  metadataUri: string;
  decimals: number;
}
