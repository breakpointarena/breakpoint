/**
 * Client- and server-safe check for whether customer-facing online payments
 * (Razorpay) are enabled on this deployment.
 *
 * Online payments are disabled automatically whenever:
 * - NEXT_PUBLIC_ONLINE_PAYMENTS_ENABLED === "false", OR
 * - NEXT_PUBLIC_RAZORPAY_KEY_ID is missing or still a placeholder.
 */

const explicitToggle = process.env.NEXT_PUBLIC_ONLINE_PAYMENTS_ENABLED?.trim().toLowerCase()
const publicKeyId = process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID?.trim()

export const ONLINE_PAYMENTS_ENABLED =
  explicitToggle !== 'false' &&
  Boolean(publicKeyId && /^rzp_(test|live)_/.test(publicKeyId))

export const ONLINE_PAYMENTS_DISABLED_MESSAGE =
  'Online payments are temporarily disabled. Please book or pay directly at the arena desk.'
