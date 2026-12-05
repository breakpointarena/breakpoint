import { supabaseAdmin } from '@/lib/supabase/server'
import { allocateUniqueBookingNumber } from './bookingNumber'

/**
 * Allocates a booking number via `generate_booking_number` and retries on
 * `bookings_booking_number_key` conflicts.
 */
export async function insertBookingWithUniqueNumber<T>(
  insertWithNumber: (bookingNumber: string) => PromiseLike<{ data: T | null; error: any }>
): Promise<T> {
  return allocateUniqueBookingNumber(async () => {
    const { data: bookingNumber, error: numberError } = await supabaseAdmin.rpc(
      'generate_booking_number'
    )
    if (numberError) throw numberError
    if (typeof bookingNumber !== 'string' || !bookingNumber) {
      throw new Error('Could not generate a booking number.')
    }
    return bookingNumber
  }, insertWithNumber)
}
