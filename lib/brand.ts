/**
 * White-label brand configuration.
 *
 * All values can be customized per customer deployment via NEXT_PUBLIC_BRAND_*
 * environment variables (in Vercel or .env.local). Defaults preserve Break Point Arena.
 */

const rawName = process.env.NEXT_PUBLIC_BRAND_NAME?.trim()
const isCustomBrand = Boolean(rawName && !/break\s*point/i.test(rawName))

const name = rawName || 'Break Point Arena'
const shortName =
  process.env.NEXT_PUBLIC_BRAND_SHORT_NAME?.trim() ||
  (isCustomBrand ? name : 'BreakPoint')
const logoUrl = process.env.NEXT_PUBLIC_BRAND_LOGO_URL?.trim() || '/bp_logo.png'
const hasCustomLogo = Boolean(process.env.NEXT_PUBLIC_BRAND_LOGO_URL?.trim())
const faviconUrl =
  process.env.NEXT_PUBLIC_BRAND_FAVICON_URL?.trim() ||
  (hasCustomLogo ? logoUrl : null)
const tagline = process.env.NEXT_PUBLIC_BRAND_TAGLINE?.trim() || 'Gaming Café'
const description =
  process.env.NEXT_PUBLIC_BRAND_DESCRIPTION?.trim() ||
  `Book your gaming slot at ${name}`
const footerAbout =
  process.env.NEXT_PUBLIC_BRAND_FOOTER_ABOUT?.trim() ||
  `${name} is the ultimate premium gaming destination, offering state-of-the-art gaming stations, console hubs, competitive tournaments, custom memberships, and a curated menu to fuel your sessions. Book your slot now and level up your gaming experience.`
const adminEmailPlaceholder =
  process.env.NEXT_PUBLIC_BRAND_ADMIN_EMAIL_PLACEHOLDER?.trim() ||
  (isCustomBrand ? 'admin@yourclub.com' : 'admin@breakpointarena.com')

const showPoweredByEnv = process.env.NEXT_PUBLIC_SHOW_POWERED_BY?.trim()
const showPoweredBy =
  showPoweredByEnv !== undefined
    ? showPoweredByEnv === 'true'
    : !isCustomBrand

export const BRAND = {
  name,
  shortName,
  logoUrl,
  faviconUrl,
  tagline,
  description,
  footerAbout,
  adminEmailPlaceholder,
  showPoweredBy,
  isCustomBrand,
} as const
