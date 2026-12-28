/**
 * Zero-dependency pure TypeScript ABI encoder/decoder and RPC helpers for
 * Ammora V4 on-chain Curve Swap, Migration, FeeVault Claims, and ERC20/WETH calls.
 *
 * All address, calldata, and value outputs use strict `` `0x${string}` `` typing
 * for compatibility with viem and EIP-1193 `window.ethereum` strict TypeScript checks.
 */

export const GIWA_SEPOLIA_RPC_URL = 'https://sepolia-rpc.giwa.io';
export const GIWA_SEPOLIA_EXPLORER_BASE = 'https://sepolia-explorer.giwa.io';
export const GIWA_WETH_ADDRESS = '0x4200000000000000000000000000000000000006' as `0x${string}`;
export const FEE_VAULT_ADDRESS = '0x414Be4a093fDFd7292dCa95C4D6fdD3905Ee6800' as `0x${string}`;

export const LAST_CURVE_ADDRESS_STORAGE_KEY = 'my_launchpad_last_curve_address';
export const LAST_TOKEN_ADDRESS_STORAGE_KEY = 'my_launchpad_last_token_address';

export const SELECTORS = {
  // Curve (ALCSegmentedPoolV4)
  quoteExactInput: '0xbf211f34',
  swapExactInput: '0xe955c786',
  migrate: '0x8fd3ab80',
  baseToken: '0xc55dae63',
  quoteToken: '0x217a4b70',
  baseReserve: '0xdfdf2a72',
  quoteReserve: '0x9da771f4',
  migrationQuoteThreshold: '0x99d57f8b',
  migrationBaseThreshold: '0xf77cbb56',
  status: '0x200d2ed2',
  // FeeVault
  claimable: '0xd4570c1c',
  claim: '0x21c0b342',
  // Standard ERC20 / WETH
  approve: '0x095ea7b3',
  allowance: '0xdd62ed3e',
  balanceOf: '0x70a08231',
  decimals: '0x313ce567',
  symbol: '0x95d89b41',
  name: '0x06fdde03',
  deposit: '0xd0e30db0',
} as const;

export type CurveReadFn =
  | 'baseToken'
  | 'quoteToken'
  | 'baseReserve'
  | 'quoteReserve'
  | 'migrationQuoteThreshold'
  | 'migrationBaseThreshold'
  | 'status';

export function assertAddress(addr: string, label = 'Address'): `0x${string}` {
  const cleaned = addr.trim();
  if (!/^0x[0-9a-fA-F]{40}$/.test(cleaned)) {
    throw new Error(`${label} must be a valid 20-byte 0x hex address (got "${cleaned || '(empty)'}").`);
  }
  return cleaned as `0x${string}`;
}

function padAddress(addr: string): string {
  return assertAddress(addr).slice(2).toLowerCase().padStart(64, '0');
}

function padUint256(value: bigint): string {
  if (typeof value !== 'bigint' || value < 0n) {
    throw new Error('ABI uint256 value must be a non-negative bigint.');
  }
  const hex = value.toString(16);
  if (hex.length > 64) {
    throw new Error('ABI uint256 value exceeds 256 bits.');
  }
  return hex.padStart(64, '0');
}

function padBool(value: boolean): string {
  return (value ? '1' : '0').padStart(64, '0');
}

export function toHexQuantity(value: bigint): `0x${string}` {
  if (value < 0n) {
    throw new Error('Hex quantity cannot be negative.');
  }
  return `0x${value.toString(16)}` as `0x${string}`;
}

// --- ERC20 / WETH Encoders ---

export function encodeApprove(spender: string, amount: bigint): `0x${string}` {
  return `${SELECTORS.approve}${padAddress(spender)}${padUint256(amount)}` as `0x${string}`;
}

export function encodeAllowance(owner: string, spender: string): `0x${string}` {
  return `${SELECTORS.allowance}${padAddress(owner)}${padAddress(spender)}` as `0x${string}`;
}

export function encodeBalanceOf(account: string): `0x${string}` {
  return `${SELECTORS.balanceOf}${padAddress(account)}` as `0x${string}`;
}

export function encodeDecimals(): `0x${string}` {
  return SELECTORS.decimals as `0x${string}`;
}

export function encodeSymbol(): `0x${string}` {
  return SELECTORS.symbol as `0x${string}`;
}

export function encodeName(): `0x${string}` {
  return SELECTORS.name as `0x${string}`;
}

export function encodeWethDeposit(): `0x${string}` {
  return SELECTORS.deposit as `0x${string}`;
}

// --- Curve Encoders ---

export function encodeCurveQuoteExactInput(amountIn: bigint, baseForQuote: boolean): `0x${string}` {
  return `${SELECTORS.quoteExactInput}${padUint256(amountIn)}${padBool(baseForQuote)}` as `0x${string}`;
}

export function encodeCurveSwapExactInput(
  amountIn: bigint,
  minimumAmountOut: bigint,
  baseForQuote: boolean,
  allowPartialFill: boolean,
  recipient: string,
  deadline: bigint,
): `0x${string}` {
  return (
    `${SELECTORS.swapExactInput}` +
    `${padUint256(amountIn)}` +
    `${padUint256(minimumAmountOut)}` +
    `${padBool(baseForQuote)}` +
    `${padBool(allowPartialFill)}` +
    `${padAddress(recipient)}` +
    `${padUint256(deadline)}`
  ) as `0x${string}`;
}

export function encodeCurveMigrate(): `0x${string}` {
  return SELECTORS.migrate as `0x${string}`;
}

export function encodeCurveRead(fn: CurveReadFn): `0x${string}` {
  return SELECTORS[fn] as `0x${string}`;
}

// --- FeeVault Encoders ---

export function encodeFeeVaultClaimable(token: string, beneficiary: string): `0x${string}` {
  return `${SELECTORS.claimable}${padAddress(token)}${padAddress(beneficiary)}` as `0x${string}`;
}

export function encodeFeeVaultClaim(token: string, recipient: string): `0x${string}` {
  return `${SELECTORS.claim}${padAddress(token)}${padAddress(recipient)}` as `0x${string}`;
}

// --- ABI Decoders & Unit Helpers ---

export function decodeUint256(hex: string): bigint {
  const cleaned = hex.trim();
  if (!cleaned || cleaned === '0x') return 0n;
  const body = cleaned.startsWith('0x') ? cleaned.slice(2) : cleaned;
  const firstWord = body.slice(0, 64);
  if (!firstWord || !/^[0-9a-fA-F]+$/.test(firstWord)) return 0n;
  return BigInt(`0x${firstWord}`);
}

export function decodeAddress(hex: string): `0x${string}` {
  const cleaned = hex.trim();
  const body = cleaned.startsWith('0x') ? cleaned.slice(2) : cleaned;
  if (body.length < 64) {
    return '0x0000000000000000000000000000000000000000' as `0x${string}`;
  }
  const addrHex = body.slice(24, 64);
  return `0x${addrHex}` as `0x${string}`;
}

export const decodeAbiString = decodeString;

export function decodeString(hex: string): string {
  const cleaned = hex.trim();
  const body = cleaned.startsWith('0x') ? cleaned.slice(2) : cleaned;
  if (!body || body.length < 64) return '';
  try {
    // Dynamic ABI string: word0 = offset, word1 = length, word2+ = UTF-8 bytes
    if (body.length >= 128) {
      const len = Number(BigInt(`0x${body.slice(64, 128)}`));
      if (len >= 0 && 128 + len * 2 <= body.length) {
        const bytesHex = body.slice(128, 128 + len * 2);
        const bytes = new Uint8Array(len);
        for (let i = 0; i < len; i++) {
          bytes[i] = Number.parseInt(bytesHex.slice(i * 2, i * 2 + 2), 16);
        }
        return new TextDecoder().decode(bytes).replace(/\0/g, '').trim();
      }
    }
    // Fallback for bytes32-encoded symbols
    const raw = body.slice(0, 64);
    const bytes = new Uint8Array(32);
    for (let i = 0; i < 32; i++) {
      bytes[i] = Number.parseInt(raw.slice(i * 2, i * 2 + 2), 16);
    }
    return new TextDecoder().decode(bytes).replace(/\0/g, '').trim();
  } catch {
    return '';
  }
}

export function parseUnits(value: string, decimals: number): bigint {
  const trimmed = value.trim();
  if (!trimmed) return 0n;
  if (!/^\d+(\.\d+)?$/.test(trimmed)) {
    throw new Error(`Invalid numeric amount: "${trimmed}".`);
  }
  const [wholePart = '0', fracPart = ''] = trimmed.split('.');
  const paddedFrac = fracPart.slice(0, decimals).padEnd(decimals, '0');
  return BigInt(wholePart) * 10n ** BigInt(decimals) + BigInt(paddedFrac || '0');
}

export function formatUnits(value: bigint, decimals: number, maxFractionDigits = 6): string {
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const base = 10n ** BigInt(decimals);
  const whole = abs / base;
  const frac = abs % base;
  if (frac === 0n || maxFractionDigits <= 0) {
    return `${negative ? '-' : ''}${whole.toString()}`;
  }
  const fracStr = frac
    .toString()
    .padStart(decimals, '0')
    .slice(0, maxFractionDigits)
    .replace(/0+$/, '');
  return `${negative ? '-' : ''}${whole.toString()}${fracStr ? `.${fracStr}` : ''}`;
}

export function curveStatusLabel(status: number): string {
  if (status === 1) return 'Active';
  if (status === 2) return 'ReadyToMigrate';
  if (status === 3) return 'Migrated';
  return `Unknown (${status})`;
}

// --- RPC & Receipt Helpers ---

export interface TransactionReceiptResult {
  status?: string;
  blockNumber?: string;
  logs?: ReadonlyArray<{
    address?: string;
    topics?: ReadonlyArray<string>;
    data?: string;
  }>;
}

interface Eip1193Like {
  request: (args: { method: string; params?: unknown[] | Record<string, unknown> }) => Promise<unknown>;
}

function getWindowEthereum(): Eip1193Like | null {
  if (typeof window === 'undefined') return null;
  const eth = (window as unknown as { ethereum?: Eip1193Like }).ethereum;
  return eth && typeof eth.request === 'function' ? eth : null;
}

export async function ethCall(
  to: string,
  data: `0x${string}`,
  rpcUrl: string = GIWA_SEPOLIA_RPC_URL,
): Promise<`0x${string}`> {
  const target = assertAddress(to, 'Contract address');
  const eth = getWindowEthereum();
  if (eth) {
    try {
      const res = (await eth.request({
        method: 'eth_call',
        params: [{ to: target, data }, 'latest'],
      })) as string;
      if (typeof res === 'string' && res.startsWith('0x')) {
        return res as `0x${string}`;
      }
    } catch {
      // fall through to public HTTP RPC
    }
  }

  const response = await fetch(rpcUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: Date.now(),
      method: 'eth_call',
      params: [{ to: target, data }, 'latest'],
    }),
  });
  const json = (await response.json()) as { result?: string; error?: { message?: string } };
  if (json.error) {
    throw new Error(json.error.message || 'eth_call failed on GIWA Sepolia RPC.');
  }
  const result = json.result ?? '0x';
  return (result.startsWith('0x') ? result : `0x${result}`) as `0x${string}`;
}

export async function waitForReceipt(
  txHash: `0x${string}`,
  maxAttempts = 60,
  intervalMs = 2000,
  rpcUrl: string = GIWA_SEPOLIA_RPC_URL,
): Promise<TransactionReceiptResult | null> {
  const eth = getWindowEthereum();
  for (let i = 0; i < maxAttempts; i++) {
    let receipt: TransactionReceiptResult | null = null;
    if (eth) {
      try {
        receipt = (await eth.request({
          method: 'eth_getTransactionReceipt',
          params: [txHash],
        })) as TransactionReceiptResult | null;
      } catch {
        receipt = null;
      }
    }
    if (!receipt) {
      try {
        const res = await fetch(rpcUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: Date.now(),
            method: 'eth_getTransactionReceipt',
            params: [txHash],
          }),
        });
        const json = (await res.json()) as { result?: TransactionReceiptResult | null };
        receipt = json.result ?? null;
      } catch {
        receipt = null;
      }
    }
    if (receipt && receipt.blockNumber) {
      return receipt;
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  return null;
}
