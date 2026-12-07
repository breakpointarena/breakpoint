/**
 * Booking-linked Snooker Accessories invariants:
 *
 *   npm run test:booking-accessories
 *
 * Verifies:
 *  - revenueSplit allocates payments and discounts across device -> food -> accessories
 *  - collected halves + accessoriesCollected + overpaid always match amountPaid
 *  - annotateRemovableAccessoryItems gates removal on unpaid line items
 *  - liveSessionEstimate and fixedBookingCheckoutEstimate include accessories_subtotal
 */

import assert from 'node:assert/strict'
import { revenueSplit } from '../lib/payments/revenueSplit'
import { annotateRemovableAccessoryItems } from '../lib/bookings/foodItems'
import {
  fixedBookingCheckoutEstimate,
  liveSessionEstimate,
} from '../lib/bookings/liveSessionAmount'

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

console.log('\nRevenue split with accessories')

check('collects device, food, then accessories in order', () => {
  const split = revenueSplit({
    deviceSubtotal: 300,
    foodSubtotal: 150,
    accessoriesSubtotal: 250,
    amountPaid: 520,
  })
  assert.equal(split.deviceCollected, 300)
  assert.equal(split.foodCollected, 150)
  assert.equal(split.accessoriesCollected, 70)
  assert.equal(split.accessoriesOutstanding, 180)
  assert.equal(split.collected, 520)
  assert.equal(split.outstanding, 180)
})

check('device + food booking revenue excludes accessoriesCollected', () => {
  const split = revenueSplit({
    deviceSubtotal: 300,
    foodSubtotal: 150,
    accessoriesSubtotal: 250,
    amountPaid: 700,
  })
  assert.equal(split.deviceCollected + split.foodCollected, 450)
  assert.equal(split.accessoriesCollected, 250)
  assert.equal(split.outstanding, 0)
})

check('discounts settle device -> food -> accessories', () => {
  const split = revenueSplit({
    deviceSubtotal: 200,
    foodSubtotal: 100,
    accessoriesSubtotal: 150,
    promoDiscount: 350,
    amountPaid: 100,
  })
  assert.equal(split.deviceCharged, 0)
  assert.equal(split.foodCharged, 0)
  assert.equal(split.accessoriesCharged, 100)
  assert.equal(split.accessoriesCollected, 100)
  assert.equal(split.outstanding, 0)
})

check('invariants hold across combinations with accessoriesSubtotal', () => {
  for (const device of [0, 250]) {
    for (const food of [0, 120.5]) {
      for (const acc of [0, 80, 349.75]) {
        for (const discount of [0, 100, 600]) {
          for (const paid of [0, 90, 370.5, 1200]) {
            const split = revenueSplit({
              deviceSubtotal: device,
              foodSubtotal: food,
              accessoriesSubtotal: acc,
              promoDiscount: discount,
              amountPaid: paid,
            })
            const attributed =
              split.deviceCollected +
              split.foodCollected +
              split.accessoriesCollected +
              split.overpaid
            assert.ok(
              Math.abs(attributed - paid) < 0.011,
              `attributed ${attributed} != paid ${paid}`
            )
            assert.ok(
              split.accessoriesCollected <= split.accessoriesCharged + 0.011,
              'accessories over-collected'
            )
            assert.ok(
              Math.abs(split.collected + split.outstanding - split.totalCharged) < 0.011,
              'collected + outstanding != totalCharged'
            )
          }
        }
      }
    }
  }
})

console.log('\nRemovable accessory items')

check('only unpaid admin accessory items can be removed', () => {
  const rows = annotateRemovableAccessoryItems(
    [
      { id: 'acc-1', accessory_id: 'shop-1', item_name: 'Chalk', quantity: 1 },
      { id: 'acc-2', accessory_id: 'shop-2', item_name: 'Glove', quantity: 1 },
    ],
    [
      { item_type: 'accessory', added_by: 'admin', accessory_item_id: 'acc-1', is_paid: true },
      { item_type: 'accessory', added_by: 'admin', accessory_item_id: 'acc-2', is_paid: false },
    ]
  )
  assert.equal(rows[0].removable, false)
  assert.equal(rows[1].removable, true)
})

console.log('\nCheckout estimates include accessories_subtotal')

check('fixedBookingCheckoutEstimate adds accessories_subtotal to totalAmount', () => {
  const est = fixedBookingCheckoutEstimate(
    {
      food_subtotal: 120,
      accessories_subtotal: 180,
      promo_discount: 50,
      booking_device_slots: [
        {
          slot_date: '2026-12-07',
          slot_start_time: '10:00',
          slot_end_time: '11:00',
          duration_hours: 1,
          slot_total: 300,
          hourly_rate: 300,
        },
      ],
    },
    new Date('2026-12-07T11:00:00+05:30')
  )
  assert.ok(est !== null)
  assert.equal(est.deviceSubtotal, 300)
  assert.equal(est.totalAmount, 550)
})

check('liveSessionEstimate includes accessories_subtotal in totalAmount', () => {
  const now = new Date('2026-12-07T11:00:00.000Z')
  const est = liveSessionEstimate(
    {
      billed_on_actual_time: true,
      status: 'checked_in',
      checked_in_at: '2026-12-07T10:00:00.000Z',
      food_subtotal: 100,
      accessories_subtotal: 250,
      booking_device_slots: [{ hourly_rate: 300 }],
    },
    now
  )
  assert.ok(est !== null)
  assert.equal(est.deviceSubtotal, 300)
  assert.equal(est.totalAmount, 650)
})

console.log(
  failures === 0
    ? '\nAll booking accessories checks passed.\n'
    : `\n${failures} check(s) failed.\n`
)

process.exitCode = failures === 0 ? 0 : 1
