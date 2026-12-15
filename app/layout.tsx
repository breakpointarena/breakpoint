import type { Metadata, Viewport } from 'next'
import { Inter } from 'next/font/google'
import './globals.css'
import StoreProvider from '@/lib/redux/StoreProvider'
import QueryProvider from '@/lib/providers/QueryProvider'
import { Toaster } from '@/components/ui/toaster'
import { WebVitalsReporter } from '@/components/shared/WebVitalsReporter'
import { BRAND } from '@/lib/brand'

const inter = Inter({
  subsets: ['latin'],
  variable: '--font-inter',
})

export const metadata: Metadata = {
  title: `${BRAND.name} - ${BRAND.tagline}`,
  description: BRAND.description,
  manifest: '/manifest.json',
  appleWebApp: {
    capable: true,
    title: BRAND.shortName,
    statusBarStyle: 'black-translucent',
  },
  icons: BRAND.faviconUrl
    ? {
        icon: [{ url: BRAND.faviconUrl }],
        apple: [{ url: BRAND.faviconUrl }],
      }
    : {
        icon: [
          { url: '/favicon-16x16.png', sizes: '16x16', type: 'image/png' },
          { url: '/favicon-32x32.png', sizes: '32x32', type: 'image/png' },
        ],
        apple: [
          { url: '/apple-touch-icon.png', sizes: '180x180', type: 'image/png' },
        ],
      },
}

export const viewport: Viewport = {
  themeColor: '#000000',
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html lang="en" className={inter.variable}>
      <body className="min-h-screen bg-[var(--background)] font-sans antialiased text-white">
        <WebVitalsReporter />
        <StoreProvider>
          <QueryProvider>
            {children}
            <Toaster />
          </QueryProvider>
        </StoreProvider>
      </body>
    </html>
  )
}
