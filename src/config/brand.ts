/**
 * Single editable white-label branding & social config for Liberty.
 * To clone this launchpad for a new brand, edit ONLY this file plus
 * `public/liberty-logo.jpg` and your Vercel environment variables.
 */
export interface PinnedCurveEntry {
  curveAddress: `0x${string}`;
  symbol?: string;
  name?: string;
}

export interface BrandConfig {
  name: string;
  tagline: string;
  audience: string;
  logoMark: string;
  logoAlt: string;
  logoSrc: string;
  /** Centralized social links used in sidebar, footer, and Discover X card. */
  twitterUrl: string;
  twitterHandle: string;
  telegramUrl: string;
  discordUrl: string;
  websiteUrl: string;
  docsUrl: string;
  /**
   * Optional older curve addresses outside the default 50,000-block RPC scan window.
   * Example (replace with verified 42-char 0x curve address):
   * { curveAddress: '0x...', symbol: 'TOKEN', name: 'Token Name' }
   */
  pinnedCurves: PinnedCurveEntry[];
  theme: {
    defaultMode: 'dark' | 'light';
    background: string;
    surface: string;
    textPrimary: string;
    textSecondary: string;
    border: string;
    accent: string;
    accentHover: string;
    accentSoft: string;
  };
  socialLinks: Array<{
    label: string;
    href: string;
  }>;
  pointsProgram: {
    enabled: boolean;
    gatedLabel: string;
  };
}

export const BRAND_CONFIG: BrandConfig = {
  name: 'Liberty',
  tagline: 'Structured token launches, swaps, liquidity, staking, and claims on GIWA Sepolia',
  audience: 'A project or foundation operating launches, liquidity, team revenue and token releases',
  logoMark: 'L',
  logoAlt: 'Liberty emblem',
  logoSrc: '/liberty-logo.jpg',
  twitterUrl: 'https://x.com/1417_Paradigma',
  twitterHandle: '@1417_Paradigma',
  telegramUrl: '',
  discordUrl: '',
  websiteUrl: 'https://ammora.org',
  docsUrl: 'https://docs.ammora.org',
  // Leave empty until exact verified curve addresses outside the 50k scan window are added.
  pinnedCurves: [],
  theme: {
    defaultMode: 'dark',
    background: '#090A0F',
    surface: '#11131B',
    textPrimary: '#F2F4FA',
    textSecondary: '#8890A8',
    border: '#222736',
    accent: '#7C5CFF',
    accentHover: '#9176FF',
    accentSoft: '#1B172E',
  },
  socialLinks: [
    { label: 'X · Creator @1417_Paradigma', href: 'https://x.com/1417_Paradigma' },
    { label: 'Website', href: 'https://ammora.org' },
    { label: 'Documentation', href: 'https://docs.ammora.org' },
    { label: 'Explorer', href: 'https://sepolia-explorer.giwa.io' },
  ],
  pointsProgram: {
    enabled: true,
    gatedLabel: 'Points & Rewards (Eligibility gated)',
  },
};
