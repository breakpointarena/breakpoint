import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { loadEnvConfig } from '@next/env'

loadEnvConfig(process.cwd())

async function run() {
  const { rawSupabaseAdmin } = await import('../lib/supabase/raw')
  const { runWithAccountId, supabaseAdmin } = await import('../lib/supabase/server')

  const suffix = Date.now()
  let tenantId: string | null = null
  let accountAId: string | null = null
  let accountBId: string | null = null

  try {
    // 1. Create a test tenant with two branches (multi-branch isolation)
    const { data: tenant, error: tenantErr } = await rawSupabaseAdmin
      .from('tenants')
      .insert({
        slug: `test-tenant-${suffix}`,
        name: `Test Club ${suffix}`,
        short_name: 'TestClub',
        status: 'trial',
        trial_ends_at: new Date(Date.now() + 90 * 86_400_000).toISOString(),
      })
      .select('id')
      .single()

    assert.equal(tenantErr, null, tenantErr?.message)
    tenantId = tenant!.id

    const { data: branchA, error: errA } = await rawSupabaseAdmin
      .from('accounts')
      .insert({
        tenant_id: tenantId,
        slug: `branch-a-${suffix}`,
        name: 'Test Club Branch A',
        online_payments_enabled: false,
      })
      .select('id')
      .single()
    assert.equal(errA, null, errA?.message)
    accountAId = branchA!.id

    const { data: branchB, error: errB } = await rawSupabaseAdmin
      .from('accounts')
      .insert({
        tenant_id: tenantId,
        slug: `branch-b-${suffix}`,
        name: 'Test Club Branch B',
        online_payments_enabled: false,
      })
      .select('id')
      .single()
    assert.equal(errB, null, errB?.message)
    accountBId = branchB!.id

    // 2. Per-account arena_settings rows work independently
    await runWithAccountId(accountAId!, async () => {
      const { error } = await (supabaseAdmin as any)
        .from('arena_settings')
        .upsert({ account_id: accountAId, food_enabled: false }, { onConflict: 'account_id' })
      assert.equal(error, null, error?.message)
    })
    await runWithAccountId(accountBId!, async () => {
      const { error } = await (supabaseAdmin as any)
        .from('arena_settings')
        .upsert({ account_id: accountBId, food_enabled: true }, { onConflict: 'account_id' })
      assert.equal(error, null, error?.message)
    })

    const settingsA = await runWithAccountId(accountAId!, async () => {
      const { data } = await (supabaseAdmin as any)
        .from('arena_settings')
        .select('food_enabled')
        .maybeSingle()
      return data
    })
    const settingsB = await runWithAccountId(accountBId!, async () => {
      const { data } = await (supabaseAdmin as any)
        .from('arena_settings')
        .select('food_enabled')
        .maybeSingle()
      return data
    })
    assert.equal(settingsA?.food_enabled, false)
    assert.equal(settingsB?.food_enabled, true)

    // 3. Same customer phone can exist independently across Branch A and Branch B
    const sharedPhone = `9${String(suffix).slice(-9)}`
    const custA = await runWithAccountId(accountAId!, async () => {
      const { data, error } = await supabaseAdmin.rpc('get_or_create_customer', {
        p_phone: sharedPhone,
        p_name: 'Alice Branch A',
      } as any)
      assert.equal(error, null, error?.message)
      return data as string
    })

    const custB = await runWithAccountId(accountBId!, async () => {
      const { data, error } = await supabaseAdmin.rpc('get_or_create_customer', {
        p_phone: sharedPhone,
        p_name: 'Alice Branch B',
      } as any)
      assert.equal(error, null, error?.message)
      return data as string
    })
    assert.notEqual(custA, custB)

    // Branch A query only sees Branch A's customer, never Branch B's
    const listA = await runWithAccountId(accountAId!, async () => {
      const { data } = await supabaseAdmin.from('customers').select('id, name')
      return data || []
    })
    assert.equal(listA.length, 1)
    assert.equal(listA[0].name, 'Alice Branch A')

    // 4. Booking numbers & promo codes isolate cleanly per branch
    const bnA = await runWithAccountId(accountAId!, async () => {
      const { data, error } = await supabaseAdmin.rpc('generate_booking_number')
      assert.equal(error, null, error?.message)
      return data as string
    })
    const bnB = await runWithAccountId(accountBId!, async () => {
      const { data, error } = await supabaseAdmin.rpc('generate_booking_number')
      assert.equal(error, null, error?.message)
      return data as string
    })
    assert.equal(bnA, bnB) // Both start fresh at -001 for their own account!

    // 5. Customer OTP session token issued on Branch A does not validate on Branch B
    const otpHash = crypto.createHash('sha256').update('123456').digest('hex')
    const tokenHash = crypto.createHash('sha256').update(`tok-${suffix}`).digest('hex')
    const expiresAt = new Date(Date.now() + 300_000).toISOString()

    await runWithAccountId(accountAId!, async () => {
      const { data: begun, error: bErr } = await supabaseAdmin.rpc('begin_otp_session', {
        p_phone: sharedPhone,
        p_otp_hash: otpHash,
        p_otp_expires_at: expiresAt,
        p_max_per_hour: 5,
        p_cooldown_seconds: 1,
        p_max_resends: 3,
      } as any)
      assert.equal(bErr, null, bErr?.message)
      const sessionId = (begun as any[])[0].session_id

      const { error: uErr } = await supabaseAdmin
        .from('otp_sessions')
        .update({
          is_verified: true,
          session_token_hash: tokenHash,
          session_expires_at: new Date(Date.now() + 3_600_000).toISOString(),
        })
        .eq('id', sessionId)
      assert.equal(uErr, null, uErr?.message)
    })

    const validInA = await runWithAccountId(accountAId!, async () => {
      const { data } = await supabaseAdmin.rpc('validate_session_token', {
        p_session_token_hash: tokenHash,
      } as any)
      return (data as any[])[0]
    })
    const validInB = await runWithAccountId(accountBId!, async () => {
      const { data } = await supabaseAdmin.rpc('validate_session_token', {
        p_session_token_hash: tokenHash,
      } as any)
      return (data as any[])[0]
    })
    assert.equal(validInA?.is_valid, true)
    assert.equal(validInB?.is_valid, false)

    // 6. Check-in triggers (bookings -> shared_play_participants -> shared_play_periods) preserve account_id cleanly
    await runWithAccountId(accountAId!, async () => {
      const { data: bookingRow, error: bkErr } = await supabaseAdmin
        .from('bookings')
        .insert({
          booking_number: bnA,
          customer_id: custA,
          customer_name: 'Alice Branch A',
          customer_phone: sharedPhone,
          status: 'confirmed',
          total_amount: 0,
        })
        .select('id')
        .single()
      assert.equal(bkErr, null, bkErr?.message)

      const { error: ciErr } = await supabaseAdmin
        .from('bookings')
        .update({ status: 'checked_in', checked_in_at: new Date().toISOString() })
        .eq('id', bookingRow!.id)
      assert.equal(ciErr, null, ciErr?.message)

      const { data: parts } = await supabaseAdmin
        .from('shared_play_participants')
        .select('id, account_id')
        .eq('booking_id', bookingRow!.id)
      assert.ok((parts || []).length >= 1, 'Expected check-in trigger to create shared_play_participants')
      assert.equal(parts![0].account_id, accountAId)

      const { data: periods } = await supabaseAdmin
        .from('shared_play_periods')
        .select('id, account_id')
        .eq('participant_id', parts![0].id)
      assert.ok((periods || []).length >= 1, 'Expected check-in trigger to create shared_play_periods')
      assert.equal(periods![0].account_id, accountAId)
    })

    console.log('All multi-tenant & multi-branch isolation checks passed.')
  } finally {
    // Cleanup temporary test rows
    if (accountAId || accountBId) {
      const ids = [accountAId, accountBId].filter(Boolean) as string[]
      await rawSupabaseAdmin.from('shared_play_periods').delete().in('account_id', ids)
      await rawSupabaseAdmin.from('shared_play_participants').delete().in('account_id', ids)
      await rawSupabaseAdmin.from('booking_payment_events').delete().in('account_id', ids)
      await rawSupabaseAdmin.from('bookings').delete().in('account_id', ids)
      await rawSupabaseAdmin.from('otp_sessions').delete().in('account_id', ids)
      await rawSupabaseAdmin.from('booking_number_counters').delete().in('account_id', ids)
      await rawSupabaseAdmin.from('customers').delete().in('account_id', ids)
      await rawSupabaseAdmin.from('arena_settings').delete().in('account_id', ids)
      await rawSupabaseAdmin.from('accounts').delete().in('id', ids)
    }
    if (tenantId) {
      await rawSupabaseAdmin.from('tenants').delete().eq('id', tenantId)
    }
  }
}

run().catch((err) => {
  console.error(err)
  process.exit(1)
})
