export type Locale = 'en' | 'ru' | 'zh' | 'ko' | 'ja' | 'ar' | 'es' | 'pt';

export interface LocaleOption {
  code: Locale;
  label: string;
  dir: 'ltr' | 'rtl';
}

export const LOCALE_OPTIONS: ReadonlyArray<LocaleOption> = [
  { code: 'en', label: 'English', dir: 'ltr' },
  { code: 'ru', label: 'Русский', dir: 'ltr' },
  { code: 'zh', label: '中文', dir: 'ltr' },
  { code: 'ko', label: '한국어', dir: 'ltr' },
  { code: 'ja', label: '日本語', dir: 'ltr' },
  { code: 'ar', label: 'العربية', dir: 'rtl' },
  { code: 'es', label: 'Español', dir: 'ltr' },
  { code: 'pt', label: 'Português', dir: 'ltr' },
];

export interface TranslationDict {
  nav: {
    discover: string;
    create: string;
    swap: string;
    liquidity: string;
    staking: string;
    claims: string;
    docs: string;
    sectionTitle: string;
    linksTitle: string;
    creatorXLabel: string;
    creatorCredit: string;
  };
  header: {
    network: string;
    createToken: string;
    lightMode: string;
    darkMode: string;
    language: string;
    footerTag: string;
  };
  status: {
    active: string;
    ready: string;
    migrated: string;
    unknown: string;
  };
  discover: {
    heroTitle: string;
    heroSubtitle: string;
    openSwap: string;
    ethStaking: string;
    statLiveCurves: string;
    statActive: string;
    statReady: string;
    statMigrated: string;
    statTotalReserve: string;
    searchPlaceholder: string;
    filterAll: string;
    refresh: string;
    scanning: string;
    emptyState: string;
    launchLink: string;
    trade: string;
    liquidityBtn: string;
    shareOnX: string;
    reserveProgress: string;
    pulseTitle: string;
    pulseSubtitle: string;
    leaderboardTitle: string;
    leaderboardSubtitle: string;
    xCommunityTitle: string;
    xCommunityDesc: string;
    followOnX: string;
    tickerLive: string;
    tickerEmpty: string;
    sourceAll: string;
    sourceLiberty: string;
    sourceMine: string;
    filterNear: string;
    sortReserve: string;
    sortNewest: string;
    sortClosest: string;
    reserveLabel: string;
    swapBtn: string;
    emptyLiberty: string;
    emptyMine: string;
    connectWalletHint: string;
    seeMore: string;
  };
  swap: {
    title: string;
    subtitle: string;
    liquidityLink: string;
    shareOnX: string;
    customCurveLabel: string;
    customCurvePlaceholder: string;
    selectCurveLabel: string;
    quoteBtn: string;
    buyOnCurve: string;
    sellOnCurve: string;
    approveAndBuy: string;
    approveAndSell: string;
    reserveThreshold: string;
    manualWrapLabel: string;
    slippageLabel: string;
    migratedClosed: string;
    refreshBtn: string;
    amountLabel: string;
    walletLabel: string;
    statusLabel: string;
    openFullTerminal: string;
    topActiveCurves: string;
    graduationProgress: string;
    maxBuyLabel: string;
    setMaxBtn: string;
    setAmountBtn: string;
  };
  create: {
    title: string;
    subtitle: string;
    twitterLabel: string;
    twitterPlaceholder: string;
    shareLaunchX: string;
  };
  liquidity: {
    title: string;
    subtitle: string;
  };
  staking: {
    title: string;
    subtitle: string;
  };
  claims: {
    title: string;
    subtitle: string;
  };
  token: {
    backToDiscover: string;
    refreshBtn: string;
    liquidityBtn: string;
    reserveLabel: string;
    progressLabel: string;
    graduationPct: string;
    tradesLabel: string;
    volume1h: string;
    volume24h: string;
    recentTrades: string;
    shareOnX: string;
    explorerLink: string;
  };
  docs: {
    title: string;
    subtitle: string;
    sections: Array<{ title: string; body: string }>;
  };
}
