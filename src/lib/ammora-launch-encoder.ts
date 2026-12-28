/**
 * Pure TypeScript ABI encoder for Ammora V4 `createLaunch` (`buildCreateAmmoraV4Launch`).
 * Zero external dependencies; uses UTF-8 encoding via `TextEncoder` so Unicode token names work cleanly.
 *
 * Signature: createLaunch(string name, string symbol, string metadataURI, string creatorMetadataURI, uint256 configId, uint8 tokenDecimals)
 * Selector: 0x697511bc
 */

export const CREATE_AMMORA_V4_LAUNCH_SELECTOR = '0x697511bc';
export const BLOCKED_LAUNCH_CONFIG_ID = 6n;
export const MIN_TOKEN_DECIMALS = 6;
export const MAX_TOKEN_DECIMALS = 9;

export interface EncodeCreateAmmoraV4LaunchInput {
  name: string;
  symbol: string;
  metadataURI: string;
  creatorMetadataURI?: string;
  configId: bigint;
  tokenDecimals: number;
}

const textEncoder = new TextEncoder();

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    const byte = bytes[i] ?? 0;
    out += byte.toString(16).padStart(2, '0');
  }
  return out;
}

function padUint256Hex(value: bigint): string {
  if (value < 0n) {
    throw new Error('ABI uint256 value cannot be negative.');
  }
  return value.toString(16).padStart(64, '0');
}

function encodeAbiString(value: string): string {
  const bytes = textEncoder.encode(value);
  const lengthWord = padUint256Hex(BigInt(bytes.length));
  const rawHex = bytesToHex(bytes);
  const remainder = rawHex.length % 64;
  const paddedHex = remainder === 0 ? rawHex : rawHex + '0'.repeat(64 - remainder);
  return lengthWord + paddedHex;
}

export function encodeCreateAmmoraV4Launch(input: EncodeCreateAmmoraV4LaunchInput): `0x${string}` {
  const name = input.name.trim();
  const symbol = input.symbol.trim();
  const metadataURI = input.metadataURI.trim();
  const creatorMetadataURI = (input.creatorMetadataURI ?? metadataURI).trim();
  const configId = input.configId;
  const tokenDecimals = input.tokenDecimals;

  if (!name) {
    throw new Error('Token name is required.');
  }
  if (!symbol) {
    throw new Error('Token symbol is required.');
  }
  if (!metadataURI) {
    throw new Error('Token metadataURI is required.');
  }
  if (!creatorMetadataURI) {
    throw new Error('Creator metadataURI is required.');
  }
  if (typeof configId !== 'bigint' || configId <= 0n) {
    throw new Error('Launch configId must be a positive integer.');
  }
  if (configId === BLOCKED_LAUNCH_CONFIG_ID) {
    throw new Error('Config #6 is explicitly blocked for new launches.');
  }
  if (
    !Number.isInteger(tokenDecimals) ||
    tokenDecimals < MIN_TOKEN_DECIMALS ||
    tokenDecimals > MAX_TOKEN_DECIMALS
  ) {
    throw new Error(
      `Token decimals must be an integer between ${MIN_TOKEN_DECIMALS} and ${MAX_TOKEN_DECIMALS} (got ${tokenDecimals}).`,
    );
  }

  const encodedName = encodeAbiString(name);
  const encodedSymbol = encodeAbiString(symbol);
  const encodedMetadataURI = encodeAbiString(metadataURI);
  const encodedCreatorMetadataURI = encodeAbiString(creatorMetadataURI);

  // 6 static head words = 6 * 32 bytes = 192 bytes (0xc0)
  const headBytes = 6 * 32;
  const nameOffset = BigInt(headBytes);
  const symbolOffset = nameOffset + BigInt(encodedName.length / 2);
  const metadataOffset = symbolOffset + BigInt(encodedSymbol.length / 2);
  const creatorMetadataOffset = metadataOffset + BigInt(encodedMetadataURI.length / 2);

  const head =
    padUint256Hex(nameOffset) +
    padUint256Hex(symbolOffset) +
    padUint256Hex(metadataOffset) +
    padUint256Hex(creatorMetadataOffset) +
    padUint256Hex(configId) +
    padUint256Hex(BigInt(tokenDecimals));

  const tail = encodedName + encodedSymbol + encodedMetadataURI + encodedCreatorMetadataURI;

  return `${CREATE_AMMORA_V4_LAUNCH_SELECTOR}${head}${tail}` as `0x${string}`;
}
