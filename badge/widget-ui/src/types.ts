export interface Product {
  id: string
  /** The product's variant ids (only used to tidy old per-variant badges) */
  variantIds?: string[]
  name: string
  sku?: string
  price?: number
  labelPrice?: number
  image: string | null
  /** Every address to try for the picture, in order (image server first, then the store) */
  images?: string[]
  /** Tried when `image` fails to load (e.g. the original file when the small copy is missing) */
  imageFallback?: string
  onSale: boolean
  outOfStock: boolean
  /** Current value of the product's Badges custom field (cf__in_yrdrczu_badges), from the cache */
  badges: string[]
}

/** productId → badge labels, in display order. An empty list means "no badges" (clears the field). */
export type BadgeMap = Record<string, string[]>

/** 'store' inherits the storefront theme's own font; the others load from Google Fonts */
export type FontKey =
  | 'store' | 'inter' | 'poppins' | 'montserrat' | 'oswald' | 'nunito' | 'robotoslab' | 'playfair'
  | 'roboto' | 'opensans' | 'lato' | 'raleway'

/** CSS font-weight values offered for badge text */
export type FontWeight = 400 | 500 | 600 | 700

/** How badge text looks on the storefront */
export interface BadgeStyle {
  font: FontKey
  /** px, between FONT_SIZE_MIN and FONT_SIZE_MAX */
  size: number
  weight: FontWeight
  /** Corner of the product image the badges sit in */
  position: BadgePosition
}

export type BadgePosition = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right'

/** Background colour per custom badge, keyed by the lowercased label, e.g. { "eco": "#16a34a" } */
export type CustomColors = Record<string, string>

/** Everything the widget saves (in the badge custom module record, shared by every admin and device) */
export interface BadgeStore {
  badges: BadgeMap
  customTags: string[]
  /** Custom badges the admin made default: listed under Badges with the presets, not under Custom badges */
  defaultTags: string[]
  customColors: CustomColors
  style: BadgeStyle
  /** When this setup was published to the store (ISO time); only on setups read back from the store */
  publishedAt?: string
}

/** How a bulk edit combines the chosen badges with each product's existing ones */
export type BulkMode = 'add' | 'replace' | 'remove'
