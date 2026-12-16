import Link from 'next/link'
import type { ResolvedTenantContext } from '@/lib/tenant/types'

export function TenantLockScreen({ tenant }: { tenant: ResolvedTenantContext }) {
  const isSuspended = tenant.lockReason === 'suspended'

  return (
    <div className="min-h-screen w-full bg-[#09090b] text-white flex items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-xl rounded-2xl border border-amber-500/25 bg-[#111217] p-6 sm:p-8 shadow-2xl shadow-black/70">
        <div className="flex items-center justify-between gap-3 mb-5">
          <div className="inline-flex items-center gap-2 rounded-full border border-amber-500/35 bg-amber-500/10 px-3 py-1 text-xs font-semibold tracking-wider text-amber-300">
            <span className="h-2 w-2 rounded-full bg-amber-400" />
            {isSuspended ? 'ACCOUNT PAUSED' : 'TRIAL EXPIRED'}
          </div>
          <span className="text-xs font-medium text-zinc-400">{tenant.name}</span>
        </div>

        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-white">
          {isSuspended
            ? 'This Club Workspace Is Paused'
            : 'Your 3-Month Trial Has Ended'}
        </h1>
        <p className="mt-2.5 text-sm leading-relaxed text-zinc-300">
          {isSuspended
            ? 'Access to this branch portal is temporarily paused. Please reach out to the admins to reactivate your subscription.'
            : 'Your 90-day trial period has ended. All bookings, customer profiles, and reports are safely preserved — contact the admins to activate your plan.'}
        </p>

        {tenant.trialEndsAt && (
          <div className="mt-5 grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-xl border border-white/10 bg-black/35 p-4 text-xs">
            <div>
              <div className="text-zinc-400 uppercase tracking-wider">Club / Branch</div>
              <div className="mt-1 font-semibold text-white">{tenant.name}</div>
            </div>
            <div>
              <div className="text-zinc-400 uppercase tracking-wider">Trial End Date</div>
              <div className="mt-1 font-semibold text-amber-300">
                {new Date(tenant.trialEndsAt).toLocaleDateString('en-IN', {
                  day: '2-digit',
                  month: 'short',
                  year: 'numeric',
                })}
              </div>
            </div>
          </div>
        )}

        <div className="mt-5 rounded-xl border border-amber-500/20 bg-amber-500/5 p-4">
          <div className="text-xs font-semibold uppercase tracking-wider text-amber-300">
            Contact Admins to Renew
          </div>
          <div className="mt-2 space-y-1 text-sm text-zinc-200">
            <div>
              <span className="text-zinc-400">Team: </span>
              <span className="font-medium">{tenant.supportName}</span>
            </div>
            {tenant.supportPhone && (
              <div>
                <span className="text-zinc-400">Phone / WhatsApp: </span>
                <span className="font-medium text-white">{tenant.supportPhone}</span>
              </div>
            )}
            {tenant.supportEmail && (
              <div>
                <span className="text-zinc-400">Email: </span>
                <span className="font-medium text-white">{tenant.supportEmail}</span>
              </div>
            )}
          </div>
        </div>

        <div className="mt-6 flex items-center justify-between text-xs text-zinc-500">
          <span>Branch ID: {tenant.accountSlug}</span>
          <Link href="/super-admin" className="text-zinc-400 hover:text-amber-300 transition">
            Platform Admin Login →
          </Link>
        </div>
      </div>
    </div>
  )
}
