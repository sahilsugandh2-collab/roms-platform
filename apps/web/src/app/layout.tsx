import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import './globals.css';
import { Providers } from '@/components/providers';

export const metadata: Metadata = {
  title: {
    default: 'ROMS — Restaurant Operations & POS',
    template: '%s · ROMS',
  },
  description: 'Multi-outlet restaurant operations management: POS, KDS, inventory, procurement, tasks, quality, people and finance.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
