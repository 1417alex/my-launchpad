import type {
  ClaimableFee,
  CreatorProfile,
  EarnProgram,
  GraduationProposal,
  LiquidityPosition,
  TokenRecord,
  VestingSchedule,
} from '@/types/launchpad';

function generateSampleCandles(startPrice: number, points = 32, drift = 0.015) {
  const candles = [];
  let price = startPrice;
  const startDate = new Date('2026-11-26T00:00:00Z');
  for (let i = 0; i < points; i++) {
    const d = new Date(startDate.getTime() + i * 86400000);
    const wave = Math.sin(i * 0.7) * 0.03 + drift;
    const open = Number(price.toFixed(6));
    const close = Number((price * (1 + wave)).toFixed(6));
    const high = Number((Math.max(open, close) * (1.02 + (i % 3) * 0.008)).toFixed(6));
    const low = Number((Math.min(open, close) * (0.985 - (i % 2) * 0.007)).toFixed(6));
    const volume = Number((12 + (i * 3.7) % 18 + Math.abs(wave) * 140).toFixed(2));
    candles.push({
      time: d.toISOString().slice(0, 10),
      open,
      high,
      low,
      close,
      volume,
    });
    price = Math.max(close, startPrice * 0.55);
  }
  return candles;
}

export const DEMO_CREATORS: CreatorProfile[] = [
  {
    slug: 'northwind-foundation',
    name: 'Northwind Foundation',
    role: 'Treasury & Ecosystem Steward',
    bio: 'Coordinates structured grants, long-term liquidity reserves, and transparent token release schedules.',
    verifiedLabel: 'Sample Verified Profile (DEMO)',
    externalSite: 'https://docs.ammora.org',
    tokenSlugs: ['northwind-credit', 'civic-bond'],
    totalLaunches: 2,
    graduatedCount: 1,
  },
  {
    slug: 'meridian-labs',
    name: 'Meridian Research Group',
    role: 'Protocol Infrastructure Team',
    bio: 'Operates public-goods research tools and milestone-based vesting vaults for contributors.',
    verifiedLabel: 'Sample Verified Profile (DEMO)',
    externalSite: 'https://ammora.org',
    tokenSlugs: ['meridian-index', 'ledger-pass'],
    totalLaunches: 2,
    graduatedCount: 0,
  },
];

export const DEMO_TOKENS: TokenRecord[] = [
  {
    slug: 'northwind-credit',
    name: 'Northwind Credit',
    symbol: 'NWC',
    summary: 'Graduated governance & grant coordination token seeded into a concentrated ARL liquidity pool.',
    creatorSlug: 'northwind-foundation',
    creatorName: 'Northwind Foundation',
    stage: 'graduated',
    priceWeth: 0.00042,
    change24hPct: 8.4,
    marketCapWeth: 420.0,
    volume24hWeth: 38.6,
    holders: 412,
    reserveWeth: 6.5,
    targetReserveWeth: 6.5,
    featured: true,
    supplyFormatted: '1,000,000 NWC',
    decimals: 18,
    feeBps: 125,
    auditNote: 'Sample lifecycle record only — no live chain address bound in DEMO mode.',
    externalWebsite: 'https://ammora.org',
    externalDocs: 'https://docs.ammora.org',
    logoColor: '#6D4AFF',
    candles: generateSampleCandles(0.00028, 32, 0.016),
    lifecycleEvents: [
      { date: '2026-11-28', title: 'Config registered (DEMO)', detail: '6.5 WETH net quote reserve proposal approved.', status: 'done' },
      { date: '2026-12-03', title: 'ALC curve opened', detail: 'Fixed-supply bonding curve accepting sample WETH buys.', status: 'done' },
      { date: '2026-12-19', title: 'Final fill completed', detail: 'Reserve target reached with destination base tokens checked.', status: 'done' },
      { date: '2026-12-20', title: 'Graduated to ARL pool', detail: 'Liquidity migrated and LP lock recorded.', status: 'done' },
    ],
    riskNotes: [
      'DEMO data only: prices and liquidity figures are illustrative samples.',
      'In live mode, verify Registry and LaunchFactory addresses before signing.',
      'Separate payout addresses receive fees without gaining claim authority.',
    ],
    allocations: [
      { label: 'Bonding Curve Sale', percent: 60 },
      { label: 'Destination Liquidity Pool', percent: 25 },
      { label: 'Team & Foundation Vesting', percent: 15 },
    ],
  },
  {
    slug: 'civic-bond',
    name: 'Civic Bond Unit',
    symbol: 'CBU',
    summary: 'Foundation treasury launch approaching its 6.5 WETH net quote reserve graduation threshold.',
    creatorSlug: 'northwind-foundation',
    creatorName: 'Northwind Foundation',
    stage: 'ready_to_graduate',
    priceWeth: 0.00019,
    change24hPct: 4.1,
    marketCapWeth: 190.0,
    volume24hWeth: 17.2,
    holders: 268,
    reserveWeth: 6.18,
    targetReserveWeth: 6.5,
    featured: true,
    supplyFormatted: '1,000,000 CBU',
    decimals: 18,
    feeBps: 125,
    auditNote: 'Sample record illustrating the pre-graduation reserve checklist.',
    externalWebsite: 'https://ammora.org',
    externalDocs: 'https://docs.ammora.org',
    logoColor: '#4F46E5',
    candles: generateSampleCandles(0.00013, 32, 0.013),
    lifecycleEvents: [
      { date: '2026-12-01', title: 'Config registered (DEMO)', detail: '6.5 WETH net quote reserve selected.', status: 'done' },
      { date: '2026-12-04', title: 'ALC curve trading', detail: 'Curve reached 95.1% of target reserve.', status: 'done' },
      { date: 'Pending', title: 'Final fill & dual reserve check', detail: 'Verify quote reserve and destination base tokens.', status: 'active' },
      { date: 'Pending', title: 'Graduate to ARL pool', detail: 'Blocked until final fill confirms.', status: 'pending' },
    ],
    riskNotes: [
      'Reaching 6.5 WETH quote reserve does not automatically guarantee sufficient base tokens.',
      'Check fees, rounding, and vesting deductions before graduation.',
    ],
    allocations: [
      { label: 'Bonding Curve Sale', percent: 65 },
      { label: 'Destination Liquidity Pool', percent: 25 },
      { label: 'Contributor Releases', percent: 10 },
    ],
  },
  {
    slug: 'meridian-index',
    name: 'Meridian Index',
    symbol: 'MDX',
    summary: 'Research initiative token actively trading on its Ammora Launch Curve (ALC).',
    creatorSlug: 'meridian-labs',
    creatorName: 'Meridian Research Group',
    stage: 'curve',
    priceWeth: 0.00009,
    change24hPct: -1.8,
    marketCapWeth: 90.0,
    volume24hWeth: 6.4,
    holders: 139,
    reserveWeth: 2.84,
    targetReserveWeth: 6.5,
    featured: true,
    supplyFormatted: '1,000,000 MDX',
    decimals: 18,
    feeBps: 125,
    auditNote: 'DEMO bonding curve state — no real orders are executed.',
    externalWebsite: 'https://ammora.org',
    externalDocs: 'https://docs.ammora.org',
    logoColor: '#7C5CFF',
    candles: generateSampleCandles(0.000095, 32, -0.002),
    lifecycleEvents: [
      { date: '2026-12-10', title: 'Config registered (DEMO)', detail: 'Flat 1.25% fee split selected for preview.', status: 'done' },
      { date: '2026-12-12', title: 'ALC curve opened', detail: 'Currently at 43.7% of 6.5 WETH target.', status: 'active' },
      { date: 'Pending', title: 'Final fill', detail: '3.66 WETH net quote reserve remaining.', status: 'pending' },
      { date: 'Pending', title: 'Graduate to ARL pool', detail: 'Awaiting curve completion.', status: 'pending' },
    ],
    riskNotes: [
      'Early curve pricing moves faster with smaller trades.',
      'WETH and native ETH are separate balances on GIWA Sepolia.',
    ],
    allocations: [
      { label: 'Bonding Curve Sale', percent: 70 },
      { label: 'Destination Liquidity Pool', percent: 20 },
      { label: 'Reserve Vault', percent: 10 },
    ],
  },
  {
    slug: 'ledger-pass',
    name: 'Ledger Pass',
    symbol: 'LGP',
    summary: 'Contributor access token in final-fill preparation with milestone vesting.',
    creatorSlug: 'meridian-labs',
    creatorName: 'Meridian Research Group',
    stage: 'final_fill',
    priceWeth: 0.00014,
    change24hPct: 2.6,
    marketCapWeth: 140.0,
    volume24hWeth: 11.9,
    holders: 194,
    reserveWeth: 5.42,
    targetReserveWeth: 6.5,
    featured: false,
    supplyFormatted: '1,000,000 LGP',
    decimals: 18,
    feeBps: 125,
    auditNote: 'Sample final-fill stage record.',
    externalWebsite: 'https://ammora.org',
    externalDocs: 'https://docs.ammora.org',
    logoColor: '#3E414C',
    candles: generateSampleCandles(0.00011, 32, 0.009),
    lifecycleEvents: [
      { date: '2026-12-06', title: 'Config registered (DEMO)', detail: 'Partner fee and LP lock policy saved.', status: 'done' },
      { date: '2026-12-08', title: 'ALC curve trading', detail: 'Currently at 83.4% of target.', status: 'done' },
      { date: 'Pending', title: 'Final fill buffer', detail: '1.08 WETH left before graduation review.', status: 'active' },
      { date: 'Pending', title: 'Graduate to ARL pool', detail: 'Pending final fill receipt.', status: 'pending' },
    ],
    riskNotes: [
      'Always reconcile pending transactions before re-submitting.',
    ],
    allocations: [
      { label: 'Bonding Curve Sale', percent: 60 },
      { label: 'Destination Liquidity Pool', percent: 25 },
      { label: 'Vesting Vault', percent: 15 },
    ],
  },
];

export const DEFAULT_PROPOSAL: GraduationProposal = {
  netQuoteReserveWeth: 6.5,
  tokenDecimals: 18,
  totalSupply: '1000000',
  curveSalePercent: 60,
  destinationPoolPercent: 25,
  liquidityReserveWeth: 6.5,
  tradingFeeBps: 125,
  protocolShareBps: 25,
  creatorShareBps: 30,
  partnerShareBps: 70,
  partnerFeeWallet: '',
  partnerLpWallet: '',
  leftoverReceiverWallet: '',
  configOwnerWallet: '',
  lpLockDays: 180,
  ownerConfirmedReserveCheck: false,
  ownerConfirmedBaseTokenCheck: false,
  updatedAt: '2026-12-28T00:00:00.000Z',
};

export const DEMO_VESTING: VestingSchedule[] = [
  {
    id: 'vest-1',
    tokenSymbol: 'NWC',
    recipientLabel: 'Foundation Operations Vault',
    totalAmount: '100,000 NWC',
    releasedAmount: '25,000 NWC',
    claimableAmount: '4,250 NWC',
    cliffDate: '2026-12-15',
    endDate: '2028-12-15',
    status: 'Vesting',
  },
  {
    id: 'vest-2',
    tokenSymbol: 'LGP',
    recipientLabel: 'Contributor Release Pool',
    totalAmount: '75,000 LGP',
    releasedAmount: '0 LGP',
    claimableAmount: '0 LGP',
    cliffDate: '2027-03-01',
    endDate: '2028-09-01',
    status: 'Cliff',
  },
];

export const DEMO_FEES: ClaimableFee[] = [
  {
    id: 'fee-1',
    tokenSymbol: 'NWC',
    role: 'Creator',
    amountWeth: '0.142 WETH',
    payoutNote: 'Creator wallet signs claim; payout address optional.',
    status: 'Claimable (DEMO)',
  },
  {
    id: 'fee-2',
    tokenSymbol: 'NWC',
    role: 'Partner',
    amountWeth: '0.331 WETH',
    payoutNote: 'Partner recipient signs claim on GIWA Sepolia.',
    status: 'Claimable (DEMO)',
  },
  {
    id: 'fee-3',
    tokenSymbol: 'CBU',
    role: 'LP Owner',
    amountWeth: '0.064 WETH',
    payoutNote: 'Manager NFT owner or delegated fee authority.',
    status: 'Pending review',
  },
];

export const DEMO_LIQUIDITY: LiquidityPosition[] = [
  {
    id: 'lp-1',
    pair: 'NWC / WETH',
    poolType: 'Concentrated ARL',
    rangeLabel: '0.00025 – 0.00075 WETH',
    liquidityWeth: '6.50 WETH + NWC',
    unclaimedFeesWeth: '0.091 WETH',
    lockStatus: 'Locked 180d (DEMO)',
  },
  {
    id: 'lp-2',
    pair: 'CBU / WETH',
    poolType: 'Pre-Graduation Reserve',
    rangeLabel: 'Pending migration',
    liquidityWeth: '6.18 WETH held in curve',
    unclaimedFeesWeth: '0.000 WETH',
    lockStatus: 'Pending graduation',
  },
];

export const DEMO_EARN_PROGRAMS: EarnProgram[] = [
  {
    id: 'earn-1',
    title: 'Graduated Pool LP Fee Sharing',
    asset: 'WETH / Token Pairs',
    type: 'LP Rewards',
    eligibility: 'Active ARL liquidity positions',
    status: 'Open (DEMO)',
  },
  {
    id: 'earn-2',
    title: 'Foundation Points & Rewards',
    asset: 'Points (Non-transferable)',
    type: 'Gated Points',
    eligibility: 'Gated to verified launch participants',
    status: 'Gated',
  },
  {
    id: 'earn-3',
    title: 'Ecosystem Builder Grants',
    asset: 'WETH',
    type: 'Foundation Grant',
    eligibility: 'Approved milestone proposals',
    status: 'Paused',
  },
];
