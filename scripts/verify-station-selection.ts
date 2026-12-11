/**
 * Verifies individual station selection rules and labels for Medium Snooker and PS5.
 *
 *   npx tsx scripts/verify-station-selection.ts
 */
import assert from 'node:assert/strict'
import {
  requiresIndividualStationSelection,
  stationDisplayLabel,
  stationShortLabel,
} from '../lib/bookings/stationSelection'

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

console.log('\nIndividual station selection')

check('enables individual selection for medium_snooker and ps5 only', () => {
  assert.equal(requiresIndividualStationSelection('medium_snooker'), true)
  assert.equal(requiresIndividualStationSelection('ps5'), true)
  assert.equal(requiresIndividualStationSelection('private_ps5'), false)
  assert.equal(requiresIndividualStationSelection('american_pool'), false)
  assert.equal(requiresIndividualStationSelection('standard_snooker'), false)
  assert.equal(requiresIndividualStationSelection(null), false)
})

check('formats booking space card labels for PS5 Station 1/2 and Medium 1/2', () => {
  assert.equal(stationDisplayLabel('ps5', 'PS5 Console', '1'), 'PS5 Station 1')
  assert.equal(stationDisplayLabel('ps5', 'PS5 Console', '2'), 'PS5 Station 2')
  assert.equal(stationDisplayLabel('medium_snooker', 'Medium Snooker Table', '1'), 'Medium Snooker Table 1')
  assert.equal(stationDisplayLabel('medium_snooker', 'Medium Snooker Table', '2'), 'Medium Snooker Table 2')
})

check('formats check-in picker labels for PS5 Station 1/2 and Medium 1/2', () => {
  assert.equal(stationShortLabel('ps5', 0), 'PS5 Station 1')
  assert.equal(stationShortLabel('ps5', 1), 'PS5 Station 2')
  assert.equal(stationShortLabel('medium_snooker', 0), 'Medium 1')
  assert.equal(stationShortLabel('medium_snooker', 1), 'Medium 2')
})

if (failures > 0) {
  console.error(`\n${failures} station selection check(s) failed.\n`)
  process.exit(1)
}
console.log('\nAll station selection checks passed.\n')
