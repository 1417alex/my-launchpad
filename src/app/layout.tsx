import type { Metadata } from 'next';
import { BRAND_CONFIG } from '@/config/brand';
import { RoleProvider } from '@/components/RoleProvider';
import { WalletProvider } from '@/components/WalletProvider';
import { ThemeProvider } from '@/components/ThemeProvider';
import { I18nProvider } from '@/i18n/I18nProvider';
import { AppShell } from '@/components/AppShell';
import './globals.css';

export const metadata: Metadata = {
  title: `${BRAND_CONFIG.name} — GIWA Sepolia Launchpad`,
  description: BRAND_CONFIG.tagline,
  icons: {
    icon: '/liberty-logo.jpg',
    apple: '/liberty-logo.jpg',
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-theme="dark" dir="ltr" suppressHydrationWarning>
      <body>
        <ThemeProvider>
          <I18nProvider>
            <RoleProvider>
              <WalletProvider>
                <AppShell>{children}</AppShell>
              </WalletProvider>
            </RoleProvider>
          </I18nProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
