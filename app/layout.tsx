import type { Metadata, Viewport } from 'next'
import { Inter } from 'next/font/google'
import './globals.css'
import StoreProvider from '@/lib/redux/StoreProvider'
import QueryProvider from '@/lib/providers/QueryProvider'
import { Toaster } from '@/components/ui/toaster'
import { headers } from 'next/headers'
import { WebVitalsReporter } from '@/components/shared/WebVitalsReporter'
import { BrandProvider } from '@/components/shared/BrandProvider'
import { TenantLockScreen } from '@/components/tenant/TenantLockScreen'
import { resolveCurrentTenantAccount } from '@/lib/tenant/resolve'

const inter = Inter({
  subsets: ['latin'],
  variable: '--font-inter',
})

export async function generateMetadata(): Promise<Metadata> {
  const tenant = await resolveCurrentTenantAccount()
  return {
    title: `${tenant.name} - ${tenant.tagline}`,
    description: tenant.description,
    manifest: '/manifest.json',
    appleWebApp: {
      capable: true,
      title: tenant.shortName,
      statusBarStyle: 'black-translucent',
    },
    icons: tenant.faviconUrl
      ? {
          icon: [{ url: tenant.faviconUrl }],
          apple: [{ url: tenant.faviconUrl }],
        }
      : {
          icon: [
            { url: '/favicon.ico', sizes: '64x64', type: 'image/x-icon' },
            { url: '/favicon-16x16.png', sizes: '16x16', type: 'image/png' },
            { url: '/favicon-32x32.png', sizes: '32x32', type: 'image/png' },
          ],
          apple: [
            { url: '/apple-touch-icon.png', sizes: '180x180', type: 'image/png' },
          ],
        },
  }
}

export const viewport: Viewport = {
  themeColor: '#000000',
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  const [tenant, headerStore] = await Promise.all([
    resolveCurrentTenantAccount(),
    headers(),
  ])
  const pathname = headerStore.get('x-pathname') || ''
  const isPlatformBypass =
    pathname.startsWith('/super-admin') || pathname === '/admin/login'
  const showLockScreen = tenant.isLocked && !isPlatformBypass

  return (
    <html lang="en" className={inter.variable}>
      <body className="min-h-screen bg-[var(--background)] font-sans antialiased text-white">
        <WebVitalsReporter />
        <BrandProvider brand={tenant}>
          <StoreProvider>
            <QueryProvider>
              {showLockScreen ? <TenantLockScreen tenant={tenant} /> : children}
              <Toaster />
            </QueryProvider>
          </StoreProvider>
        </BrandProvider>
      </body>
    </html>
  )
}
