'use client'

import { useState, useEffect, useTransition } from 'react'
import Link from 'next/link'
import { PlusCircle } from 'lucide-react'
import { AddSubscriptionModal } from '@/components/admin/subscription/AddSubscriptionModal'
import { EditSubscriptionModal } from '@/components/admin/subscription/EditSubscriptionModal'
import { BreakpointLoader } from '@/components/shared/BreakpointLoader'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { getArenaSettingsAction } from '@/app/(admin)/admin/settings/actions'
import { toast } from 'sonner'
import { SubscriptionTable } from '@/components/admin/subscription/SubscriptionTable'

// Import your server actions
import {
  getSubscriptionPlans,
  deleteSubscriptionPlan,
} from '@/app/(admin)/admin/subscription/actions'

export default function SubscriptionPage() {
  const [isAddOpen, setIsAddOpen] = useState(false)
  const [editingPlan, setEditingPlan] = useState<any | null>(null)

  // State for dynamic data and delete confirmation
  const [plans, setPlans] = useState<any[]>([])
  const [deviceTypes, setDeviceTypes] = useState<Array<{
    id: string
    name: string
    display_name: string
    regular_hourly_rate: number
    is_active: boolean
  }>>([])
  const [planToDelete, setPlanToDelete] = useState<string | null>(null)

  const [isLoading, setIsLoading] = useState(true)
  const [subscriptionEnabled, setSubscriptionEnabled] = useState(true)
  const [canEditSettings, setCanEditSettings] = useState(false)
  // No isPending here: ConfirmDialog closes on confirm and the outcome is
  // reported by a toast, matching the promo code screen.
  const [, startTransition] = useTransition()

  // Function to fetch data from Supabase
  const loadPlans = async () => {
    setIsLoading(true)
    try {
      const settingsRes = await getArenaSettingsAction().catch(() => null)
      if (settingsRes?.success) {
        setCanEditSettings(settingsRes.canEdit)
        if (!settingsRes.effectiveSettings.subscriptionEnabled) {
          setSubscriptionEnabled(false)
          return
        }
        setSubscriptionEnabled(true)
      }
      const result = await getSubscriptionPlans()
      if (!result.success) throw new Error(result.error)
      setPlans(result.data || [])
      setDeviceTypes(result.deviceTypes || [])
    } catch (error: any) {
      toast.error('Failed to load plans', { description: error.message })
    } finally {
      setIsLoading(false)
    }
  }

  // Fetch data on initial component mount
  useEffect(() => {
    loadPlans()
  }, [])

  // Function to trigger a re-fetch after adding or editing
  const handleRefresh = async () => {
    await loadPlans()
  }

  // Opens the Alert Dialog
  const handleDeleteClick = (id: string) => {
    setPlanToDelete(id)
  }

  // Executes the actual database deletion
  const confirmDelete = () => {
    const targetId = planToDelete
    if (!targetId) return

    startTransition(async () => {
      const result = await deleteSubscriptionPlan(targetId)

      if (result.success) {
        toast.success(result.deactivated ? 'Plan Deactivated' : 'Plan Deleted Successfully', {
          description: result.deactivated
            ? 'This plan has existing subscriptions, so it was removed from sale and its history was preserved.'
            : undefined,
        })
        await loadPlans()
      } else {
        toast.error('Deletion Failed', { description: result.error })
      }
    })
  }

  if (!isLoading && !subscriptionEnabled) {
    return (
      <div className="p-6 md:p-8 min-h-screen bg-[var(--background)] text-white">
        <Card className="bg-[var(--surface)] border-[#27272a] max-w-lg p-6 space-y-4">
          <h1 className="text-xl font-black uppercase text-white">Subscriptions Module Disabled</h1>
          <p className="text-sm text-secondary-content">
            Membership and subscription plans are currently turned off in Arena Settings.
          </p>
          {canEditSettings && (
            <Button asChild className="bg-primary text-black font-bold hover:bg-primary-hover w-fit">
              <Link href="/admin/settings">Open Arena Settings</Link>
            </Button>
          )}
        </Card>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-6 p-4 sm:p-8 bg-[var(--background)] min-h-screen text-white animate-in fade-in duration-700">
      {/* HEADER PANEL */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 border-b border-zinc-900 pb-5">
        <div className="animate-in slide-in-from-left-4 duration-500">
          <h1 className="text-2xl font-black uppercase tracking-tight">Subscription Management</h1>
          <p className="text-sm text-secondary-content font-medium mt-0.5">
            Configure and monitor subscription plans for gaming and refreshments.
          </p>
        </div>
        <Button
          onClick={() => setIsAddOpen(true)}
          variant="gradient"
          className="font-black uppercase text-sm h-11 px-5 rounded-lg tracking-wider flex items-center gap-2"
        >
          <PlusCircle className="h-4 w-4 stroke-[3]" /> Add Subscription
        </Button>
      </div>

      {/* MAIN TABLE AREA */}
      <div className="mt-2 animate-in slide-in-from-bottom-8 duration-700 delay-300 fill-mode-both">
        {isLoading ? (
          <div className="text-center py-12 bg-[var(--surface)] border border-zinc-900 rounded-xl flex justify-center items-center gap-3 text-xs font-black uppercase tracking-wider text-muted-content">
            <BreakpointLoader size="sm" /> Loading subscription plans
          </div>
        ) : (
          <SubscriptionTable
            data={plans}
            onEdit={plan => setEditingPlan(plan)}
            onDelete={handleDeleteClick}
          />
        )}
      </div>

      {/* ADD / EDIT MODALS */}
      <AddSubscriptionModal
        deviceTypes={deviceTypes}
        open={isAddOpen}
        setOpen={setIsAddOpen}
        onFormSuccess={handleRefresh}
      />

      {editingPlan && (
        <EditSubscriptionModal
          plan={editingPlan}
          open={!!editingPlan}
          setOpen={val => !val && setEditingPlan(null)}
          onFormSuccess={handleRefresh}
        />
      )}

      {/* DELETE CONFIRMATION - shared dialog, same as the promo code screen */}
      <ConfirmDialog
        isOpen={!!planToDelete}
        onClose={() => setPlanToDelete(null)}
        onConfirm={confirmDelete}
        title="Remove Subscription Plan"
        description="Plans with existing subscriptions will be deactivated to preserve purchase history. Plans without subscriptions will be deleted."
        confirmText="Remove Plan"
        cancelText="Cancel"
        variant="danger"
      />
    </div>
  )
}
