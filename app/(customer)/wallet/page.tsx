'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { CustomerAuthGate } from '@/components/auth/CustomerAuthGate'
import { WalletSection } from '@/components/customer/account/WalletSection'
import { getPublicArenaSettings } from '@/app/(customer)/settings-actions'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'

export default function WalletPage() {
  const router = useRouter()
  const [walletEnabled, setWalletEnabled] = useState(true)
  const [loaded, setLoaded] = useState(false)

  useEffect(() => {
    getPublicArenaSettings()
      .then((res) => setWalletEnabled(res.walletEnabled))
      .catch(() => {})
      .finally(() => setLoaded(true))
  }, [])

  if (loaded && !walletEnabled) {
    return (
      <main className="min-h-screen bg-[#0d0a14] px-4 py-16 text-white">
        <Card className="mx-auto max-w-md border-zinc-900 bg-[#111] p-8 text-center space-y-4 rounded-2xl">
          <h1 className="text-xl font-black uppercase text-white">Wallet Unavailable</h1>
          <p className="text-sm text-zinc-400">
            Wallet &amp; credit packs are currently disabled.
          </p>
          <Button variant="gradient" onClick={() => router.push('/')} className="text-black font-black uppercase text-xs">
            Back to Home
          </Button>
        </Card>
      </main>
    )
  }

  return (
    <main className="min-h-screen bg-[#0d0a14] px-4 py-12 text-white">
      <CustomerAuthGate
        title="View Your Wallet"
        description="Verify your number to view your balance and wallet offers."
      >
        {() => <WalletSection />}
      </CustomerAuthGate>
    </main>
  )
}
