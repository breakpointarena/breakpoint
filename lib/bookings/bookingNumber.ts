/**
 * Returns true when Postgres rejected an insert because `booking_number`
 * collided with an existing row (`bookings_booking_number_key`).
 */
export function isBookingNumberConflict(
  error: { code?: string | null; message?: string | null; details?: string | null } | null | undefined
): boolean {
  if (!error || error.code !== '23505') return false
  const text = `${error.message || ''} ${error.details || ''}`
  return text.includes('bookings_booking_number_key') || text.includes('booking_number')
}

/**
 * Allocates a booking number and retries if a concurrent or manual row took
 * that number before the insert committed.
 */
export async function allocateUniqueBookingNumber<T>(
  nextBookingNumber: () => Promise<string>,
  insertWithNumber: (bookingNumber: string) => PromiseLike<{ data: T | null; error: any }>
): Promise<T> {
  const maxAttempts = 5

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const bookingNumber = await nextBookingNumber()
    const { data, error } = await insertWithNumber(bookingNumber)
    if (!error && data) return data
    if (isBookingNumberConflict(error) && attempt < maxAttempts - 1) {
      continue
    }
    throw error
  }

  throw new Error('Could not allocate a unique booking number.')
}
