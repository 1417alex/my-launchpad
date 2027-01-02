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

const THEME_INIT_SCRIPT = `(function(){try{var d=document.documentElement;var m=localStorage.getItem('liberty_theme');var s=localStorage.getItem('liberty:sky-theme:v1');var map={violet:'dark',sunset:'dark',night:'dark',azure:'light',sakura:'light',dawn:'light'};if(s&&map[s]){d.setAttribute('data-sky',s);d.setAttribute('data-theme',map[s]);}else if(m==='light'||m==='dark'){d.setAttribute('data-theme',m);d.setAttribute('data-sky',m==='light'?'azure':'violet');}}catch(e){}})();`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-theme="dark" data-sky="violet" dir="ltr" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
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
