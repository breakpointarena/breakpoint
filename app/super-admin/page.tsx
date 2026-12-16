import { redirect } from 'next/navigation'
import { AuthorizationError } from '@/lib/auth/require-admin'
import { getSuperAdminOverviewAction } from './actions'
import { SuperAdminConsole } from '@/components/super-admin/SuperAdminConsole'

export const dynamic = 'force-dynamic'

export default async function SuperAdminPage() {
  let result
  try {
    result = await getSuperAdminOverviewAction()
  } catch (err) {
    if (err instanceof AuthorizationError) {
      redirect('/admin/login?redirectTo=/super-admin&error=not-super-admin')
    }
    throw err
  }

  if (!result.success) {
    return (
      <div className="min-h-screen bg-[#09090b] text-white p-8">
        <div className="max-w-xl mx-auto rounded-xl border border-red-500/30 bg-red-500/10 p-5 text-sm text-red-200">
          Failed to load tenants: {result.error}
        </div>
      </div>
    )
  }

  return <SuperAdminConsole initialTenants={result.tenants} />
}
