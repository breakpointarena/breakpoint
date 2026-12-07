/**
 * Upcoming free slot window calculations for the Bookings tab:
 *
 *   npm run test:free-slots
 */

import assert from 'node:assert/strict'
import {
  computeStationFreeWindows,
  computeTypeAnyStationFreeWindows,
  formatFreeDuration,
  formatFreeWindowRange,
  mergeBusyRanges,
} from '../lib/bookings/freeSlots'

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

console.log('\nMerging busy ranges')

check('clamps and merges overlapping or touching intervals', () => {
  const merged = mergeBusyRanges(
    [
      { start: 1100, end: 1260 },
      { start: 1260, end: 1320 },
      { start: 1290, end: 1350 },
      { start: 900, end: 1000 }, // before windowStart
    ],
    1200,
    1440
  )
  assert.deepEqual(merged, [{ start: 1200, end: 1350 }])
})

console.log('\nStation free windows')

check('returns Now window before evening booking and trailing window until midnight', () => {
  const windows = computeStationFreeWindows(
    [{ start: 1320, end: 1380 }], // 10:00 PM - 11:00 PM
    1275, // 9:15 PM
    1440,
    1,
    true
  )
  assert.equal(windows.length, 2)
  assert.deepEqual(windows[0], {
    startMinutes: 1275,
    endMinutes: 1320,
    durationMinutes: 45,
    isNow: true,
  })
  assert.deepEqual(windows[1], {
    startMinutes: 1380,
    endMinutes: 1440,
    durationMinutes: 60,
    isNow: false,
  })
  assert.equal(formatFreeWindowRange(windows[0]), 'Now – 10:00 PM')
  assert.equal(formatFreeWindowRange(windows[1]), '11:00 PM – Midnight')
  assert.equal(formatFreeDuration(windows[0].durationMinutes), '45m')
})

check('returns empty when busy right through midnight', () => {
  const windows = computeStationFreeWindows(
    [{ start: 1200, end: 1500 }],
    1260,
    1440,
    1,
    true
  )
  assert.deepEqual(windows, [])
})

console.log('\nDevice-type any-station-free sweep')

check('combines staggered bookings across two stations into one continuous window', () => {
  // Station 1 busy 9:00 PM - 10:00 PM; Station 2 busy 10:00 PM - 11:00 PM.
  // At least 1 station is free the entire evening from 9:00 PM to Midnight!
  const windows = computeTypeAnyStationFreeWindows(
    [
      [{ start: 1260, end: 1320 }],
      [{ start: 1320, end: 1380 }],
    ],
    1260,
    1440,
    1,
    true
  )
  assert.equal(windows.length, 1)
  assert.equal(windows[0].startMinutes, 1260)
  assert.equal(windows[0].endMinutes, 1440)
  assert.equal(windows[0].durationMinutes, 180)
  assert.equal(windows[0].isNow, true)
  assert.equal(windows[0].freeStationCount, 1)
})

check('splits windows when all stations overlap simultaneously', () => {
  // Both stations busy 9:30 PM - 10:30 PM (1290 - 1350)
  const windows = computeTypeAnyStationFreeWindows(
    [
      [{ start: 1290, end: 1350 }],
      [{ start: 1260, end: 1380 }],
    ],
    1260,
    1440,
    1,
    true
  )
  assert.equal(windows.length, 2)
  assert.deepEqual(windows[0], {
    startMinutes: 1260,
    endMinutes: 1290,
    durationMinutes: 30,
    isNow: true,
    freeStationCount: 1,
  })
  assert.deepEqual(windows[1], {
    startMinutes: 1350,
    endMinutes: 1440,
    durationMinutes: 90,
    isNow: false,
    freeStationCount: 1,
  })
})

console.log(
  failures === 0
    ? '\nAll free slots checks passed.\n'
    : `\n${failures} check(s) failed.\n`
)

process.exitCode = failures === 0 ? 0 : 1
