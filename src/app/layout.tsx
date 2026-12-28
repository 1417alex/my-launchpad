import type { Metadata } from 'next';
import { BRAND_CONFIG } from '@/config/brand';
import { RoleProvider } from '@/components/RoleProvider';
import { AppShell } from '@/components/AppShell';
import './globals.css';

export const metadata: Metadata = {
  title: `${BRAND_CONFIG.name} — Stage 1 Local DEMO`,
  description: BRAND_CONFIG.tagline,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <RoleProvider>
          <AppShell>{children}</AppShell>
        </RoleProvider>
      </body>
    </html>
  );
}
