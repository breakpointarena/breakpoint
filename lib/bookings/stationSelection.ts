/**
 * Every configured device type supports picking an individual physical
 * station/table card on the admin booking space and check-in picker.
 */
export function requiresIndividualStationSelection(
  deviceTypeName: string | null | undefined
): boolean {
  return Boolean(String(deviceTypeName || '').trim())
}

/** Full card heading on the admin booking space. */
export function stationDisplayLabel(
  deviceTypeName: string | null | undefined,
  deviceTypeDisplayName: string | null | undefined,
  stationNumber: string | null | undefined
): string {
  const rawStationNumber = String(stationNumber || '').trim()
  const numericStationNumber = rawStationNumber.match(/(?:^|\D)(\d+)\s*$/)?.[1]
  const label = numericStationNumber || rawStationNumber
  if (deviceTypeName === 'ps5') return `PS5 Station ${label}`
  if (deviceTypeName === 'medium_snooker') return `Medium Snooker Table ${label}`
  return `${deviceTypeDisplayName || 'Station'} ${label}`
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
