export type DemoRole = 'visitor' | 'holder' | 'creator' | 'recipient' | 'operator';

export type LifecycleStage = 'curve' | 'final_fill' | 'ready_to_graduate' | 'graduated';

export type StorageProviderKey = 'local_demo' | 'cloudinary' | 'supabase' | 'pinata';

export type StorageConnectionStatus =
  | 'Local demo'
  | 'Not connected'
  | 'Checking'
  | 'Ready'
  | 'Quota reached'
  | 'Error';

export interface CandlePoint {
  time: string; // YYYY-MM-DD
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface TokenRecord {
  slug: string;
  name: string;
  symbol: string;
  summary: string;
  creatorSlug: string;
  creatorName: string;
  stage: LifecycleStage;
  priceWeth: number;
  change24hPct: number;
  marketCapWeth: number;
  volume24hWeth: number;
  holders: number;
  reserveWeth: number;
  targetReserveWeth: number;
  featured: boolean;
  supplyFormatted: string;
  decimals: number;
  feeBps: number;
  auditNote: string;
  externalWebsite: string;
  externalDocs: string;
  logoColor: string;
  candles: CandlePoint[];
  lifecycleEvents: Array<{
    date: string;
    title: string;
    detail: string;
    status: 'done' | 'active' | 'pending';
  }>;
  riskNotes: string[];
  allocations: Array<{
    label: string;
    percent: number;
  }>;
}

export interface CreatorProfile {
  slug: string;
  name: string;
  role: string;
  bio: string;
  verifiedLabel: string;
  externalSite: string;
  tokenSlugs: string[];
  totalLaunches: number;
  graduatedCount: number;
}

export interface MediaAssetMetadata {
  id: string;
  tokenName: string;
  tokenSymbol: string;
  description: string;
  imageFilename: string;
  imageUrl: string;
  publicId?: string;
  sha256?: string;
  mimeType: string;
  bytes: number;
  width: number;
  height: number;
  provider: StorageProviderKey;
  createdAt: string;
  metadataFilename: string;
  metadataUrl: string;
  metadataNote?: string;
}

export interface DraftToken {
  id: string;
  name: string;
  symbol: string;
  description: string;
  decimals: number;
  totalSupply: string;
  externalUrl: string;
  media?: MediaAssetMetadata;
  status: 'draft' | 'metadata_persisted';
  updatedAt: string;
}

export interface GraduationProposal {
  netQuoteReserveWeth: number;
  tokenDecimals: number;
  totalSupply: string;
  curveSalePercent: number;
  destinationPoolPercent: number;
  liquidityReserveWeth: number;
  tradingFeeBps: number;
  protocolShareBps: number;
  creatorShareBps: number;
  partnerShareBps: number;
  partnerFeeWallet: string;
  partnerLpWallet: string;
  leftoverReceiverWallet: string;
  configOwnerWallet: string;
  lpLockDays: number;
  ownerConfirmedReserveCheck: boolean;
  ownerConfirmedBaseTokenCheck: boolean;
  updatedAt: string;
}

export interface BrandingOverrides {
  name: string;
  tagline: string;
  accentHex: string;
}

export interface PersistedStore {
  version: number;
  savedTokenSlugs: string[];
  drafts: DraftToken[];
  proposal: GraduationProposal;
  branding: BrandingOverrides;
  activeStorageProvider: StorageProviderKey;
  updatedAt: string;
}

export interface VestingSchedule {
  id: string;
  tokenSymbol: string;
  recipientLabel: string;
  totalAmount: string;
  releasedAmount: string;
  claimableAmount: string;
  cliffDate: string;
  endDate: string;
  status: 'Cliff' | 'Vesting' | 'Completed';
}

export interface ClaimableFee {
  id: string;
  tokenSymbol: string;
  role: 'Creator' | 'Partner' | 'LP Owner';
  amountWeth: string;
  payoutNote: string;
  status: 'Claimable (DEMO)' | 'Pending review' | 'Claimed (DEMO)';
}

export interface LiquidityPosition {
  id: string;
  pair: string;
  poolType: string;
  rangeLabel: string;
  liquidityWeth: string;
  unclaimedFeesWeth: string;
  lockStatus: string;
}

export interface EarnProgram {
  id: string;
  title: string;
  asset: string;
  type: 'LP Rewards' | 'Gated Points' | 'Foundation Grant';
  eligibility: string;
  status: 'Open (DEMO)' | 'Gated' | 'Paused';
}
