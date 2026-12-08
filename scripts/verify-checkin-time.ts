/**
 * Check-in time resolution and fixed-booking play-time calculation from check-in:
 *
 *   npm run test:checkin-time
 */

import assert from 'node:assert/strict'
import { resolveCheckInTime } from '../lib/bookings/walkInSession'
import { fixedBookingCheckoutEstimate } from '../lib/bookings/liveSessionAmount'

let failures = 0

function check(name: string, run: () => void) {
  try {
    run()
    console.log(`  PASS  ${name}`)
  } catch (err: any) {
    failures++
    console.error(`  FAIL  ${name}\n        ${err.message}`)
  }
}

// 10:20 PM IST on 2026-12-07
const NOW = new Date('2026-12-07T22:20:00+05:30')

console.log('\nResolving check-in times from the popup')

check('accepts today check-in time at or before now', () => {
  const res = resolveCheckInTime({ date: '2026-12-07', clock: '22:05' }, NOW)
  assert.equal(res.ok, true)
  if (res.ok) {
    assert.equal(res.clock, '22:05')
    assert.equal(new Date(res.checkedInAt).toISOString(), new Date('2026-12-07T22:05:00+05:30').toISOString())
  }
})

check('refuses future check-in for walk-ins when allowFuture is false', () => {
  const res = resolveCheckInTime({ date: '2026-12-07', clock: '22:45', allowFuture: false }, NOW)
  assert.equal(res.ok, false)
})

check('allows scheduled check-in adjustment when allowFuture is true for fixed bookings', () => {
  const res = resolveCheckInTime({ date: '2026-12-07', clock: '23:00', allowFuture: true }, NOW)
  assert.equal(res.ok, true)
})

check('refuses check-in older than max backdate window', () => {
  const res = resolveCheckInTime({ date: '2026-12-07', clock: '08:00' }, NOW)
  assert.equal(res.ok, false)
})

console.log('\nFixed booking play time & overtime calculated from checked_in_at')

const baseSlotBooking = {
  billed_on_actual_time: false,
  shared_play_enabled: false,
  booking_device_slots: [
    {
      slot_date: '2026-12-07',
      slot_start_time: '23:00:00',
      slot_end_time: '00:00:00',
      duration_hours: 1,
      slot_total: 300,
      hourly_rate: 300,
    },
  ],
}

check('early check-in at 10:15 PM checked out at 11:45 PM measures 90m and 0.5h overtime', () => {
  const est = fixedBookingCheckoutEstimate(
    {
      ...baseSlotBooking,
      checked_in_at: '2026-12-07T22:15:00+05:30',
    },
    new Date('2026-12-07T23:45:00+05:30')
  )
  assert.ok(est !== null)
  assert.equal(est.playedMinutes, 90)
  assert.equal(est.extensionAmount, 150)
  assert.equal(est.deviceSubtotal, 450)
})

check('late check-in at 11:15 PM checked out at 12:15 AM measures 60m with zero overtime', () => {
  const est = fixedBookingCheckoutEstimate(
    {
      ...baseSlotBooking,
      checked_in_at: '2026-12-07T23:15:00+05:30',
    },
    new Date('2026-12-08T00:15:00+05:30')
  )
  assert.ok(est !== null)
  assert.equal(est.playedMinutes, 60)
  assert.equal(est.extensionAmount, 0)
  assert.equal(est.deviceSubtotal, 300)
})

check('unpaid early check-in at 9:03 PM checked out at 9:30 PM bills actual 27m (₹135)', () => {
  const est = fixedBookingCheckoutEstimate(
    {
      ...baseSlotBooking,
      booking_source: 'walk-in',
      amount_paid: 0,
      checked_in_at: '2026-12-08T21:03:00+05:30',
      booking_device_slots: [
        {
          slot_date: '2026-12-08',
          slot_start_time: '21:30:00',
          slot_end_time: '22:30:00',
          duration_hours: 1,
          slot_total: 300,
          hourly_rate: 300,
        },
      ],
    },
    new Date('2026-12-08T21:30:00+05:30')
  )
  assert.ok(est !== null)
  assert.equal(est.playedMinutes, 27)
  assert.equal(est.deviceSubtotal, 135)
})

check('paid online booking preserves ₹300 minimum when leaving at 9:30 PM after 9:03 PM check-in', () => {
  const est = fixedBookingCheckoutEstimate(
    {
      ...baseSlotBooking,
      booking_source: 'online',
      amount_paid: 300,
      checked_in_at: '2026-12-08T21:03:00+05:30',
      booking_device_slots: [
        {
          slot_date: '2026-12-08',
          slot_start_time: '21:30:00',
          slot_end_time: '22:30:00',
          duration_hours: 1,
          slot_total: 300,
          hourly_rate: 300,
        },
      ],
    },
    new Date('2026-12-08T21:30:00+05:30')
  )
  assert.ok(est !== null)
  assert.equal(est.playedMinutes, 27)
  assert.equal(est.deviceSubtotal, 300)
})

console.log(
  failures === 0
    ? '\nAll check-in time checks passed.\n'
    : `\n${failures} check(s) failed.\n`
)

process.exitCode = failures === 0 ? 0 : 1
