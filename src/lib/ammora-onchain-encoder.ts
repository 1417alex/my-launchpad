/**
 * Zero-dependency pure TypeScript ABI encoder/decoder and rate-limit-safe RPC helpers for
 * Ammora V4 on-chain Curve Swap, Migration, FeeVault Claims, and ERC20/WETH calls.
 *
 * All address, calldata, and value outputs use strict `` `0x${string}` `` typing
 * for compatibility with viem and EIP-1193 `window.ethereum` strict TypeScript checks.
 */

export const GIWA_SEPOLIA_RPC_URL = 'https://sepolia-rpc.giwa.io';
export const GIWA_SEPOLIA_EXPLORER_BASE = 'https://sepolia-explorer.giwa.io';
export const GIWA_WETH_ADDRESS = '0x4200000000000000000000000000000000000006' as `0x${string}`;
export const FEE_VAULT_ADDRESS = '0x414Be4a093fDFd7292dCa95C4D6fdD3905Ee6800' as `0x${string}`;
export const AMMORA_GIWA_YIELD_VAULT_FACTORY = '0x9f37ab9afba33ca28ea28327f0946343ee301c7f' as `0x${string}`;
export const AMMORA_GIWA_ALMM_POSITION_MANAGER = '0xcde333bfa48ba90e6a6db75775488ac34d03e2c8' as `0x${string}`;
export const AMMORA_GIWA_CLV3_POSITION_MANAGER = '0x089163706d9956d7baeCeDF4eAb4aD6CcE7Ca2D6' as `0x${string}`;
export const AMMORA_GIWA_CLV3_FACTORY = '0x9eBD78f3839996014238728b4c9C2f2A4e6759Cb' as `0x${string}`;
export const CLV3_POOL_CREATED_TOPIC0 =
  '0x603c8d385d85729ac8ef25727455e64fc0f527ff08923c2d0f29291afb5a8883' as `0x${string}`;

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
  withdraw: '0x2e1a7d4d',
  // Ammora AStake Vault
  aStakeToken: '0x51ed6a30',
  aStakeRewardTokenA: '0x6b8ba92c',
  aStakeRewardTokenB: '0xaa7b83e3',
  aStakeTotalStaked: '0x817b1cd2',
  aStakeUnstakeLockDuration: '0xcaa07280',
  aStakePaused: '0xbbb781cc',
  aStakeAccounts: '0xe57466fd',
  aStakePendingRewards: '0x31d7a262',
  aStakeStake: '0xa694fc3a',
  aStakeRequestUnstake: '0x23095721',
  aStakeWithdrawUnstake: '0xac964697',
  aStakeCancelUnstake: '0x2b187b2b',
  aStakeClaim: '0x1e83409a',
  // Ammora AYVaultFactory & AYVault
  ayVaultCreate: '0xd60a0bc2',
  ayVaultAsset: '0x38d52e0f',
  ayVaultTotalAssets: '0x01e1d114',
  ayVaultIdleAssets: '0xe16b03a3',
  ayVaultPreviewDeposit: '0xef8b30f7',
  ayVaultPreviewRedeem: '0x4cdad506',
  ayVaultDeposit: '0xbc157ac1',
  ayVaultRedeem: '0x54a52451',
  // Ammora ALMM PositionManager
  almmCreatePosition: '0x35286dd4',
  almmAddLiquidityToPosition: '0x8a5b1eaa',
  almmRemoveLiquidity: '0x5e1cf87b',
  // Ammora Concentrated V3 PositionManager (ARLConcentratedPositionManagerV3)
  clv3CreatePositionAndAddLiquidity: '0x191d976d',
  clv3AddLiquidityToPosition: '0x23247f74',
  clv3RemoveLiquidity: '0xf7f4925d',
  clv3RemoveAllLiquidityAndClosePosition: '0xc449d2a7',
  clv3ClaimPositionFees: '0xca76e7d1',
  clv3TotalPositionLiquidity: '0xd7d1a020',
  erc721OwnerOf: '0x6352211e',
  clv3GetPosition: '0xeb02c301',
  clv3IsPool: '0x5b16ebb7',
} as const;

/** Verified Keccak-256 4-byte selectors for probing a graduated curve's ALMM pool address. */
export const CURVE_POOL_GETTER_SELECTORS = [
  '0x16f0115b', // pool()
  '0x81975f28', // migratedPool()
  '0xe9c1e775', // almmPool()
  '0x35deefb7', // graduatedPool()
  '0x1899b506', // ammPool()
  '0x13cd9aeb', // destinationPool()
  '0xe60e2417', // targetPool()
  '0x3737bcb4', // lpPool()
] as const;

/** Verified Keccak-256 4-byte selectors for probing an ALMM pool's active bin ID (int24). */
export const ALMM_ACTIVE_BIN_SELECTORS = [
  '0xaeffe6a0', // activeBinId()
  '0x65adb7c8', // activeId()
  '0xdbe65edc', // getActiveId()
  '0x56cf80a2', // currentBinId()
  '0xa625f787', // activeBin()
] as const;

export type CurveReadFn =
  | 'baseToken'
  | 'quoteToken'
  | 'baseReserve'
  | 'quoteReserve'
  | 'migrationQuoteThreshold'
  | 'migrationBaseThreshold'
  | 'status';

export const RPC_BUSY_MSG = 'GIWA public RPC is busy — wait a few seconds and retry.';

export function isRateLimitError(msg: string): boolean {
  return /over rate limit|rate limit|too many requests|429/i.test(msg);
}

export function friendlyRpcError(err: unknown, fallback: string): string {
  const code = (err as { code?: number })?.code;
  if (code === 4001) return 'Transaction canceled in wallet.';
  const raw = err instanceof Error ? err.message : String(err ?? '');
  if (isRateLimitError(raw)) return RPC_BUSY_MSG;
  return raw || fallback;
}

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

export function encodeWethWithdraw(amount: bigint): `0x${string}` {
  return `${SELECTORS.withdraw}${padUint256(amount)}` as `0x${string}`;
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

// --- Ammora AStake Encoders ---

export type AStakeReadSelector =
  | typeof SELECTORS.aStakeToken
  | typeof SELECTORS.aStakeRewardTokenA
  | typeof SELECTORS.aStakeRewardTokenB
  | typeof SELECTORS.aStakeTotalStaked
  | typeof SELECTORS.aStakeUnstakeLockDuration
  | typeof SELECTORS.aStakePaused;

export function encodeAStakeRead(selector: AStakeReadSelector): `0x${string}` {
  return selector as `0x${string}`;
}

export function encodeAStakeAccount(account: string): `0x${string}` {
  return `${SELECTORS.aStakeAccounts}${padAddress(account)}` as `0x${string}`;
}

export function encodeAStakePendingRewards(account: string): `0x${string}` {
  return `${SELECTORS.aStakePendingRewards}${padAddress(account)}` as `0x${string}`;
}

export function encodeAStakeStake(amount: bigint): `0x${string}` {
  return `${SELECTORS.aStakeStake}${padUint256(amount)}` as `0x${string}`;
}

export function encodeAStakeRequestUnstake(amount: bigint): `0x${string}` {
  return `${SELECTORS.aStakeRequestUnstake}${padUint256(amount)}` as `0x${string}`;
}

export function encodeAStakeWithdrawUnstake(requestId: bigint): `0x${string}` {
  return `${SELECTORS.aStakeWithdrawUnstake}${padUint256(requestId)}` as `0x${string}`;
}

export function encodeAStakeCancelUnstake(requestId: bigint): `0x${string}` {
  return `${SELECTORS.aStakeCancelUnstake}${padUint256(requestId)}` as `0x${string}`;
}

export function encodeAStakeClaim(recipient: string): `0x${string}` {
  return `${SELECTORS.aStakeClaim}${padAddress(recipient)}` as `0x${string}`;
}

export function decodeUint256Pair(hex: string): [bigint, bigint] {
  const cleaned = hex.trim();
  const body = cleaned.startsWith('0x') ? cleaned.slice(2) : cleaned;
  if (body.length < 128 || !/^[0-9a-fA-F]+$/.test(body.slice(0, 128))) {
    return [0n, 0n];
  }
  return [BigInt(`0x${body.slice(0, 64)}`), BigInt(`0x${body.slice(64, 128)}`)];
}

// --- Ammora AYVaultFactory & AYVault Encoders ---

export type AYVaultReadSelector =
  | typeof SELECTORS.ayVaultAsset
  | typeof SELECTORS.ayVaultTotalAssets
  | typeof SELECTORS.ayVaultIdleAssets;

export function encodeAYVaultRead(selector: AYVaultReadSelector): `0x${string}` {
  return selector as `0x${string}`;
}

export function encodeAYVaultPreviewDeposit(assets: bigint): `0x${string}` {
  return `${SELECTORS.ayVaultPreviewDeposit}${padUint256(assets)}` as `0x${string}`;
}

export function encodeAYVaultPreviewRedeem(shares: bigint): `0x${string}` {
  return `${SELECTORS.ayVaultPreviewRedeem}${padUint256(shares)}` as `0x${string}`;
}

export function encodeAYVaultDeposit(
  assets: bigint,
  receiver: string,
  minShares: bigint,
): `0x${string}` {
  return `${SELECTORS.ayVaultDeposit}${padUint256(assets)}${padAddress(receiver)}${padUint256(minShares)}` as `0x${string}`;
}

export function encodeAYVaultRedeem(
  shares: bigint,
  receiver: string,
  owner: string,
  minAssets: bigint,
  maxStrategies: number = 16,
): `0x${string}` {
  if (!Number.isInteger(maxStrategies) || maxStrategies < 0 || maxStrategies > 255) {
    throw new Error('maxStrategies must be an integer between 0 and 255 (uint8).');
  }
  return (
    `${SELECTORS.ayVaultRedeem}` +
    `${padUint256(shares)}` +
    `${padAddress(receiver)}` +
    `${padAddress(owner)}` +
    `${padUint256(minAssets)}` +
    `${padUint256(BigInt(maxStrategies))}`
  ) as `0x${string}`;
}

export function encodeAYVaultFactoryCreateVault(params: {
  asset: string;
  operator: string;
  guardian: string;
  feeRecipient: string;
  performanceFeeBps: number;
  unlockSeconds: number;
  saltHex32?: string;
}): `0x${string}` {
  const {
    asset,
    operator,
    guardian,
    feeRecipient,
    performanceFeeBps,
    unlockSeconds,
    saltHex32,
  } = params;
  if (!Number.isInteger(performanceFeeBps) || performanceFeeBps < 0 || performanceFeeBps > 65535) {
    throw new Error('performanceFeeBps must be an integer between 0 and 65535 (uint16).');
  }
  if (!Number.isInteger(unlockSeconds) || unlockSeconds < 0 || unlockSeconds > 0xffffffff) {
    throw new Error('unlockSeconds must be a valid uint32 integer.');
  }
  let saltBody: string;
  if (saltHex32 && saltHex32.trim()) {
    const cleaned = saltHex32.trim().startsWith('0x') ? saltHex32.trim().slice(2) : saltHex32.trim();
    if (!/^[0-9a-fA-F]{64}$/.test(cleaned)) {
      throw new Error('saltHex32 must be a 32-byte (64 hex char) value.');
    }
    saltBody = cleaned.toLowerCase();
  } else {
    saltBody = '0'.repeat(64);
  }
  return (
    `${SELECTORS.ayVaultCreate}` +
    `${padAddress(asset)}` +
    `${padAddress(operator)}` +
    `${padAddress(guardian)}` +
    `${padAddress(feeRecipient)}` +
    `${padUint256(BigInt(performanceFeeBps))}` +
    `${padUint256(BigInt(unlockSeconds))}` +
    `${saltBody}`
  ) as `0x${string}`;
}

// --- Ammora ALMM PositionManager Encoders ---

export interface AlmmBinDeposit {
  binId: number;
  baseAmount: bigint;
  quoteAmount: bigint;
  minimumShares: bigint;
}

export function encodeInt24(value: number): string {
  if (!Number.isInteger(value) || value < -8388608 || value > 8388607) {
    throw new Error(`binId must be an int24 integer between -8388608 and 8388607 (got ${value}).`);
  }
  const big = BigInt(value);
  const twosComplement = big < 0n ? (1n << 256n) + big : big;
  return twosComplement.toString(16).padStart(64, '0');
}

function encodeBinDepositTuple(dep: AlmmBinDeposit): string {
  const maxUint128 = (1n << 128n) - 1n;
  if (dep.baseAmount < 0n || dep.baseAmount > maxUint128) {
    throw new Error('baseAmount must fit in uint128.');
  }
  if (dep.quoteAmount < 0n || dep.quoteAmount > maxUint128) {
    throw new Error('quoteAmount must fit in uint128.');
  }
  return (
    encodeInt24(dep.binId) +
    padUint256(dep.baseAmount) +
    padUint256(dep.quoteAmount) +
    padUint256(dep.minimumShares)
  );
}

export function encodeAlmmCreatePosition(params: {
  pool: string;
  deposits: AlmmBinDeposit[];
  recipient: string;
  deadline: bigint;
}): `0x${string}` {
  const { pool, deposits, recipient, deadline } = params;
  if (!deposits.length) {
    throw new Error('At least one bin deposit is required.');
  }
  const head =
    padAddress(pool) +
    padUint256(0x80n) +
    padAddress(recipient) +
    padUint256(deadline);
  const tail =
    padUint256(BigInt(deposits.length)) +
    deposits.map(encodeBinDepositTuple).join('');
  return `${SELECTORS.almmCreatePosition}${head}${tail}` as `0x${string}`;
}

export function encodeAlmmAddLiquidityToPosition(params: {
  tokenId: bigint;
  deposits: AlmmBinDeposit[];
  deadline: bigint;
}): `0x${string}` {
  const { tokenId, deposits, deadline } = params;
  if (!deposits.length) {
    throw new Error('At least one bin deposit is required.');
  }
  const head =
    padUint256(tokenId) +
    padUint256(0x60n) +
    padUint256(deadline);
  const tail =
    padUint256(BigInt(deposits.length)) +
    deposits.map(encodeBinDepositTuple).join('');
  return `${SELECTORS.almmAddLiquidityToPosition}${head}${tail}` as `0x${string}`;
}

export function encodeAlmmRemoveLiquidity(params: {
  tokenId: bigint;
  maxBins: number;
  recipient: string;
  deadline: bigint;
}): `0x${string}` {
  const { tokenId, maxBins, recipient, deadline } = params;
  if (!Number.isInteger(maxBins) || maxBins < 0 || maxBins > 65535) {
    throw new Error('maxBins must be an integer between 0 and 65535 (uint16).');
  }
  return (
    `${SELECTORS.almmRemoveLiquidity}` +
    `${padUint256(tokenId)}` +
    `${padUint256(BigInt(maxBins))}` +
    `${padAddress(recipient)}` +
    `${padUint256(deadline)}`
  ) as `0x${string}`;
}

// --- Ammora CL-V3 PositionManager (ARLConcentratedPositionManagerV3) Encoders ---

export function encodeClv3CreatePositionAndAddLiquidity(params: {
  pool: string;
  baseAmount: bigint;
  quoteAmount: bigint;
  minimumLiquidity: bigint;
  recipient: string;
  deadline: bigint;
}): `0x${string}` {
  const { pool, baseAmount, quoteAmount, minimumLiquidity, recipient, deadline } = params;
  return (
    `${SELECTORS.clv3CreatePositionAndAddLiquidity}` +
    `${padAddress(pool)}` +
    `${padUint256(baseAmount)}` +
    `${padUint256(quoteAmount)}` +
    `${padUint256(minimumLiquidity)}` +
    `${padAddress(recipient)}` +
    `${padUint256(deadline)}`
  ) as `0x${string}`;
}

export function encodeClv3AddLiquidityToPosition(params: {
  tokenId: bigint;
  baseAmount: bigint;
  quoteAmount: bigint;
  minimumLiquidity: bigint;
  deadline: bigint;
}): `0x${string}` {
  const { tokenId, baseAmount, quoteAmount, minimumLiquidity, deadline } = params;
  return (
    `${SELECTORS.clv3AddLiquidityToPosition}` +
    `${padUint256(tokenId)}` +
    `${padUint256(baseAmount)}` +
    `${padUint256(quoteAmount)}` +
    `${padUint256(minimumLiquidity)}` +
    `${padUint256(deadline)}`
  ) as `0x${string}`;
}

export function encodeClv3RemoveLiquidity(params: {
  tokenId: bigint;
  liquidity: bigint;
  minimumBaseAmount: bigint;
  minimumQuoteAmount: bigint;
  recipient: string;
  deadline: bigint;
}): `0x${string}` {
  const { tokenId, liquidity, minimumBaseAmount, minimumQuoteAmount, recipient, deadline } = params;
  return (
    `${SELECTORS.clv3RemoveLiquidity}` +
    `${padUint256(tokenId)}` +
    `${padUint256(liquidity)}` +
    `${padUint256(minimumBaseAmount)}` +
    `${padUint256(minimumQuoteAmount)}` +
    `${padAddress(recipient)}` +
    `${padUint256(deadline)}`
  ) as `0x${string}`;
}

export function encodeClv3RemoveAllLiquidityAndClosePosition(params: {
  tokenId: bigint;
  minimumBaseAmount: bigint;
  minimumQuoteAmount: bigint;
  recipient: string;
  deadline: bigint;
}): `0x${string}` {
  const { tokenId, minimumBaseAmount, minimumQuoteAmount, recipient, deadline } = params;
  return (
    `${SELECTORS.clv3RemoveAllLiquidityAndClosePosition}` +
    `${padUint256(tokenId)}` +
    `${padUint256(minimumBaseAmount)}` +
    `${padUint256(minimumQuoteAmount)}` +
    `${padAddress(recipient)}` +
    `${padUint256(deadline)}`
  ) as `0x${string}`;
}

export function encodeClv3ClaimPositionFees(params: {
  tokenId: bigint;
  recipient: string;
}): `0x${string}` {
  const { tokenId, recipient } = params;
  return (
    `${SELECTORS.clv3ClaimPositionFees}` +
    `${padUint256(tokenId)}` +
    `${padAddress(recipient)}`
  ) as `0x${string}`;
}

export function encodeClv3TotalPositionLiquidity(tokenId: bigint): `0x${string}` {
  return `${SELECTORS.clv3TotalPositionLiquidity}${padUint256(tokenId)}` as `0x${string}`;
}

export function encodeErc721OwnerOf(tokenId: bigint): `0x${string}` {
  return `${SELECTORS.erc721OwnerOf}${padUint256(tokenId)}` as `0x${string}`;
}

export function encodeClv3GetPosition(tokenId: bigint): `0x${string}` {
  return `${SELECTORS.clv3GetPosition}${padUint256(tokenId)}` as `0x${string}`;
}

export function encodeClv3FactoryIsPool(pool: string): `0x${string}` {
  return `${SELECTORS.clv3IsPool}${padAddress(pool)}` as `0x${string}`;
}

// --- ABI Decoders & Unit Helpers ---

export interface QuoteExactInputResult {
  amountIn: bigint;
  amountOut: bigint;
  amountLeft: bigint;
  nextSqrtPrice: bigint;
  fee: bigint;
}

/**
 * Strictly decodes `quoteExactInput(uint256,bool)` return payload:
 * `(tuple(uint256 amountIn, uint256 amountOut, uint256 amountLeft, uint128 nextSqrtPrice) result, uint256 fee)`
 * All 5 words are flat 32-byte static ABI values (no dynamic offset).
 */
export function decodeQuoteExactInput(hex: string): QuoteExactInputResult {
  const cleaned = hex.trim();
  const body = cleaned.startsWith('0x') ? cleaned.slice(2) : cleaned;
  if (body.length < 320 || !/^[0-9a-fA-F]+$/.test(body.slice(0, 320))) {
    throw new Error(
      `Invalid quoteExactInput return data: expected at least 5 32-byte ABI words (got ${body.length} hex chars).`,
    );
  }
  const word = (i: number): bigint => BigInt(`0x${body.slice(i * 64, (i + 1) * 64)}`);
  return {
    amountIn: word(0),
    amountOut: word(1),
    amountLeft: word(2),
    nextSqrtPrice: word(3),
    fee: word(4),
  };
}

/** Decodes a signed ABI int24 word into a JavaScript integer, or null if invalid/empty. */
export function decodeInt24(hex: string): number | null {
  const cleaned = hex.trim();
  if (!cleaned || cleaned === '0x') return null;
  const body = cleaned.startsWith('0x') ? cleaned.slice(2) : cleaned;
  if (body.length < 64 || !/^[0-9a-fA-F]+$/.test(body.slice(0, 64))) return null;
  const raw = BigInt(`0x${body.slice(0, 64)}`);
  const two256 = 1n << 256n;
  const signed = raw >= 1n << 255n ? raw - two256 : raw;
  if (signed < -8388608n || signed > 8388607n) return null;
  return Number(signed);
}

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

/**
 * Formats a WETH reserve (18 decimals) without silently truncating small non-zero
 * testnet balances to "0". Shows up to 4 decimals for >= 0.0001 WETH, and keeps
 * up to 3 significant digits for smaller non-zero reserves (max 12 decimals).
 */
export function formatWethReserve(value: bigint): string {
  if (value === 0n) return '0';
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const base = 10n ** 18n;
  const whole = abs / base;
  if (whole > 0n || abs >= 10n ** 14n) {
    return formatUnits(value, 18, 4);
  }
  const padded = (abs % base).toString().padStart(18, '0');
  const firstNonZero = padded.search(/[1-9]/);
  if (firstNonZero < 0) return '0';
  const cut = Math.min(18, firstNonZero + 3);
  const trimmed = padded.slice(0, cut).replace(/0+$/, '');
  if (!trimmed) return '<0.00000001';
  return `${negative ? '-' : ''}0.${trimmed}`;
}

export function curveStatusLabel(status: number): string {
  if (status === 1) return 'Active';
  if (status === 2) return 'ReadyToMigrate';
  if (status === 3) return 'Migrated';
  return `Unknown (${status})`;
}

// --- Serialized Rate-Limit-Safe RPC Queue ---

const RPC_MIN_GAP_MS = 220;
const RPC_RETRY_BACKOFF_MS = 900;
const RPC_REQUEST_TIMEOUT_MS = 12_000;

let rpcQueue: Promise<void> = Promise.resolve();
let lastRpcAt = 0;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Serializes HTTP JSON-RPC calls with ~220 ms spacing and a single retry
 * with backoff on HTTP 429 or "over rate limit" responses so GIWA Sepolia's
 * public endpoint stays responsive and does not block wallet nonces.
 */
export function queuedRpcPost<T>(
  method: string,
  params: unknown[],
  rpcUrl: string = GIWA_SEPOLIA_RPC_URL,
): Promise<T> {
  const run = async (): Promise<T> => {
    for (let attempt = 0; attempt < 2; attempt++) {
      const waitMs = RPC_MIN_GAP_MS - (Date.now() - lastRpcAt);
      if (waitMs > 0) {
        await sleep(waitMs);
      }
      lastRpcAt = Date.now();

      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timeoutId = controller
        ? setTimeout(() => controller.abort(), RPC_REQUEST_TIMEOUT_MS)
        : null;
      let res: Response;
      try {
        res = await fetch(rpcUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller?.signal,
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: Date.now() + Math.floor(Math.random() * 1000),
            method,
            params,
          }),
        });
      } catch (fetchErr) {
        const isAbort =
          (fetchErr as { name?: string })?.name === 'AbortError' ||
          /abort|timeout/i.test(fetchErr instanceof Error ? fetchErr.message : String(fetchErr ?? ''));
        if (isAbort) {
          throw new Error(`GIWA RPC timeout after ${Math.round(RPC_REQUEST_TIMEOUT_MS / 1000)}s (${method}).`);
        }
        throw fetchErr;
      } finally {
        if (timeoutId !== null) clearTimeout(timeoutId);
      }

      if (res.status === 429) {
        if (attempt === 0) {
          await sleep(RPC_RETRY_BACKOFF_MS);
          continue;
        }
        throw new Error(RPC_BUSY_MSG);
      }

      if (!res.ok) {
        throw new Error(`RPC HTTP ${res.status}`);
      }

      const json = (await res.json()) as { result?: T; error?: { message?: string } };
      if (json.error) {
        const msg = json.error.message || `RPC error in ${method}`;
        if (attempt === 0 && isRateLimitError(msg)) {
          await sleep(RPC_RETRY_BACKOFF_MS);
          continue;
        }
        throw new Error(isRateLimitError(msg) ? RPC_BUSY_MSG : msg);
      }
      return json.result as T;
    }
    throw new Error(RPC_BUSY_MSG);
  };

  const resultPromise = rpcQueue.then(run, run);
  rpcQueue = resultPromise.then(
    () => undefined,
    () => undefined,
  );
  return resultPromise;
}

/**
 * Extracts a human-readable revert reason from EIP-1193 / JSON-RPC errors,
 * decoding standard Solidity `Error(string)` (`0x08c379a0`) and `Panic(uint256)` (`0x4e487b71`).
 */
export function decodeRevertReason(err: unknown): string | null {
  const errObj = err as {
    message?: string;
    data?: unknown;
    error?: { message?: string; data?: unknown };
  } | null;

  // Try extracting hex revert data if attached directly
  let hexData = '';
  const candidates = [
    errObj?.data,
    (errObj?.data as { data?: unknown } | undefined)?.data,
    errObj?.error?.data,
  ];
  for (const c of candidates) {
    if (typeof c === 'string' && /^0x[0-9a-fA-F]{8,}$/.test(c.trim())) {
      hexData = c.trim();
      break;
    }
  }

  const rawMsg =
    (typeof errObj?.error?.message === 'string' && errObj.error.message) ||
    (typeof errObj?.message === 'string' && errObj.message) ||
    '';

  if (!hexData) {
    const match = rawMsg.match(/0x[0-9a-fA-F]{8,}/);
    if (match) hexData = match[0];
  }

  if (hexData.startsWith('0x08c379a0') && hexData.length >= 138) {
    const decoded = decodeString(`0x${hexData.slice(10)}`);
    if (decoded) return decoded;
  }

  if (hexData.startsWith('0x4e487b71') && hexData.length >= 74) {
    const code = Number(decodeUint256(`0x${hexData.slice(10)}`));
    const panicMap: Record<number, string> = {
      0x01: 'Assertion failed',
      0x11: 'Arithmetic overflow/underflow',
      0x12: 'Division or modulo by zero',
      0x32: 'Array index out of bounds',
      0x41: 'Out of memory',
    };
    return panicMap[code] ? `Panic: ${panicMap[code]} (0x${code.toString(16)})` : `Panic code 0x${code.toString(16)}`;
  }

  if (hexData.length >= 10) {
    const selector = hexData.slice(0, 10).toLowerCase();
    const knownCustom: Record<string, string> = {
      '0xfb8f41b2': 'ERC20InsufficientAllowance — approve the contract first.',
      '0xe450d38c': 'ERC20InsufficientBalance — wallet balance is lower than amount.',
      '0x94280d62': 'Slippage exceeded — output fell below minAmountOut. Try a higher slippage preset.',
      '0x2083cd40': 'InvalidPool — this pool address is not registered on the CL-V3 PositionManager.',
      '0xce7e065e': 'InvalidPosition — this Position ID is invalid or already closed.',
      '0x1ab7da6b': 'DeadlineExpired — transaction deadline expired; please retry.',
      '0x5582f6b2': 'InsufficientUnlockedLiquidity — not enough unlocked liquidity in this position.',
      '0x9c8d2cd2': 'InvalidRecipient — recipient address is invalid.',
      '0x3e3f8f73': 'ApproveFailed — token approval failed inside the PositionManager.',
      '0x64283d7b': 'ERC721IncorrectOwner — your connected wallet does not own this Position ID.',
      '0x7e273289': 'ERC721NonexistentToken — this Position ID does not exist.',
      '0xfb6339a4': 'TokenTransferCallFailed — token transfer failed; check balance and allowance.',
    };
    if (knownCustom[selector]) return knownCustom[selector];
    return `Contract reverted with custom error selector ${selector}`;
  }

  if (rawMsg) {
    const cleaned = rawMsg.replace(/^execution reverted:\s*/i, '').trim();
    if (/allowance/i.test(cleaned)) return 'Insufficient token allowance — approve the curve contract first.';
    if (/insufficient balance|transfer amount exceeds balance/i.test(cleaned)) {
      return 'Insufficient wallet balance for this swap amount.';
    }
    if (/slippage|min.*out|insufficient.*output/i.test(cleaned)) {
      return 'Output fell below minimum amount (slippage exceeded). Try a higher slippage preset.';
    }
    if (/expired|deadline/i.test(cleaned)) return 'Swap deadline expired — quote again and retry.';
    if (/paused|not active|migrated/i.test(cleaned)) return 'Curve is not active for swaps (paused or migrated).';
    if (cleaned.length > 0 && cleaned.length < 180) return cleaned;
  }

  return null;
}

/**
 * Simulates a transaction via `eth_call` against GIWA Sepolia public RPC using the
 * sender's `from` address so allowance/balance/slippage reverts are caught before signing.
 */
export async function simulateEthCall(
  from: string,
  to: string,
  data: `0x${string}`,
  rpcUrl: string = GIWA_SEPOLIA_RPC_URL,
): Promise<void> {
  const fromAddr = assertAddress(from, 'Sender address');
  const toAddr = assertAddress(to, 'Contract address');
  await queuedRpcPost<string>(
    'eth_call',
    [{ from: fromAddr, to: toAddr, data }, 'latest'],
    rpcUrl,
  );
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

export async function getEthBalance(
  account: string,
  rpcUrl: string = GIWA_SEPOLIA_RPC_URL,
): Promise<bigint> {
  const addr = assertAddress(account, 'Account address');
  const eth = getWindowEthereum();
  if (eth) {
    try {
      const hex = (await eth.request({
        method: 'eth_getBalance',
        params: [addr, 'latest'],
      })) as string;
      if (typeof hex === 'string' && hex.startsWith('0x')) {
        return decodeUint256(hex);
      }
    } catch {
      // fall through to queued public RPC
    }
  }
  const result = await queuedRpcPost<string>('eth_getBalance', [addr, 'latest'], rpcUrl);
  return decodeUint256(result ?? '0x0');
}

export async function ethCall(
  to: string,
  data: `0x${string}`,
  rpcUrl: string = GIWA_SEPOLIA_RPC_URL,
  preferPublicRpc = false,
): Promise<`0x${string}`> {
  const target = assertAddress(to, 'Contract address');
  const eth = preferPublicRpc ? null : getWindowEthereum();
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
      // fall through to queued public HTTP RPC
    }
  }

  const result = await queuedRpcPost<string>('eth_call', [{ to: target, data }, 'latest'], rpcUrl);
  const safe = result ?? '0x';
  return (safe.startsWith('0x') ? safe : `0x${safe}`) as `0x${string}`;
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
        receipt = (await queuedRpcPost<TransactionReceiptResult | null>(
          'eth_getTransactionReceipt',
          [txHash],
          rpcUrl,
        )) ?? null;
      } catch {
        receipt = null;
      }
    }
    if (receipt && receipt.blockNumber) {
      return receipt;
    }
    await sleep(intervalMs);
  }
  return null;
}


/**
 * Priority direct public-RPC `eth_call` that bypasses Discover's serialized FIFO queue
 * so interactive token pages never stall behind background log scans.
 */
export async function priorityEthCall(
  to: string,
  data: `0x${string}`,
  rpcUrl: string = GIWA_SEPOLIA_RPC_URL,
  timeoutMs = 10_000,
): Promise<`0x${string}`> {
  const target = assertAddress(to, 'Contract address');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(rpcUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: Date.now(),
        method: 'eth_call',
        params: [{ to: target, data }, 'latest'],
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`RPC HTTP ${res.status}`);
    }
    const json = (await res.json()) as { result?: string; error?: { message?: string } };
    if (json.error) {
      throw new Error(json.error.message || 'RPC eth_call error');
    }
    if (typeof json.result === 'string' && json.result.startsWith('0x')) {
      return json.result as `0x${string}`;
    }
    throw new Error('Malformed eth_call result');
  } finally {
    clearTimeout(timer);
  }
}
