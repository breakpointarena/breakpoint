/**
 * Device types where admin staff pick an individual station (Table 1/2 or
 * PlayStation 1/2) rather than letting the allocator pick any free unit.
 */
export const INDIVIDUAL_STATION_TYPES = new Set(['medium_snooker', 'ps5'])

export function requiresIndividualStationSelection(
  deviceTypeName: string | null | undefined
): boolean {
  return INDIVIDUAL_STATION_TYPES.has(String(deviceTypeName || ''))
}

/** Full card heading on the admin booking space. */
export function stationDisplayLabel(
  deviceTypeName: string | null | undefined,
  deviceTypeDisplayName: string | null | undefined,
  index: number
): string {
  if (deviceTypeName === 'ps5') return `PS5 Station ${index + 1}`
  if (deviceTypeName === 'medium_snooker') return `Medium Snooker Table ${index + 1}`
  return `${deviceTypeDisplayName || 'Station'} ${index + 1}`
}

/** Compact label used inside the admin check-in station picker. */
export function stationShortLabel(
  deviceTypeName: string | null | undefined,
  index: number
): string {
  if (deviceTypeName === 'ps5') return `PS5 Station ${index + 1}`
  if (deviceTypeName === 'medium_snooker') return `Medium ${index + 1}`
  return `Station ${index + 1}`
}
