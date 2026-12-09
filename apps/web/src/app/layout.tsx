import type { Metadata, Viewport } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'StockPilot — AI Inventory & Procurement',
  description:
    'An autonomous inventory and procurement manager for independent retailers. Deterministic forecasting, agent-drafted purchase orders, human approval.',
  applicationName: 'StockPilot',
  icons: {
    icon: [
      {
        url:
          'data:image/svg+xml,' +
          encodeURIComponent(
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 28"><rect x="1" y="1" width="26" height="26" rx="7" fill="#D8FF4F"/><path d="M8 18.5V12h3v6.5H8Zm4.5 0V8h3v10.5h-3Zm4.5 0V14h3v4.5h-3Z" fill="#0A0B0C"/></svg>',
          ),
        type: 'image/svg+xml',
      },
    ],
  },
};

export const viewport: Viewport = {
  themeColor: '#08090A',
  colorScheme: 'dark',
  width: 'device-width',
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
