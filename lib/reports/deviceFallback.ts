export interface DeviceLookupEntry {
  deviceType: string;
  stationNumber: string | null;
}

export interface SlotlessBookingAttribution {
  deviceType: string;
  stationNumber: string | null;
  durationHours: number;
  playerCount: number;
}

/**
 * Fallback device/station attribution for a paid device booking whose
 * `booking_device_slots` rows are missing, using walk-in metadata on the booking.
 */
export function resolveSlotlessBookingDevice(
  booking: {
    walk_in_device_type_name?: string | null;
    walk_in_preferred_device_id?: string | null;
    walk_in_player_count?: number | string | null;
    checked_in_at?: string | null;
    completed_at?: string | null;
  },
  devicesById: Map<string, DeviceLookupEntry>
): SlotlessBookingAttribution {
  const preferredDevice = booking.walk_in_preferred_device_id
    ? devicesById.get(booking.walk_in_preferred_device_id)
    : undefined;

  const deviceType =
    String(booking.walk_in_device_type_name || "").trim() ||
    preferredDevice?.deviceType ||
    "Unknown";
  const stationNumber = preferredDevice?.stationNumber ?? null;

  let durationHours = 0;
  if (booking.checked_in_at && booking.completed_at) {
    const startMs = new Date(booking.checked_in_at).getTime();
    const endMs = new Date(booking.completed_at).getTime();
    if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs) {
      durationHours = Math.round(((endMs - startMs) / 3_600_000) * 100) / 100;
    }
  }

  const parsedPlayers = Number(booking.walk_in_player_count || 0);
  const playerCount = Number.isFinite(parsedPlayers) && parsedPlayers > 0 ? parsedPlayers : 0;

  return { deviceType, stationNumber, durationHours, playerCount };
}
