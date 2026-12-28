/**
 * Single editable branding & presentation config for My Launchpad.
 * Operators can also preview overrides in the Operator Workspace; those are
 * persisted locally in `.local-data/store.json`.
 */
export interface BrandConfig {
  name: string;
  tagline: string;
  audience: string;
  logoMark: string;
  logoAlt: string;
  theme: {
    mode: 'light';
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
  name: 'My Launchpad',
  tagline: 'Structured token launches, liquidity, team revenue, and releases',
  audience: 'A project or foundation operating launches, liquidity, team revenue and token releases',
  logoMark: 'ML',
  logoAlt: 'My Launchpad emblem',
  theme: {
    mode: 'light',
    background: '#F8F8FA',
    surface: '#FFFFFF',
    textPrimary: '#1C1D22',
    textSecondary: '#646877',
    border: '#E5E7EF',
    accent: '#6D4AFF',
    accentHover: '#5B3AE6',
    accentSoft: '#F1EEFF',
  },
  socialLinks: [
    { label: 'Website', href: 'https://ammora.org' },
    { label: 'Documentation', href: 'https://docs.ammora.org' },
    { label: 'Explorer', href: 'https://sepolia-explorer.giwa.io' },
  ],
  pointsProgram: {
    enabled: true,
    gatedLabel: 'Points & Rewards (Eligibility gated)',
  },
};
