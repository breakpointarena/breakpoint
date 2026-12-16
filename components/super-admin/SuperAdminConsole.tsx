'use client'

import { useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import {
  Building2,
  CreditCard,
  ExternalLink,
  GitBranch,
  Globe,
  PauseCircle,
  PlayCircle,
  Plus,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Upload,
  UserPlus,
  Users,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  addBranchAccountAction,
  createTenantUserAction,
  createTenantWithBranchAction,
  deleteBranchAccountAction,
  deleteTenantAction,
  deleteTenantUserAction,
  switchActiveBranchAction,
  updateBranchAccountAction,
  updateTenantLogoAction,
  updateTenantPackageAction,
  updateTenantStatusAction,
  uploadTenantLogoAction,
  type SuperAdminTenantItem,
} from '@/app/super-admin/actions'
import {
  countEnabledModules,
  inferPackageTier,
  PACKAGE_MODULES_META,
  PACKAGE_PRESETS,
  type PackageModules,
} from '@/lib/tenant/packages'

function PackageModulesPicker({
  modules,
  onChange,
}: {
  modules: PackageModules
  onChange: (next: PackageModules) => void
}) {
  const activeTier = inferPackageTier(modules)
  return (
    <div className="space-y-3 rounded-xl border border-white/10 bg-black/30 p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {(['starter', 'medium', 'full'] as const).map((tier) => {
            const preset = PACKAGE_PRESETS[tier]
            const isSelected = activeTier === tier
            return (
              <button
                key={tier}
                type="button"
                onClick={() => onChange({ ...preset.modules })}
                className={`rounded-lg px-3 py-1.5 text-xs font-bold border transition ${
                  isSelected
                    ? 'border-amber-400 bg-amber-500/20 text-amber-300'
                    : 'border-white/10 bg-white/5 text-zinc-300 hover:bg-white/10'
                }`}
              >
                {preset.label}
              </button>
            )
          })}
          {activeTier === 'custom' && (
            <span className="rounded-lg border border-sky-500/40 bg-sky-500/15 px-2.5 py-1 text-xs font-bold text-sky-300">
              Custom
            </span>
          )}
        </div>
        <span className="text-[11px] text-zinc-400">
          {activeTier === 'custom'
            ? `${countEnabledModules(modules)} of ${PACKAGE_MODULES_META.length} modules enabled`
            : PACKAGE_PRESETS[activeTier].summary}
        </span>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
        {PACKAGE_MODULES_META.map((meta) => {
          const checked = modules[meta.key]
          return (
            <label
              key={meta.key}
              className={`flex items-center gap-2 rounded-lg border px-2.5 py-2 text-xs font-medium cursor-pointer transition ${
                checked
                  ? 'border-amber-500/40 bg-amber-500/10 text-white'
                  : 'border-white/10 bg-black/25 text-zinc-400 hover:border-white/20'
              }`}
            >
              <input
                type="checkbox"
                checked={checked}
                onChange={(e) =>
                  onChange({
                    ...modules,
                    [meta.key]: e.target.checked,
                  })
                }
                className="accent-amber-500"
              />
              <span className="truncate">{meta.label}</span>
            </label>
          )
        })}
      </div>
    </div>
  )
}

export function SuperAdminConsole({
  initialTenants,
}: {
  initialTenants: SuperAdminTenantItem[]
}) {
  const router = useRouter()
  const [showCreateModal, setShowCreateModal] = useState(false)
  const [branchParentId, setBranchParentId] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [domainDrafts, setDomainDrafts] = useState<Record<string, string>>({})
  const createLogoInputRef = useRef<HTMLInputElement | null>(null)
  const tenantLogoInputRef = useRef<HTMLInputElement | null>(null)
  const [editingLogoTenantId, setEditingLogoTenantId] = useState<string | null>(null)

  async function uploadLogoFile(file: File): Promise<string | null> {
    if (file.size > 2 * 1024 * 1024) {
      toast.error('Logo must be 2 MB or smaller')
      return null
    }
    const formData = new FormData()
    formData.append('file', file)
    const res = await uploadTenantLogoAction(formData)
    if (!res.success) {
      toast.error('Logo upload failed', { description: res.error })
      return null
    }
    return res.url
  }

  // Create Tenant state
  const [name, setName] = useState('')
  const [slug, setSlug] = useState('')
  const [customDomain, setCustomDomain] = useState('')
  const [logoUrl, setLogoUrl] = useState('/bp_logo.png')
  const [tagline, setTagline] = useState('Snooker & Gaming Lounge')
  const [trialDays, setTrialDays] = useState('90')
  const [adminEmail, setAdminEmail] = useState('')
  const [adminPassword, setAdminPassword] = useState('')
  const [supportName, setSupportName] = useState('BreakPoint Admin Team')
  const [supportPhone, setSupportPhone] = useState('')
  const [multiBranchOwner, setMultiBranchOwner] = useState(true)
  const [createModules, setCreateModules] = useState<PackageModules>(() => ({
    ...PACKAGE_PRESETS.starter.modules,
  }))
  const [createOnlinePayments, setCreateOnlinePayments] = useState(false)

  // Tenant + package editor state per tenant
  const [packageOpenTenantId, setPackageOpenTenantId] = useState<string | null>(null)
  const editLogoInputRef = useRef<HTMLInputElement | null>(null)
  const [editLogoTargetId, setEditLogoTargetId] = useState<string | null>(null)
  const [tenantEditDrafts, setTenantEditDrafts] = useState<
    Record<
      string,
      {
        name: string
        tagline: string
        logoUrl: string
        supportPhone: string
        supportEmail: string
        modules: PackageModules
      }
    >
  >({})

  function toggleEditTenant(tenant: SuperAdminTenantItem) {
    setTenantEditDrafts((prev) => ({
      ...prev,
      [tenant.id]: prev[tenant.id] || {
        name: tenant.name,
        tagline: tenant.tagline || '',
        logoUrl: tenant.logo_url || '/bp_logo.png',
        supportPhone: tenant.support_phone || '',
        supportEmail: tenant.support_email || '',
        modules: { ...tenant.allowed_modules },
      },
    }))
    setPackageOpenTenantId((prev) => (prev === tenant.id ? null : tenant.id))
  }

  // Team logins (staff/admin) drawer per tenant
  const [usersOpenTenantId, setUsersOpenTenantId] = useState<string | null>(null)
  const [userDrafts, setUserDrafts] = useState<
    Record<
      string,
      {
        name: string
        email: string
        password: string
        role: 'staff' | 'admin'
        accountId: string
      }
    >
  >({})

  function toggleTenantUsers(tenant: SuperAdminTenantItem) {
    const defaultBranchId = tenant.accounts[0]?.id || 'all'
    setUserDrafts((prev) => ({
      ...prev,
      [tenant.id]: prev[tenant.id] || {
        name: '',
        email: '',
        password: '',
        role: 'staff',
        accountId: tenant.accounts.length > 1 ? 'all' : defaultBranchId,
      },
    }))
    setUsersOpenTenantId((prev) => (prev === tenant.id ? null : tenant.id))
  }

  // Add Branch state
  const [branchName, setBranchName] = useState('')
  const [branchSlug, setBranchSlug] = useState('')
  const [branchDomain, setBranchDomain] = useState('')
  const [branchEmail, setBranchEmail] = useState('')
  const [branchPassword, setBranchPassword] = useState('')

  const totalBranches = initialTenants.reduce((sum, t) => sum + t.accounts.length, 0)
  const activeCount = initialTenants.filter((t) => t.status === 'active').length
  const trialCount = initialTenants.filter((t) => t.status === 'trial').length

  async function handleCreateTenant(e: React.FormEvent) {
    e.preventDefault()
    setBusyId('create-tenant')
    const res = await createTenantWithBranchAction({
      name,
      slug: slug || name,
      customDomain,
      logoUrl,
      tagline,
      trialDays: Number(trialDays) || 90,
      status: 'trial',
      onlinePaymentsEnabled: createOnlinePayments,
      packageTier: inferPackageTier(createModules),
      allowedModules: createModules,
      supportName,
      supportPhone,
      adminEmail,
      adminPassword,
      multiBranchOwner,
    })
    setBusyId(null)

    if (!res.success) {
      toast.error('Failed to create tenant', { description: res.error })
      return
    }
    toast.success(`Created tenant ${name}`)
    setShowCreateModal(false)
    setName('')
    setSlug('')
    setCustomDomain('')
    setLogoUrl('/bp_logo.png')
    setCreateModules({ ...PACKAGE_PRESETS.starter.modules })
    setCreateOnlinePayments(false)
    setAdminEmail('')
    setAdminPassword('')
    router.refresh()
  }

  async function handleAddBranch(e: React.FormEvent) {
    e.preventDefault()
    if (!branchParentId) return
    setBusyId('add-branch')
    const res = await addBranchAccountAction({
      tenantId: branchParentId,
      branchName,
      branchSlug,
      customDomain: branchDomain,
      adminEmail: branchEmail || undefined,
      adminPassword: branchPassword || undefined,
    })
    setBusyId(null)

    if (!res.success) {
      toast.error('Failed to add branch', { description: res.error })
      return
    }
    toast.success(`Added branch ${branchName}`)
    setBranchParentId(null)
    setBranchName('')
    setBranchSlug('')
    setBranchDomain('')
    setBranchEmail('')
    setBranchPassword('')
    router.refresh()
  }

  async function handleTenantAction(
    tenantId: string,
    opts: { status?: 'trial' | 'active' | 'suspended'; extendDays?: number }
  ) {
    setBusyId(tenantId)
    const res = await updateTenantStatusAction({ tenantId, ...opts })
    setBusyId(null)
    if (!res.success) {
      toast.error('Update failed', { description: res.error })
      return
    }
    toast.success('Tenant updated')
    router.refresh()
  }

  async function handleOpenBranch(slugValue: string) {
    setBusyId(`switch-${slugValue}`)
    await switchActiveBranchAction(slugValue)
    window.location.assign('/admin/dashboard')
  }

  return (
    <div className="min-h-screen bg-[#09090b] text-white p-4 sm:p-6 lg:p-8">
      <div className="max-w-6xl mx-auto space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-white/10 pb-5">
          <div>
            <div className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-amber-400">
              <ShieldCheck className="h-4 w-4" /> Platform Super Admin
            </div>
            <h1 className="mt-1 text-2xl sm:text-3xl font-black tracking-tight">
              Tenants &amp; Branches
            </h1>
            <p className="mt-1 text-sm text-zinc-400">
              Onboard clubs, manage multi-branch accounts, custom domains, 90-day trials, and online payment access.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" onClick={() => router.push('/admin/dashboard')}>
              Current Admin Panel
            </Button>
            <Button
              onClick={() => setShowCreateModal((v) => !v)}
              className="bg-amber-500 text-black font-bold hover:bg-amber-400"
            >
              <Plus className="h-4 w-4 mr-1.5" /> New Tenant
            </Button>
          </div>
        </header>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          <Card className="bg-[#111217] border-white/10 p-4">
            <div className="text-xs text-zinc-400">Tenants (Clubs)</div>
            <div className="mt-1 text-2xl font-black">{initialTenants.length}</div>
          </Card>
          <Card className="bg-[#111217] border-white/10 p-4">
            <div className="text-xs text-zinc-400">Branches (Accounts)</div>
            <div className="mt-1 text-2xl font-black text-amber-400">{totalBranches}</div>
          </Card>
          <Card className="bg-[#111217] border-white/10 p-4">
            <div className="text-xs text-zinc-400">On Trial</div>
            <div className="mt-1 text-2xl font-black text-sky-400">{trialCount}</div>
          </Card>
          <Card className="bg-[#111217] border-white/10 p-4">
            <div className="text-xs text-zinc-400">Active Paid</div>
            <div className="mt-1 text-2xl font-black text-emerald-400">{activeCount}</div>
          </Card>
        </div>

        {showCreateModal && (
          <Card className="bg-[#111217] border-amber-500/30 p-5 sm:p-6">
            <h2 className="text-lg font-bold mb-4">Onboard New Tenant &amp; Primary Branch</h2>
            <form onSubmit={handleCreateTenant} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <div className="space-y-1.5">
                <Label>Club Name *</Label>
                <Input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="2KClub"
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label>Subdomain Slug *</Label>
                <Input
                  value={slug}
                  onChange={(e) => setSlug(e.target.value)}
                  placeholder="2kclub"
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label>Custom Domain (Optional)</Label>
                <Input
                  value={customDomain}
                  onChange={(e) => setCustomDomain(e.target.value)}
                  placeholder="app.2kclub.in"
                />
              </div>
              <div className="space-y-1.5">
                <Label>Club Logo (Upload or URL)</Label>
                <div className="flex items-center gap-2">
                  <img
                    src={logoUrl || '/bp_logo.png'}
                    alt="Logo preview"
                    className="h-9 w-9 shrink-0 rounded-lg object-contain bg-black/50 p-1 border border-white/10"
                  />
                  <Input
                    value={logoUrl}
                    onChange={(e) => setLogoUrl(e.target.value)}
                    placeholder="Upload or paste URL"
                  />
                  <input
                    ref={createLogoInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif,image/avif,image/svg+xml"
                    className="hidden"
                    onChange={async (e) => {
                      const file = e.target.files?.[0]
                      e.target.value = ''
                      if (!file) return
                      setBusyId('upload-create-logo')
                      const url = await uploadLogoFile(file)
                      setBusyId(null)
                      if (url) {
                        setLogoUrl(url)
                        toast.success('Logo uploaded')
                      }
                    }}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busyId === 'upload-create-logo'}
                    onClick={() => createLogoInputRef.current?.click()}
                    className="shrink-0"
                  >
                    <Upload className="h-3.5 w-3.5 mr-1.5" />
                    {busyId === 'upload-create-logo' ? 'Uploading...' : 'Upload'}
                  </Button>
                </div>
              </div>
              <div className="space-y-1.5">
                <Label>Tagline</Label>
                <Input value={tagline} onChange={(e) => setTagline(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label>Trial Duration (Days)</Label>
                <Input type="number" min={1} value={trialDays} onChange={(e) => setTrialDays(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label>Owner Admin Email *</Label>
                <Input
                  type="email"
                  value={adminEmail}
                  onChange={(e) => setAdminEmail(e.target.value)}
                  placeholder="admin@2kclub.in"
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label>Owner Admin Password *</Label>
                <Input
                  type="password"
                  value={adminPassword}
                  onChange={(e) => setAdminPassword(e.target.value)}
                  placeholder="Min 6 characters"
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label>Support Phone (Lock Screen)</Label>
                <Input
                  value={supportPhone}
                  onChange={(e) => setSupportPhone(e.target.value)}
                  placeholder="+91 98765 43210"
                />
              </div>
              <div className="sm:col-span-2 lg:col-span-3 space-y-2 pt-1">
                <Label>Package &amp; Enabled Modules</Label>
                <PackageModulesPicker modules={createModules} onChange={setCreateModules} />
              </div>
              <div className="sm:col-span-2 lg:col-span-3 flex flex-wrap items-center justify-between gap-3 pt-2">
                <div className="flex flex-wrap items-center gap-4">
                  <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={multiBranchOwner}
                      onChange={(e) => setMultiBranchOwner(e.target.checked)}
                    />
                    Allow this admin user to manage future branches under the same tenant
                  </label>
                  <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={createOnlinePayments}
                      onChange={(e) => setCreateOnlinePayments(e.target.checked)}
                    />
                    Enable Online Payments (Razorpay)
                  </label>
                </div>
                <div className="flex gap-2">
                  <Button type="button" variant="ghost" onClick={() => setShowCreateModal(false)}>
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    disabled={busyId === 'create-tenant'}
                    className="bg-amber-500 text-black font-bold hover:bg-amber-400"
                  >
                    {busyId === 'create-tenant' ? 'Creating...' : 'Create Tenant'}
                  </Button>
                </div>
              </div>
            </form>
          </Card>
        )}

        <input
          ref={tenantLogoInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif,image/avif,image/svg+xml"
          className="hidden"
          onChange={async (e) => {
            const file = e.target.files?.[0]
            e.target.value = ''
            const targetTenantId = editingLogoTenantId
            setEditingLogoTenantId(null)
            if (!file || !targetTenantId) return
            setBusyId(`logo-${targetTenantId}`)
            const url = await uploadLogoFile(file)
            if (url) {
              const res = await updateTenantLogoAction({ tenantId: targetTenantId, logoUrl: url })
              if (res.success) {
                setTenantEditDrafts((prev) =>
                  prev[targetTenantId]
                    ? { ...prev, [targetTenantId]: { ...prev[targetTenantId], logoUrl: url } }
                    : prev
                )
                toast.success('Tenant logo updated')
                router.refresh()
              } else {
                toast.error('Failed to update logo', { description: res.error })
              }
            }
            setBusyId(null)
          }}
        />

        <input
          ref={editLogoInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif,image/avif,image/svg+xml"
          className="hidden"
          onChange={async (e) => {
            const file = e.target.files?.[0]
            e.target.value = ''
            const targetTenantId = editLogoTargetId
            setEditLogoTargetId(null)
            if (!file || !targetTenantId) return
            setBusyId(`edit-logo-${targetTenantId}`)
            const url = await uploadLogoFile(file)
            if (url) {
              setTenantEditDrafts((prev) => {
                const current = prev[targetTenantId]
                if (!current) return prev
                return { ...prev, [targetTenantId]: { ...current, logoUrl: url } }
              })
              toast.success('Logo uploaded — click Save Changes to apply')
            }
            setBusyId(null)
          }}
        />

        <div className="space-y-4">
          {initialTenants.map((tenant) => {
            const daysLeft = Math.max(
              0,
              Math.ceil((Date.parse(tenant.trial_ends_at) - Date.now()) / 86_400_000)
            )
            return (
              <Card key={tenant.id} className="bg-[#111217] border-white/10 p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      title="Click to upload new club logo"
                      disabled={busyId === `logo-${tenant.id}`}
                      onClick={() => {
                        setEditingLogoTenantId(tenant.id)
                        tenantLogoInputRef.current?.click()
                      }}
                      className="group relative h-11 w-11 shrink-0 rounded-xl overflow-hidden bg-black/40 border border-white/10 hover:border-amber-500/60 transition"
                    >
                      <img
                        src={tenant.logo_url || '/bp_logo.png'}
                        alt={tenant.name}
                        className="h-full w-full object-contain p-1.5"
                      />
                      <span className="absolute inset-0 grid place-items-center bg-black/65 opacity-0 group-hover:opacity-100 transition-opacity">
                        <Upload className="h-4 w-4 text-amber-400" />
                      </span>
                    </button>
                    <div>
                      <div className="flex items-center gap-2">
                        <Building2 className="h-4 w-4 text-amber-400" />
                        <h3 className="text-lg font-bold">{tenant.name}</h3>
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold uppercase ${
                            tenant.status === 'active'
                              ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                              : tenant.status === 'suspended'
                                ? 'bg-red-500/15 text-red-300 border border-red-500/30'
                                : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                          }`}
                        >
                          {tenant.status === 'trial' ? `TRIAL · ${daysLeft}d left` : tenant.status}
                        </span>
                        <span className="rounded-full px-2.5 py-0.5 text-[11px] font-bold uppercase bg-white/10 text-zinc-200 border border-white/15">
                          {tenant.package_tier} · {countEnabledModules(tenant.allowed_modules)}/{PACKAGE_MODULES_META.length}
                        </span>
                      </div>
                      <p className="text-xs text-zinc-400 mt-0.5">
                        Tenant slug: <span className="font-mono text-zinc-300">{tenant.slug}</span> · Ends{' '}
                        {new Date(tenant.trial_ends_at).toLocaleDateString('en-IN')}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busyId === tenant.id}
                      onClick={() => handleTenantAction(tenant.id, { extendDays: 90 })}
                    >
                      +90d Trial
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busyId === tenant.id}
                      onClick={() => handleTenantAction(tenant.id, { status: 'active' })}
                    >
                      <PlayCircle className="h-3.5 w-3.5 mr-1 text-emerald-400" /> Activate
                    </Button>
                    {tenant.status !== 'suspended' ? (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busyId === tenant.id}
                        onClick={() => handleTenantAction(tenant.id, { status: 'suspended' })}
                      >
                        <PauseCircle className="h-3.5 w-3.5 mr-1 text-red-400" /> Pause
                      </Button>
                    ) : (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busyId === tenant.id}
                        onClick={() => handleTenantAction(tenant.id, { status: 'trial' })}
                      >
                        Resume
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => toggleEditTenant(tenant)}
                    >
                      <SlidersHorizontal className="h-3.5 w-3.5 mr-1 text-amber-400" /> Edit
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => toggleTenantUsers(tenant)}
                    >
                      <Users className="h-3.5 w-3.5 mr-1 text-sky-400" /> Logins ({tenant.users.length})
                    </Button>
                    <Button
                      size="sm"
                      onClick={() =>
                        setBranchParentId((prev) => (prev === tenant.id ? null : tenant.id))
                      }
                      className="bg-white/10 hover:bg-white/15 text-white"
                    >
                      <GitBranch className="h-3.5 w-3.5 mr-1" /> Add Branch
                    </Button>
                    {tenant.slug !== 'breakpoint' && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busyId === tenant.id}
                        className="border-red-500/30 text-red-400 hover:bg-red-500/10"
                        onClick={async () => {
                          if (!window.confirm(`Delete tenant "${tenant.name}" and ALL of its branches, bookings, customers, and logins from the database? This cannot be undone.`)) return
                          setBusyId(tenant.id)
                          const res = await deleteTenantAction(tenant.id)
                          setBusyId(null)
                          if (res.success) {
                            toast.success(`Deleted tenant ${tenant.name}`)
                            router.refresh()
                          } else {
                            toast.error(res.error)
                          }
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    )}
                  </div>
                </div>

                {packageOpenTenantId === tenant.id && (() => {
                  const draft = tenantEditDrafts[tenant.id] || {
                    name: tenant.name,
                    tagline: tenant.tagline || '',
                    logoUrl: tenant.logo_url || '/bp_logo.png',
                    supportPhone: tenant.support_phone || '',
                    supportEmail: tenant.support_email || '',
                    modules: { ...tenant.allowed_modules },
                  }
                  return (
                  <div className="space-y-4 rounded-xl border border-amber-500/25 bg-black/35 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-sm font-bold text-white">
                          Edit Tenant &amp; Module Controls — {tenant.name}
                        </div>
                        <p className="text-xs text-zinc-400">
                          Update club details, logo, and control which modules appear in this tenant&apos;s Admin Panel, Settings, and customer site.
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => setPackageOpenTenantId(null)}
                        >
                          Cancel
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          disabled={busyId === `pkg-${tenant.id}`}
                          className="bg-amber-500 text-black font-bold hover:bg-amber-400"
                          onClick={async () => {
                            setBusyId(`pkg-${tenant.id}`)
                            const res = await updateTenantPackageAction({
                              tenantId: tenant.id,
                              name: draft.name,
                              tagline: draft.tagline,
                              logoUrl: draft.logoUrl,
                              supportPhone: draft.supportPhone,
                              supportEmail: draft.supportEmail,
                              allowedModules: draft.modules,
                            })
                            setBusyId(null)
                            if (res.success) {
                              toast.success(`Saved ${draft.name || tenant.name} (${res.packageTier})`)
                              setPackageOpenTenantId(null)
                              router.refresh()
                            } else {
                              toast.error('Failed to update tenant', { description: res.error })
                            }
                          }}
                        >
                          {busyId === `pkg-${tenant.id}` ? 'Saving...' : 'Save Changes'}
                        </Button>
                      </div>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                      <div className="space-y-1">
                        <Label className="text-xs">Club Name</Label>
                        <Input
                          value={draft.name}
                          onChange={(e) =>
                            setTenantEditDrafts((prev) => ({
                              ...prev,
                              [tenant.id]: { ...draft, name: e.target.value },
                            }))
                          }
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-xs">Tagline</Label>
                        <Input
                          value={draft.tagline}
                          onChange={(e) =>
                            setTenantEditDrafts((prev) => ({
                              ...prev,
                              [tenant.id]: { ...draft, tagline: e.target.value },
                            }))
                          }
                        />
                      </div>
                      <div className="space-y-1 sm:col-span-2 lg:col-span-1">
                        <Label className="text-xs">Club Logo (Upload or URL)</Label>
                        <div className="flex items-center gap-1.5">
                          <img
                            src={draft.logoUrl || '/bp_logo.png'}
                            alt={draft.name || tenant.name}
                            className="h-9 w-9 shrink-0 rounded-lg object-contain bg-black/50 p-1 border border-white/10"
                          />
                          <Input
                            value={draft.logoUrl}
                            onChange={(e) =>
                              setTenantEditDrafts((prev) => ({
                                ...prev,
                                [tenant.id]: { ...draft, logoUrl: e.target.value },
                              }))
                            }
                            placeholder="Logo URL"
                          />
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={busyId === `edit-logo-${tenant.id}`}
                            onClick={() => {
                              setEditLogoTargetId(tenant.id)
                              editLogoInputRef.current?.click()
                            }}
                            className="h-9 px-2.5 shrink-0"
                            title="Upload logo image"
                          >
                            <Upload className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </div>
                      <div className="space-y-1">
                        <Label className="text-xs">Support Phone (Lock Screen)</Label>
                        <Input
                          value={draft.supportPhone}
                          onChange={(e) =>
                            setTenantEditDrafts((prev) => ({
                              ...prev,
                              [tenant.id]: { ...draft, supportPhone: e.target.value },
                            }))
                          }
                          placeholder="+91 98765 43210"
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-xs">Support Email</Label>
                        <Input
                          type="email"
                          value={draft.supportEmail}
                          onChange={(e) =>
                            setTenantEditDrafts((prev) => ({
                              ...prev,
                              [tenant.id]: { ...draft, supportEmail: e.target.value },
                            }))
                          }
                          placeholder="support@club.com"
                        />
                      </div>
                    </div>

                    <PackageModulesPicker
                      modules={draft.modules}
                      onChange={(next) =>
                        setTenantEditDrafts((prev) => ({
                          ...prev,
                          [tenant.id]: { ...draft, modules: next },
                        }))
                      }
                    />
                  </div>
                  )
                })()}

                {usersOpenTenantId === tenant.id && (() => {
                  const defaultBranchId = tenant.accounts[0]?.id || 'all'
                  const userDraft = userDrafts[tenant.id] || {
                    name: '',
                    email: '',
                    password: '',
                    role: 'staff' as const,
                    accountId: tenant.accounts.length > 1 ? 'all' : defaultBranchId,
                  }
                  const branchNameById = new Map(tenant.accounts.map((a) => [a.id, a.name]))
                  return (
                    <div className="space-y-4 rounded-xl border border-sky-500/25 bg-black/35 p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="text-sm font-bold text-white">
                            Team Logins (Staff &amp; Admin) — {tenant.name}
                          </div>
                          <p className="text-xs text-zinc-400">
                            Staff logins access bookings, check-ins, and active modules without Reports or Settings.
                          </p>
                        </div>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => setUsersOpenTenantId(null)}
                        >
                          Close
                        </Button>
                      </div>

                      {tenant.users.length > 0 && (
                        <div className="grid gap-2 sm:grid-cols-2">
                          {tenant.users.map((u) => {
                            const scopeLabel = u.isAllBranches
                              ? 'All Branches'
                              : u.accountIds
                                  .map((id) => branchNameById.get(id))
                                  .filter(Boolean)
                                  .join(', ') || 'Assigned Branch'
                            return (
                              <div
                                key={u.id}
                                className="flex items-center justify-between gap-3 rounded-lg border border-white/10 bg-black/40 px-3 py-2"
                              >
                                <div className="min-w-0">
                                  <div className="flex items-center gap-2">
                                    <span className="truncate text-xs font-bold text-white">{u.name}</span>
                                    <span
                                      className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                                        u.role === 'admin'
                                          ? 'bg-amber-500/20 text-amber-300'
                                          : 'bg-sky-500/20 text-sky-300'
                                      }`}
                                    >
                                      {u.role}
                                    </span>
                                  </div>
                                  <p className="truncate text-[11px] text-zinc-400">
                                    {u.email} · {scopeLabel}
                                  </p>
                                </div>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  disabled={busyId === `del-user-${u.id}`}
                                  className="h-7 px-2 text-red-400 hover:bg-red-500/10"
                                  title="Remove login"
                                  onClick={async () => {
                                    if (!window.confirm(`Remove login "${u.email}" from ${tenant.name}?`)) return
                                    setBusyId(`del-user-${u.id}`)
                                    const res = await deleteTenantUserAction({
                                      tenantId: tenant.id,
                                      userId: u.id,
                                    })
                                    setBusyId(null)
                                    if (res.success) {
                                      toast.success(`Removed ${u.email}`)
                                      router.refresh()
                                    } else {
                                      toast.error(res.error)
                                    }
                                  }}
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </Button>
                              </div>
                            )
                          })}
                        </div>
                      )}

                      <form
                        onSubmit={async (e) => {
                          e.preventDefault()
                          setBusyId(`add-user-${tenant.id}`)
                          const res = await createTenantUserAction({
                            tenantId: tenant.id,
                            accountId: userDraft.accountId,
                            role: userDraft.role,
                            name: userDraft.name,
                            email: userDraft.email,
                            password: userDraft.password,
                          })
                          setBusyId(null)
                          if (!res.success) {
                            toast.error('Failed to create login', { description: res.error })
                            return
                          }
                          toast.success(`Created ${userDraft.role} login ${userDraft.email}`)
                          setUserDrafts((prev) => ({
                            ...prev,
                            [tenant.id]: {
                              ...userDraft,
                              name: '',
                              email: '',
                              password: '',
                            },
                          }))
                          router.refresh()
                        }}
                        className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-6 pt-2 border-t border-white/10"
                      >
                        <Input
                          placeholder="Staff Name"
                          value={userDraft.name}
                          onChange={(e) =>
                            setUserDrafts((prev) => ({
                              ...prev,
                              [tenant.id]: { ...userDraft, name: e.target.value },
                            }))
                          }
                        />
                        <Input
                          type="email"
                          placeholder="Email *"
                          value={userDraft.email}
                          onChange={(e) =>
                            setUserDrafts((prev) => ({
                              ...prev,
                              [tenant.id]: { ...userDraft, email: e.target.value },
                            }))
                          }
                          required
                        />
                        <Input
                          type="password"
                          placeholder="Password (min 6) *"
                          value={userDraft.password}
                          onChange={(e) =>
                            setUserDrafts((prev) => ({
                              ...prev,
                              [tenant.id]: { ...userDraft, password: e.target.value },
                            }))
                          }
                          required
                        />
                        <select
                          aria-label="Login Role"
                          value={userDraft.role}
                          onChange={(e) =>
                            setUserDrafts((prev) => ({
                              ...prev,
                              [tenant.id]: {
                                ...userDraft,
                                role: e.target.value === 'admin' ? 'admin' : 'staff',
                              },
                            }))
                          }
                          className="h-9 rounded-md border border-white/15 bg-black/50 px-2.5 text-xs font-medium text-white"
                        >
                          <option value="staff">Role: Staff</option>
                          <option value="admin">Role: Admin</option>
                        </select>
                        <select
                          aria-label="Branch Access"
                          value={userDraft.accountId}
                          onChange={(e) =>
                            setUserDrafts((prev) => ({
                              ...prev,
                              [tenant.id]: { ...userDraft, accountId: e.target.value },
                            }))
                          }
                          className="h-9 rounded-md border border-white/15 bg-black/50 px-2.5 text-xs font-medium text-white"
                        >
                          {tenant.accounts.length > 1 && (
                            <option value="all">All Branches</option>
                          )}
                          {tenant.accounts.map((acc) => (
                            <option key={acc.id} value={acc.id}>
                              {acc.name}
                            </option>
                          ))}
                        </select>
                        <Button
                          type="submit"
                          disabled={busyId === `add-user-${tenant.id}`}
                          className="bg-sky-500 text-black font-bold hover:bg-sky-400"
                        >
                          <UserPlus className="h-3.5 w-3.5 mr-1.5" />
                          {busyId === `add-user-${tenant.id}` ? 'Creating...' : 'Add Login'}
                        </Button>
                      </form>
                    </div>
                  )
                })()}

                {branchParentId === tenant.id && (
                  <form
                    onSubmit={handleAddBranch}
                    className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5 rounded-xl border border-amber-500/25 bg-black/30 p-4"
                  >
                    <Input
                      placeholder="Branch Name (e.g. 2KClub OMR)"
                      value={branchName}
                      onChange={(e) => setBranchName(e.target.value)}
                      required
                    />
                    <Input
                      placeholder="Branch Slug (e.g. 2kclub-omr)"
                      value={branchSlug}
                      onChange={(e) => setBranchSlug(e.target.value)}
                      required
                    />
                    <Input
                      placeholder="Custom Domain (optional)"
                      value={branchDomain}
                      onChange={(e) => setBranchDomain(e.target.value)}
                    />
                    <Input
                      type="email"
                      placeholder="Branch Admin Email (opt.)"
                      value={branchEmail}
                      onChange={(e) => setBranchEmail(e.target.value)}
                    />
                    <div className="flex gap-2">
                      <Input
                        type="password"
                        placeholder="Password"
                        value={branchPassword}
                        onChange={(e) => setBranchPassword(e.target.value)}
                      />
                      <Button
                        type="submit"
                        disabled={busyId === 'add-branch'}
                        className="bg-amber-500 text-black font-bold shrink-0"
                      >
                        Save
                      </Button>
                    </div>
                  </form>
                )}

                <div className="space-y-2 pt-2 border-t border-white/10">
                  <div className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                    Branches (Accounts · {tenant.accounts.length})
                  </div>
                  <div className="grid gap-2.5">
                    {tenant.accounts.map((acc) => {
                      const domainValue = domainDrafts[acc.id] ?? acc.custom_domain ?? ''
                      return (
                        <div
                          key={acc.id}
                          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-black/35 px-3.5 py-2.5"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="font-semibold text-sm text-white">{acc.name}</span>
                              <span className="text-[11px] font-mono text-zinc-400">
                                ({acc.slug})
                              </span>
                              {acc.is_default && (
                                <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-zinc-300">
                                  DEFAULT
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2">
                            <div className="flex items-center gap-1">
                              <Globe className="h-3.5 w-3.5 text-zinc-400" />
                              <Input
                                value={domainValue}
                                onChange={(e) =>
                                  setDomainDrafts((prev) => ({ ...prev, [acc.id]: e.target.value }))
                                }
                                placeholder="custom domain"
                                className="h-8 w-44 text-xs bg-black/40 border-white/10"
                              />
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-8 text-xs"
                                onClick={async () => {
                                  const res = await updateBranchAccountAction({
                                    accountId: acc.id,
                                    customDomain: domainValue,
                                  })
                                  if (res.success) {
                                    toast.success('Domain saved')
                                    router.refresh()
                                  } else {
                                    toast.error(res.error)
                                  }
                                }}
                              >
                                Save
                              </Button>
                            </div>

                            <Button
                              size="sm"
                              variant="outline"
                              className="h-8 text-xs"
                              onClick={async () => {
                                const res = await updateBranchAccountAction({
                                  accountId: acc.id,
                                  onlinePaymentsEnabled: !acc.online_payments_enabled,
                                })
                                if (res.success) {
                                  toast.success(
                                    !acc.online_payments_enabled
                                      ? 'Online payments enabled'
                                      : 'Online payments disabled'
                                  )
                                  router.refresh()
                                } else {
                                  toast.error(res.error)
                                }
                              }}
                            >
                              <CreditCard className="h-3.5 w-3.5 mr-1" />
                              {acc.online_payments_enabled ? 'Pay: ON' : 'Pay: OFF'}
                            </Button>

                            <Button
                              size="sm"
                              variant="outline"
                              className="h-8 text-xs"
                              onClick={async () => {
                                const nextStatus = acc.status === 'active' ? 'suspended' : 'active'
                                const res = await updateBranchAccountAction({
                                  accountId: acc.id,
                                  status: nextStatus,
                                })
                                if (res.success) {
                                  toast.success(
                                    nextStatus === 'suspended' ? 'Branch paused' : 'Branch resumed'
                                  )
                                  router.refresh()
                                } else {
                                  toast.error(res.error)
                                }
                              }}
                            >
                              {acc.status === 'suspended' ? 'Resume' : 'Pause'}
                            </Button>

                            <Button
                              size="sm"
                              className="h-8 text-xs bg-amber-500/20 text-amber-300 hover:bg-amber-500/30 border border-amber-500/30"
                              onClick={() => handleOpenBranch(acc.slug)}
                            >
                              Open Branch <ExternalLink className="h-3 w-3 ml-1" />
                            </Button>

                            {!acc.is_default && tenant.accounts.length > 1 && (
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-8 px-2 border-red-500/30 text-red-400 hover:bg-red-500/10"
                                title="Delete branch"
                                onClick={async () => {
                                  if (!window.confirm(`Delete branch "${acc.name}" and all of its database records? This cannot be undone.`)) return
                                  const res = await deleteBranchAccountAction(acc.id)
                                  if (res.success) {
                                    toast.success(`Deleted branch ${acc.name}`)
                                    router.refresh()
                                  } else {
                                    toast.error(res.error)
                                  }
                                }}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </Button>
                            )}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>
              </Card>
            )
          })}
        </div>
      </div>
    </div>
  )
}
