import type { Metadata, Viewport } from 'next';
import '@fontsource-variable/vazirmatn';
import './globals.css';
import { Providers } from '@/components/providers';

export const metadata: Metadata = {
  title: { default: 'رسانا | Rasana', template: '%s | رسانا' },
  description: 'پلتفرم مدیریت یکپارچه فروشگاه و بازارگاه‌ها',
  robots: { index: false, follow: false },
};

export const viewport: Viewport = { themeColor: '#09090B', width: 'device-width', initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="fa" dir="rtl" suppressHydrationWarning>
      <body className="min-h-screen font-sans">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
