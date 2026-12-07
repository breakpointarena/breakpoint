import { MINUTES_PER_DAY } from '@/lib/bookings/slotAvailability'

export interface BusyMinuteRange {
  start: number
  end: number
}

export interface FreeWindow {
  startMinutes: number
  endMinutes: number
  durationMinutes: number
  /** True when the window begins right at the live current clock minute on today's date. */
  isNow: boolean
  /** Minimum number of stations of this type free throughout this window (set on type-level summaries). */
  freeStationCount?: number
}

export interface StationFreeSummary {
  deviceId: string
  stationNumber: string
  isOccupiedNow: boolean
  occupiedBy: string | null
  occupiedSince: string | null
  freeWindows: FreeWindow[]
  nextFreeAtMinutes: number | null
}

export interface DeviceTypeFreeSummary {
  deviceTypeId: string
  name: string
  hourlyRate: number
  totalStations: number
  freeNowCount: number
  stations: StationFreeSummary[]
  anyStationFreeWindows: FreeWindow[]
  nextFreeAtMinutes: number | null
}

export function mergeBusyRanges(
  ranges: BusyMinuteRange[],
  windowStart: number,
  windowEnd: number = MINUTES_PER_DAY
): BusyMinuteRange[] {
  const clamped = ranges
    .map((r) => ({
      start: Math.max(windowStart, r.start),
      end: Math.min(windowEnd, r.end),
    }))
    .filter((r) => r.end > r.start)
    .sort((a, b) => a.start - b.start || a.end - b.end)

  const merged: BusyMinuteRange[] = []
  for (const r of clamped) {
    const last = merged[merged.length - 1]
    if (last && r.start <= last.end) {
      last.end = Math.max(last.end, r.end)
    } else {
      merged.push({ ...r })
    }
  }
  return merged
}

export function computeStationFreeWindows(
  busyRanges: BusyMinuteRange[],
  windowStart: number,
  windowEnd: number = MINUTES_PER_DAY,
  minDurationMinutes = 1,
  isToday = false
): FreeWindow[] {
  if (windowEnd <= windowStart) return []
  const merged = mergeBusyRanges(busyRanges, windowStart, windowEnd)
  const windows: FreeWindow[] = []
  let cursor = windowStart

  for (const busy of merged) {
    const gap = busy.start - cursor
    if (gap >= minDurationMinutes) {
      windows.push({
        startMinutes: cursor,
        endMinutes: busy.start,
        durationMinutes: gap,
        isNow: isToday && cursor === windowStart,
      })
    }
    cursor = Math.max(cursor, busy.end)
  }

  const trailing = windowEnd - cursor
  if (trailing >= minDurationMinutes) {
    windows.push({
      startMinutes: cursor,
      endMinutes: windowEnd,
      durationMinutes: trailing,
      isNow: isToday && cursor === windowStart,
    })
  }

  return windows
}

/**
 * Computes continuous windows within `[windowStart, windowEnd]` during which
 * at least one station in `stationBusyLists` is free.
 */
export function computeTypeAnyStationFreeWindows(
  stationBusyLists: BusyMinuteRange[][],
  windowStart: number,
  windowEnd: number = MINUTES_PER_DAY,
  minDurationMinutes = 1,
  isToday = false
): FreeWindow[] {
  const totalStations = stationBusyLists.length
  if (totalStations === 0 || windowEnd <= windowStart) return []

  const events: Array<{ time: number; delta: number }> = []
  const pointSet = new Set<number>([windowStart, windowEnd])

  for (const stationRanges of stationBusyLists) {
    for (const range of mergeBusyRanges(stationRanges, windowStart, windowEnd)) {
      events.push({ time: range.start, delta: 1 })
      events.push({ time: range.end, delta: -1 })
      pointSet.add(range.start)
      pointSet.add(range.end)
    }
  }

  events.sort((a, b) => a.time - b.time)
  const points = [...pointSet].sort((a, b) => a - b)

  const segments: Array<{ start: number; end: number; freeCount: number }> = []
  let eventIdx = 0
  let busyCount = 0

  for (let i = 0; i < points.length - 1; i++) {
    const segStart = points[i]
    const segEnd = points[i + 1]
    while (eventIdx < events.length && events[eventIdx].time <= segStart) {
      busyCount += events[eventIdx].delta
      eventIdx++
    }
    const freeCount = totalStations - busyCount
    if (segEnd > segStart && freeCount > 0) {
      const prev = segments[segments.length - 1]
      if (prev && prev.end === segStart) {
        prev.end = segEnd
        prev.freeCount = Math.min(prev.freeCount, freeCount)
      } else {
        segments.push({ start: segStart, end: segEnd, freeCount })
      }
    }
  }

  return segments
    .filter((seg) => seg.end - seg.start >= minDurationMinutes)
    .map((seg) => ({
      startMinutes: seg.start,
      endMinutes: seg.end,
      durationMinutes: seg.end - seg.start,
      isNow: isToday && seg.start === windowStart,
      freeStationCount: seg.freeCount,
    }))
}

export function formatMinutesAsClock12h(minutes: number): string {
  const clamped = Math.max(0, Math.min(MINUTES_PER_DAY, Math.round(minutes)))
  if (clamped === MINUTES_PER_DAY) return '12:00 AM'
  const hours24 = Math.floor(clamped / 60)
  const mins = clamped % 60
  const period = hours24 >= 12 ? 'PM' : 'AM'
  const hour12 = hours24 === 0 ? 12 : hours24 > 12 ? hours24 - 12 : hours24
  return `${hour12}:${String(mins).padStart(2, '0')} ${period}`
}

export function formatFreeDuration(minutes: number): string {
  const rounded = Math.max(0, Math.round(minutes))
  const hours = Math.floor(rounded / 60)
  const mins = rounded % 60
  if (hours === 0) return `${mins}m`
  if (mins === 0) return `${hours}h`
  return `${hours}h ${mins}m`
}

export function formatFreeWindowRange(window: FreeWindow): string {
  const startLabel = window.isNow ? 'Now' : formatMinutesAsClock12h(window.startMinutes)
  const endLabel =
    window.endMinutes >= MINUTES_PER_DAY
      ? 'Midnight'
      : formatMinutesAsClock12h(window.endMinutes)
  return `${startLabel} – ${endLabel}`
}
