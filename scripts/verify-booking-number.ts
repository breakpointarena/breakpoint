/**
 * Verifies booking number conflict detection and retry allocation.
 *
 *   npx tsx scripts/verify-booking-number.ts
 */
import assert from 'node:assert/strict'
import { allocateUniqueBookingNumber, isBookingNumberConflict } from '../lib/bookings/bookingNumber'

let failures = 0
async function check(name: string, run: () => void | Promise<void>) {
  try {
    await run()
    console.log(`  PASS  ${name}`)
  } catch (err: any) {
    failures++
    console.error(`  FAIL  ${name}\n        ${err.message}`)
  }
}

async function main() {
  console.log('\nBooking number conflict detection and retry')

  await check('recognizes Postgres 23505 on bookings_booking_number_key', () => {
    assert.equal(
      isBookingNumberConflict({
        code: '23505',
        message: 'duplicate key value violates unique constraint "bookings_booking_number_key"',
      }),
      true
    )
  })

  await check('ignores unrelated unique constraint violations', () => {
    assert.equal(
      isBookingNumberConflict({
        code: '23505',
        message: 'duplicate key value violates unique constraint "customers_phone_key"',
      }),
      false
    )
  })

  await check('ignores non-conflict errors', () => {
    assert.equal(
      isBookingNumberConflict({
        code: '23503',
        message: 'foreign key violation',
      }),
      false
    )
  })

  await check('retries with a fresh booking number on 23505 conflict', async () => {
    const generated = ['BP-20261205-001', 'BP-20261205-002']
    let idx = 0
    const seen: string[] = []

    const created = await allocateUniqueBookingNumber(
      async () => generated[idx++],
      async (num) => {
        seen.push(num)
        if (num === 'BP-20261205-001') {
          return {
            data: null,
            error: {
              code: '23505',
              message: 'duplicate key value violates unique constraint "bookings_booking_number_key"',
            },
          }
        }
        return { data: { id: 'ok', booking_number: num }, error: null }
      }
    )

    assert.deepEqual(seen, ['BP-20261205-001', 'BP-20261205-002'])
    assert.equal(created.booking_number, 'BP-20261205-002')
  })

  await check('does not retry on unrelated errors', async () => {
    let calls = 0
    await assert.rejects(
      () =>
        allocateUniqueBookingNumber(
          async () => 'BP-20261205-001',
          async () => {
            calls++
            return { data: null, error: { code: '23503', message: 'fk error' } }
          }
        ),
      (err: any) => err?.code === '23503'
    )
    assert.equal(calls, 1)
  })

  if (failures > 0) {
    console.error(`\n${failures} booking number check(s) failed.\n`)
    process.exit(1)
  }
  console.log('\nAll booking number checks passed.\n')
}

void main()
