import type { Metadata } from 'next';
import { BRAND_CONFIG } from '@/config/brand';
import { RoleProvider } from '@/components/RoleProvider';
import { WalletProvider } from '@/components/WalletProvider';
import { AppShell } from '@/components/AppShell';
import './globals.css';

export const metadata: Metadata = {
  title: 'Liberty — GIWA Sepolia Launchpad',
  description: BRAND_CONFIG.tagline,
  icons: {
    icon: '/liberty-logo.jpg',
    apple: '/liberty-logo.jpg',
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <RoleProvider>
          <WalletProvider>
            <AppShell>{children}</AppShell>
          </WalletProvider>
        </RoleProvider>
      </body>
    </html>
  );
}
