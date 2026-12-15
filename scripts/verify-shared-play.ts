import assert from 'node:assert/strict'
import {
  calculateSharedPlayShares,
  canLinkSharedPlayParticipantCustomer,
  computeSharedPlayPrepaidAllocation,
  computeSharedPlayPrepaidAvailable,
  formatSharedPlayWalletSurplusNote,
  getSharedPlayParticipantChargeAmount,
  getFoodAssignableParticipants,
  getParticipantFrameStats,
  getSharedPlayFrames,
  getSharedPlaySessions,
  getUnresolvedLoserPayFrames,
  resolveBookingPlayMode,
  resolveSharedPlayOwnerParticipantId,
  supportsSplitOrLoserPayMode,
} from '../lib/bookings/sharedPlay'
import { liveSessionEstimate } from '../lib/bookings/liveSessionAmount'

const end = new Date('2026-10-11T11:00:00.000Z')
const start = '2026-10-11T10:00:00.000Z'
const middle = '2026-10-11T10:30:00.000Z'

const playSessions = getSharedPlaySessions(
  [
    { id: 'a-first', participant_id: 'a', started_at: start, ended_at: '2026-10-11T10:20:00.000Z' },
    { id: 'b-overlap', participant_id: 'b', started_at: '2026-10-11T10:05:00.000Z', ended_at: '2026-10-11T10:15:00.000Z' },
    { id: 'a-resume', participant_id: 'a', started_at: '2026-10-11T10:30:00.000Z', ended_at: null },
  ],
  end
)
assert.deepEqual(playSessions, [
  { participantIds: ['a'], startedAt: new Date(start).getTime(), endedAt: new Date('2026-10-11T10:05:00.000Z').getTime() },
  { participantIds: ['a', 'b'], startedAt: new Date('2026-10-11T10:05:00.000Z').getTime(), endedAt: new Date('2026-10-11T10:15:00.000Z').getTime() },
  { participantIds: ['a'], startedAt: new Date('2026-10-11T10:15:00.000Z').getTime(), endedAt: new Date('2026-10-11T10:20:00.000Z').getTime() },
  { participantIds: ['a'], startedAt: new Date('2026-10-11T10:30:00.000Z').getTime(), endedAt: end.getTime() },
])

const timedShares = calculateSharedPlayShares(
  [
    { id: 'a-first', participant_id: 'a', started_at: start, ended_at: null },
    { id: 'b-later', participant_id: 'b', started_at: middle, ended_at: null },
  ],
  600,
  0,
  4,
  600,
  end
)
assert.deepEqual(timedShares.shares, [
  { participantId: 'a', amount: 450 },
  { participantId: 'b', amount: 150 },
])
assert.deepEqual(timedShares.sessions.map(({ amount }) => amount), [300, 300])
assert.equal(timedShares.trackedHours, 1)

const pausedShares = calculateSharedPlayShares(
  [
    { id: 'a-first-period', participant_id: 'a', started_at: start, ended_at: '2026-10-11T10:10:00.000Z' },
    { id: 'a-second-period', participant_id: 'a', started_at: '2026-10-11T10:20:00.000Z', ended_at: '2026-10-11T10:30:00.000Z' },
  ],
  60,
  0,
  1,
  null,
  end
)
assert.equal(pausedShares.trackedHours, 1 / 3)
assert.deepEqual(pausedShares.shares, [{ participantId: 'a', amount: 20 }])
assert.equal(pausedShares.deviceCharges, 20)
assert.equal(
  pausedShares.shares.reduce((total, share) => total + share.amount, 0),
  pausedShares.deviceCharges + pausedShares.extraPlayersTotal
)

assert.equal(getSharedPlayParticipantChargeAmount({
  chargeAmount: 0,
  billedAmount: 0,
  foodAmount: 40,
  accessoriesAmount: 0,
  manualDiscountAmount: 0,
  settledAmount: 0,
}), 40)
assert.equal(getSharedPlayParticipantChargeAmount({
  chargeAmount: 0,
  billedAmount: 0,
  foodAmount: 40,
  accessoriesAmount: 0,
  manualDiscountAmount: 40,
  settledAmount: 0,
}), 0)
assert.equal(getSharedPlayParticipantChargeAmount({
  chargeAmount: 25,
  billedAmount: 0,
  foodAmount: 40,
  accessoriesAmount: 0,
  manualDiscountAmount: 0,
  settledAmount: 0,
}), 25)

const extraPlayerShares = calculateSharedPlayShares(
  ['a', 'b', 'c'].map(participantId => ({
    id: participantId,
    participant_id: participantId,
    started_at: start,
    ended_at: middle,
  })),
  200,
  150,
  1,
  100,
  end
)
assert.equal(extraPlayerShares.extraPlayersTotal, 150)
assert.deepEqual(extraPlayerShares.shares, [
  { participantId: 'a', amount: 83.34 },
  { participantId: 'b', amount: 83.33 },
  { participantId: 'c', amount: 83.33 },
])
assert.equal(
  extraPlayerShares.shares.reduce((total, share) => total + share.amount, 0),
  250
)
assert.deepEqual(extraPlayerShares.sessions.map(({ amount }) => amount), [250])

const sharedLiveEstimate = liveSessionEstimate(
  {
    billed_on_actual_time: true,
    shared_play_enabled: true,
    status: 'checked_in',
    checked_in_at: start,
    food_subtotal: 50,
    booking_device_slots: [{
      hourly_rate: 60,
      player_count: 1,
      included_players: 1,
      extra_player_charge: 0,
    }],
    shared_play_participants: [{
      id: 'a',
      shared_play_periods: [
        { id: 'a-before-pause', participant_id: 'a', started_at: start, ended_at: '2026-10-11T10:10:00.000Z' },
        { id: 'a-after-pause', participant_id: 'a', started_at: '2026-10-11T10:20:00.000Z', ended_at: null },
      ],
    }],
  },
  new Date('2026-10-11T10:30:00.000Z')
)
assert.equal(sharedLiveEstimate?.playedMinutes, 20)
assert.equal(sharedLiveEstimate?.deviceSubtotal, 20)
assert.equal(sharedLiveEstimate?.totalAmount, 70)

// Unlinked participants can be tagged both while checked in and after checkout (completed).
assert.equal(canLinkSharedPlayParticipantCustomer({ bookingStatus: 'checked_in', customerId: null }), true)
assert.equal(canLinkSharedPlayParticipantCustomer({ bookingStatus: 'completed', customerId: null }), true)
assert.equal(canLinkSharedPlayParticipantCustomer({ bookingStatus: 'completed', customerId: 'cust-1' }), false)
assert.equal(canLinkSharedPlayParticipantCustomer({ bookingStatus: 'confirmed', customerId: null }), false)
assert.equal(canLinkSharedPlayParticipantCustomer({ bookingStatus: 'cancelled', customerId: null }), false)

const foodParticipants = [
  { id: 'p-1', checked_out_at: '2026-10-11T10:30:00.000Z' },
  { id: 'p-2', checked_out_at: null },
]
assert.deepEqual(
  getFoodAssignableParticipants('checked_in', foodParticipants).map((p) => p.id),
  ['p-2']
)
assert.deepEqual(
  getFoodAssignableParticipants('completed', foodParticipants).map((p) => p.id),
  ['p-1', 'p-2']
)

// Advance / online booking with Shared Play still estimates live play cost.
const advanceSharedEstimate = liveSessionEstimate(
  {
    billed_on_actual_time: false,
    shared_play_enabled: true,
    status: 'checked_in',
    checked_in_at: start,
    food_subtotal: 40,
    booking_device_slots: [{
      hourly_rate: 60,
      player_count: 1,
      included_players: 1,
      extra_player_charge: 0,
    }],
    shared_play_participants: [{
      id: 'a',
      shared_play_periods: [
        { id: 'a-1', participant_id: 'a', started_at: start, ended_at: '2026-10-11T10:15:00.000Z' },
      ],
    }],
  },
  new Date('2026-10-11T10:30:00.000Z')
)
assert.equal(advanceSharedEstimate?.playedMinutes, 15)
assert.equal(advanceSharedEstimate?.deviceSubtotal, 15)
assert.equal(advanceSharedEstimate?.totalAmount, 55)

// Booking owner participant resolution prefers customer_id match, then customer_name match.
assert.equal(
  resolveSharedPlayOwnerParticipantId(
    { customer_id: 'cust-owner', customer_name: 'Manoj' },
    [
      { id: 'p-1', name: 'Manoj Kumar', customer_id: 'cust-owner' },
      { id: 'p-2', name: 'Manoj', customer_id: 'cust-other' },
    ]
  ),
  'p-1'
)
assert.equal(
  resolveSharedPlayOwnerParticipantId(
    { customer_id: null, customer_name: 'Manoj' },
    [
      { id: 'p-1', name: 'Alex', customer_id: null },
      { id: 'p-2', name: ' manoj ', customer_id: null },
    ]
  ),
  'p-2'
)

// Pre-paid online credit tracking ignores money already collected at participant checkouts.
assert.equal(
  computeSharedPlayPrepaidAvailable({
    bookingAmountPaid: 650,
    settledPaymentEventsTotal: 150,
    prepaidAllocatedTotal: 200,
  }),
  300
)
assert.equal(
  computeSharedPlayPrepaidAvailable({
    bookingAmountPaid: 100,
    settledPaymentEventsTotal: 150,
    prepaidAllocatedTotal: 0,
  }),
  0
)

assert.deepEqual(
  computeSharedPlayPrepaidAllocation({
    prepaidAvailable: 500,
    participantDue: 300,
    applyToParticipant: true,
  }),
  { applied: 300, remainingParticipantDue: 0, surplusToOwnerWallet: 200 }
)
assert.deepEqual(
  computeSharedPlayPrepaidAllocation({
    prepaidAvailable: 200,
    participantDue: 350,
    applyToParticipant: true,
  }),
  { applied: 200, remainingParticipantDue: 150, surplusToOwnerWallet: 0 }
)
assert.deepEqual(
  computeSharedPlayPrepaidAllocation({
    prepaidAvailable: 500,
    participantDue: 300,
    applyToParticipant: false,
  }),
  { applied: 0, remainingParticipantDue: 300, surplusToOwnerWallet: 0 }
)

const walletSurplusNote = formatSharedPlayWalletSurplusNote({
  sessionDate: '2026-12-15',
  appliedAmount: 300,
  bookingNumber: 'BP-1234',
})
assert.equal(walletSurplusNote, 'Remaining from 15 Dec 2026 after ₹300.00 (BP-1234)')

assert.equal(supportsSplitOrLoserPayMode('standard_snooker'), true)
assert.equal(supportsSplitOrLoserPayMode('American Pool Table'), true)
assert.equal(supportsSplitOrLoserPayMode('ps5'), false)

assert.equal(resolveBookingPlayMode({ play_mode: 'loser_pays', shared_play_enabled: true }), 'loser_pays')
assert.equal(resolveBookingPlayMode({ play_mode: 'shared', shared_play_enabled: true }), 'shared')
assert.equal(resolveBookingPlayMode({ play_mode: null, shared_play_enabled: true }), 'shared')
assert.equal(resolveBookingPlayMode({ play_mode: null, shared_play_enabled: false }), 'classic')

const loserPayFrames = getSharedPlayFrames(
  [
    {
      id: 'p1-f1',
      participant_id: 'p1',
      started_at: '2026-12-15T10:00:00.000Z',
      ended_at: '2026-12-15T10:20:00.000Z',
      frame_result: 'winner',
    },
    {
      id: 'p2-f1',
      participant_id: 'p2',
      started_at: '2026-12-15T10:00:00.000Z',
      ended_at: '2026-12-15T10:20:00.000Z',
      frame_result: 'loser',
    },
    {
      id: 'p1-f2',
      participant_id: 'p1',
      started_at: '2026-12-15T10:20:00.000Z',
      ended_at: '2026-12-15T10:40:00.000Z',
      frame_result: null,
    },
    {
      id: 'p2-f2',
      participant_id: 'p2',
      started_at: '2026-12-15T10:20:00.000Z',
      ended_at: '2026-12-15T10:40:00.000Z',
      frame_result: null,
    },
    {
      id: 'p1-f3',
      participant_id: 'p1',
      started_at: '2026-12-15T10:40:00.000Z',
      ended_at: null,
      frame_result: null,
    },
    {
      id: 'p2-f3',
      participant_id: 'p2',
      started_at: '2026-12-15T10:40:00.000Z',
      ended_at: null,
      frame_result: null,
    },
  ],
  new Date('2026-12-15T10:50:00.000Z')
)

const unresolvedFrames = getUnresolvedLoserPayFrames(loserPayFrames)
assert.equal(unresolvedFrames.length, 1)
assert.deepEqual(unresolvedFrames[0]?.periodIds, ['p1-f2', 'p2-f2'])

const frameStats = getParticipantFrameStats(loserPayFrames)
assert.deepEqual(frameStats.get('p1'), { won: 1, lost: 0, played: 2 })
assert.deepEqual(frameStats.get('p2'), { won: 0, lost: 1, played: 2 })

console.log('Shared-play time split and extra-player charges passed.')
