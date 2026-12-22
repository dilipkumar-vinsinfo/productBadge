import type { BadgeMap, BadgePosition, BadgeStyle, BulkMode, CustomColors, FontKey, FontWeight } from './types'

export interface FontOption {
  key: FontKey
  label: string
  /** CSS font-family value used for the badge text */
  family: string
  /** Google Fonts css2 family parameter, or null when nothing needs loading */
  google: string | null
}

export const FONT_OPTIONS: FontOption[] = [
  { key: 'store', label: 'Store font (matches your theme)', family: 'inherit', google: null },
  { key: 'inter', label: 'Inter (clean, modern)', family: "'Inter', system-ui, sans-serif", google: 'Inter:wght@400;500;600;700' },
  { key: 'poppins', label: 'Poppins (rounded, friendly)', family: "'Poppins', system-ui, sans-serif", google: 'Poppins:wght@400;500;600;700' },
  { key: 'montserrat', label: 'Montserrat (geometric, label style)', family: "'Montserrat', system-ui, sans-serif", google: 'Montserrat:wght@400;500;600;700' },
  // Clearly different from the usual sans-serif theme fonts, so the change shows on any store
  { key: 'oswald', label: 'Oswald (tall, condensed)', family: "'Oswald', 'Arial Narrow', sans-serif", google: 'Oswald:wght@400;500;600;700' },
  { key: 'nunito', label: 'Nunito (soft, rounded)', family: "'Nunito', system-ui, sans-serif", google: 'Nunito:wght@400;500;600;700' },
  { key: 'robotoslab', label: 'Roboto Slab (bold slab serif)', family: "'Roboto Slab', Georgia, serif", google: 'Roboto+Slab:wght@400;500;600;700' },
  { key: 'playfair', label: 'Playfair Display (elegant serif)', family: "'Playfair Display', Georgia, serif", google: 'Playfair+Display:wght@400;500;600;700' },
  { key: 'roboto', label: 'Roboto (neutral, very readable)', family: "'Roboto', system-ui, sans-serif", google: 'Roboto:wght@400;500;600;700' },
  { key: 'opensans', label: 'Open Sans (friendly, readable)', family: "'Open Sans', system-ui, sans-serif", google: 'Open+Sans:wght@400;500;600;700' },
  { key: 'lato', label: 'Lato (warm, rounded)', family: "'Lato', system-ui, sans-serif", google: 'Lato:wght@400;700' },
  { key: 'raleway', label: 'Raleway (elegant sans-serif)', family: "'Raleway', system-ui, sans-serif", google: 'Raleway:wght@400;500;600;700' }
]

export const FONT_WEIGHTS: { value: FontWeight; label: string }[] = [
  { value: 400, label: 'Regular' },
  { value: 500, label: 'Medium' },
  { value: 600, label: 'Semibold' },
  { value: 700, label: 'Bold' }
]

export const FONT_SIZE_MIN = 10
export const FONT_SIZE_MAX = 18
/** Sizes that sit comfortably in a product card corner */
export const FONT_SIZE_RECOMMENDED = { min: 11, max: 13 }
// Bold matches how badges looked before weight became configurable
export const DEFAULT_STYLE: BadgeStyle = { font: 'store', size: 11, weight: 700, position: 'top-right' }

export const BADGE_POSITIONS: { value: BadgePosition; label: string }[] = [
  { value: 'top-left', label: 'Top left' },
  { value: 'top-right', label: 'Top right' },
  { value: 'bottom-left', label: 'Bottom left' },
  { value: 'bottom-right', label: 'Bottom right' }
]

export function fontOption(key: FontKey): FontOption {
  return FONT_OPTIONS.find((f) => f.key === key) ?? FONT_OPTIONS[0]
}

/** Cleans a saved style: unknown fonts/weights fall back to the defaults, sizes are clamped to the range */
export function normalizeStyle(raw: unknown): BadgeStyle {
  const s = (raw ?? {}) as Partial<BadgeStyle>
  const font = FONT_OPTIONS.some((f) => f.key === s.font) ? (s.font as FontKey) : DEFAULT_STYLE.font
  const size = Number.isFinite(Number(s.size))
    ? Math.min(FONT_SIZE_MAX, Math.max(FONT_SIZE_MIN, Math.round(Number(s.size))))
    : DEFAULT_STYLE.size
  const weight = FONT_WEIGHTS.some((w) => w.value === Number(s.weight)) ? (Number(s.weight) as FontWeight) : DEFAULT_STYLE.weight
  // Styles saved before positions existed keep the old top-right placement
  const position = BADGE_POSITIONS.some((p) => p.value === s.position) ? (s.position as BadgePosition) : DEFAULT_STYLE.position
  return { font, size, weight, position }
}

/** Slightly wider letter spacing helps heavy text; regular text reads best at normal spacing */
export function letterSpacingFor(weight: FontWeight): string {
  return weight >= 600 ? '.02em' : 'normal'
}

export const PREDEFINED_BADGES = ['New', 'Bestsellers', 'Trending', 'Clearance'] as const

/** Badge colours, shared by the style preview and the storefront code; custom badges are slate */
export const BADGE_COLORS: Record<string, string> = {
  new: '#10b981',
  bestsellers: '#f59e0b',
  trending: '#8b5cf6',
  clearance: '#f43f5e'
}
export const CUSTOM_BADGE_COLOR = '#334155'

/** Background of a badge: its chosen custom colour, else the preset colour, else slate */
export function badgeColor(label: string, customColors?: CustomColors): string {
  const key = label.toLowerCase()
  return customColors?.[key] ?? BADGE_COLORS[key] ?? CUSTOM_BADGE_COLOR
}

/** "#abc", "abc" or "#AABBCC" → "#aabbcc"; anything else → null */
export function normalizeHex(input: string): string | null {
  const raw = input.trim().replace(/^#/, '')
  if (/^[0-9a-f]{3}$/i.test(raw)) return '#' + raw.split('').map((c) => c + c).join('').toLowerCase()
  if (/^[0-9a-f]{6}$/i.test(raw)) return '#' + raw.toLowerCase()
  return null
}

/** White or near-black text, whichever reads better on the background (WCAG relative luminance) */
export function textColorFor(hex: string): string {
  const n = normalizeHex(hex)
  if (!n) return '#ffffff'
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(n.slice(i, i + 2), 16) / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b
  // Contrast with white is (1.05)/(L+0.05), with #111827 about (L+0.05)/(0.0156+0.05); pick the higher
  return 1.05 / (luminance + 0.05) >= (luminance + 0.05) / 0.0656 ? '#ffffff' : '#111827'
}

/** Keeps only valid hex colours, keyed by lowercased label */
export function normalizeColors(raw: unknown): CustomColors {
  const out: CustomColors = {}
  if (raw && typeof raw === 'object') {
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      const hex = typeof v === 'string' ? normalizeHex(v) : null
      if (hex) out[k.toLowerCase()] = hex
    }
  }
  return out
}

export function isPredefined(label: string): boolean {
  return (PREDEFINED_BADGES as readonly string[]).some((b) => b.toLowerCase() === label.toLowerCase())
}

/** Longest custom badge allowed (characters, after trimming) */
export const CUSTOM_BADGE_MAX = 15

/** Most badges one product can show (widget and storefront) */
export const MAX_BADGES_PER_PRODUCT = 3

/** Most products that can carry badges at once (the extension's limit, whatever the store's size) */
export const MAX_BADGED_PRODUCTS = 100

/**
 * Short fingerprint of what the storefront code shows (every product's badges and the style). Saved when the code
 * is generated; a different fingerprint later means the pasted code is out of date.
 */
export function setupHash(badges: BadgeMap, style: BadgeStyle, colors: CustomColors = {}): string {
  const used = new Set<string>()
  const entries = Object.keys(badges)
    .filter((id) => (badges[id] || []).length)
    .sort()
    .map((id) => {
      for (const b of badges[id]) used.add(b.toLowerCase())
      return `${id}:${badges[id].map((b) => b.toLowerCase()).join(",")}`
    })
  // Colours of the custom badges in use (a colour change needs a new publish)
  const colorText = [...used]
    .filter((k) => colors[k] && !(k in BADGE_COLORS))
    .sort()
    .map((k) => `${k}=${colors[k]}`)
    .join(',')
  const text = `${entries.join(';')}|${style.font},${style.size},${style.weight},${style.position}${colorText ? `|${colorText}` : ''}`
  let h = 5381
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0
  return (h >>> 0).toString(36) + text.length.toString(36)
}

/** Characters a badge can't have: markup, quotes, backslash, control and invisible (zero-width, direction) characters */
const UNSUPPORTED = /[<>"\\\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2064\ufeff]/

/**
 * The one check for badge names, used by the editor and again before saving.
 * Answers the cleaned name, or why it can't be used. A preset typed in any case becomes the preset.
 */
export function checkLabel(raw: unknown): { label: string; error?: string } {
  const label = cleanLabel(String(raw ?? ''))
  if (!label) return { label: '', error: 'Type a name for the badge.' }
  const preset = PREDEFINED_BADGES.find((b) => b.toLowerCase() === label.toLowerCase())
  if (preset) return { label: preset }
  if (UNSUPPORTED.test(label)) return { label, error: 'Badge names can\'t contain <, >, ", \\ or invisible characters.' }
  if (label.length > CUSTOM_BADGE_MAX) {
    return { label, error: `Custom badges can have at most ${CUSTOM_BADGE_MAX} characters ("${label}" has ${label.length}).` }
  }
  return { label }
}

/** The check for a product's whole list: every name valid, no repeats, at most MAX_BADGES_PER_PRODUCT. '' when fine */
export function checkBadgeList(list: string[]): string {
  const seen = new Set<string>()
  for (const b of list) {
    const { error } = checkLabel(b)
    if (error) return error
    const key = cleanLabel(b).toLowerCase()
    if (seen.has(key)) return `"${b}" is chosen twice.`
    seen.add(key)
  }
  if (list.length > MAX_BADGES_PER_PRODUCT) return `A product can have at most ${MAX_BADGES_PER_PRODUCT} badges (${list.length} chosen).`
  return ''
}

/** Trims and collapses whitespace; returns '' for blank input. Length is checked separately. */
export function cleanLabel(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ')
}

function uniq(list: string[]): string[] {
  const seen = new Set<string>()
  return list.filter((b) => {
    const key = b.toLowerCase()
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/**
 * Applies a badge edit to the given products and returns a new map. Products left with no badges
 * keep an empty list so the sync knows to clear their Badges field (a missing key means "untouched").
 */
export function applyBadges(current: BadgeMap, productIds: string[], chosen: string[], mode: BulkMode): BadgeMap {
  const next: BadgeMap = { ...current }
  const chosenKeys = new Set(chosen.map((b) => b.toLowerCase()))
  for (const id of productIds) {
    const existing = current[id] ?? []
    if (mode === 'replace') next[id] = uniq(chosen).slice(0, MAX_BADGES_PER_PRODUCT)
    // Over the limit, the newly added badges win: keep the last ones
    else if (mode === 'add') next[id] = uniq([...existing, ...chosen]).slice(-MAX_BADGES_PER_PRODUCT)
    else next[id] = existing.filter((b) => !chosenKeys.has(b.toLowerCase()))
  }
  return next
}

/** What a bulk edit will do, for the preview shown before it is applied */
export interface BulkPreview {
  products: number
  changed: number
  /** Products that lose at least one badge they have now (removed, replaced, or pushed out by the limit) */
  losing: number
  /** Products left without any badge */
  emptied: number
}

export function previewBadges(before: BadgeMap, after: BadgeMap, productIds: string[]): BulkPreview {
  const out: BulkPreview = { products: productIds.length, changed: 0, losing: 0, emptied: 0 }
  for (const id of productIds) {
    const a = (before[id] ?? []).map((x) => x.toLowerCase())
    const b = (after[id] ?? []).map((x) => x.toLowerCase())
    if (a.join('|') === b.join('|')) continue
    out.changed++
    if (a.some((x) => !b.includes(x))) out.losing++
    if (a.length && !b.length) out.emptied++
  }
  return out
}
