// Everything the widget saves lives in the item-level multi-line custom field (Developer Portal → Build →
// Preferences → Items, "Show in Online Store" off), so every admin, browser and device sees the same badges.
// No custom module is used.
//
// - Each product's field holds its badges as JSON text: ["Sale","New"] (empty = no badges; a comma-separated
//   list typed by hand also works).
// - The store-wide settings (custom badges, default badges, colours, style, change/publish times) are kept on
//   one product, the "settings product" (the one with the lowest product id), whose field holds
//     {"b":["Sale"],"s":{ct,dt,cc,s,chg,pub}}
//   On load the newest settings found on any product win, so they survive the settings product being deleted.
//
// Zoho keeps item fields per variant, so every variant of a product gets the same value:
//   GET {api_root_endpoint}/products?…                 (the list; custom fields read from it when it has them)
//   GET {api_root_endpoint}/products/{product_id}      (one product, when the list leaves custom fields out)
//   PUT {api_root_endpoint}/products/{product_id}      { variants: [ { variant_id, custom_fields: […] }, … ] }  (one call)
//   PUT {api_root_endpoint}/variants/{variant_id}      { custom_fields: [ { customfield_id | api_name, value } ] } (fallback)
// Called through ZFAPPS.request with the store's own access token (no connection), like the Products API.
// The token needs ZohoCommerce.items.READ and ZohoCommerce.items.UPDATE (see SCOPE in auth.js).
import { zohoRequest, ZohoError } from './zoho.js'
import { getAccessToken, NotConnectedError } from './auth.js'
import { DEFAULT_STYLE, MAX_BADGES_PER_PRODUCT, normalizeColors, normalizeStyle } from './badges'
import type { BadgeMap, BadgeStore } from './types'

/** API name of the item-level multi-line field (read as import.meta.env.VITE_… on its own: see README) */
export const ITEM_BADGE_FIELD: string = import.meta.env.VITE_ZOHO_ITEM_BADGE_FIELD || 'cf__in_1yjf6fp_badge'

export const EMPTY_STORE: BadgeStore = { badges: {}, customTags: [], defaultTags: [], customColors: {}, style: DEFAULT_STYLE }

/** When the badges last changed and when the storefront code was last generated (ISO times) */
export interface SyncTimes {
  changedAt?: string
  publishedAt?: string
}

type Org = { organization_id: string; api_root_endpoint: string }

const WRITE_CONCURRENCY = 4
const READ_CONCURRENCY = 5

/** Per organization: the text each product's field holds at Zoho (as last read or written) */
const savedValues = new Map<string, Map<string, string>>()
/** Per organization: the field's id (Zoho's update API asks for it) */
const fieldIds = new Map<string, string>()
/** Per organization: product id → its variant ids */
const variantsOf = new Map<string, Map<string, string[]>>()
/** Per organization: the product that carries the settings */
const settingsProduct = new Map<string, string>()

function orgKey(org: Org) {
  return String(org.organization_id)
}

function authHeader(token: string) {
  return [{ key: 'Authorization', value: `Zoho-oauthtoken ${token}` }]
}

function orgQuery(org: Org) {
  return [{ key: 'organization_id', value: String(org.organization_id) }]
}

// ---------- Settings (kept on the settings product) ----------

function encodeSettings(store: BadgeStore, times: SyncTimes) {
  return {
    ct: store.customTags,
    dt: store.defaultTags,
    cc: store.customColors,
    s: store.style,
    chg: times.changedAt,
    pub: times.publishedAt,
  }
}

function decodeSettings(data: any): { store: BadgeStore; times: SyncTimes } {
  return {
    store: {
      badges: {},
      customTags: Array.isArray(data.ct) ? data.ct.map(String) : [],
      defaultTags: Array.isArray(data.dt) ? data.dt.map(String) : [],
      customColors: normalizeColors(data.cc),
      style: normalizeStyle(data.s),
    },
    times: {
      changedAt: typeof data.chg === 'string' ? data.chg : undefined,
      publishedAt: typeof data.pub === 'string' ? data.pub : undefined,
    },
  }
}

/** Newest of the two times, for picking the latest settings */
function stamp(data: any): string {
  return [data && data.chg, data && data.pub].filter((t) => typeof t === 'string').sort().pop() || ''
}

// Lowest product id (ids are long numbers of the same length; shorter = older)
function lowestId(ids: string[]): string | undefined {
  return [...ids].sort((a, b) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0))[0]
}

// ---------- Reading the field ----------

/** The field's text: a badge list, or { b: badges, s: settings } on the settings product */
function parseValue(value: unknown): { badges: string[]; settings?: any } {
  const clean = (list: unknown[]) => list.map(String).map((s) => s.trim()).filter(Boolean).slice(0, MAX_BADGES_PER_PRODUCT)
  if (Array.isArray(value)) return { badges: clean(value) }
  const text = value == null ? '' : String(value).trim()
  if (!text) return { badges: [] }
  try {
    const data = JSON.parse(text)
    if (Array.isArray(data)) return { badges: clean(data) }
    if (data && typeof data === 'object') {
      return { badges: Array.isArray(data.b) ? clean(data.b) : [], settings: data.s && typeof data.s === 'object' ? data.s : undefined }
    }
  } catch {
    /* not JSON: typed by hand */
  }
  return { badges: clean(text.split(',')) }
}

/** The field in one product or variant object, in whichever shape Zoho answers */
function readField(source: any): { found: boolean; value?: unknown; id?: string } {
  if (!source || typeof source !== 'object') return { found: false }
  if (Array.isArray(source.custom_fields)) {
    const hit = source.custom_fields.find((f: any) => f && (f.api_name === ITEM_BADGE_FIELD || f.placeholder === ITEM_BADGE_FIELD))
    if (hit) {
      const id = hit.customfield_id ?? hit.field_id ?? hit.id
      return { found: true, value: hit.value, id: id != null ? String(id) : undefined }
    }
  }
  if (source.custom_field_hash && typeof source.custom_field_hash === 'object' && ITEM_BADGE_FIELD in source.custom_field_hash) {
    return { found: true, value: source.custom_field_hash[ITEM_BADGE_FIELD] }
  }
  if (ITEM_BADGE_FIELD in source) return { found: true, value: source[ITEM_BADGE_FIELD] }
  return { found: false }
}

/** True when this answer carries custom-field data at all (otherwise each product must be read on its own) */
function carriesCustomFields(p: any): boolean {
  return [p, ...(Array.isArray(p && p.variants) ? p.variants : [])].some(
    (s: any) => s && (Array.isArray(s.custom_fields) || (s.custom_field_hash && typeof s.custom_field_hash === 'object')),
  )
}

function variantIds(p: any): string[] {
  return (Array.isArray(p && p.variants) ? p.variants : [])
    .map((v: any) => String(v.variant_id))
    .filter((v: string) => v && v !== 'undefined')
}

/** A product's field text: its own, or the first variant's that has one */
function rawValueOf(org: Org, p: any): string {
  let empty: string | null = null
  for (const s of [p, ...(Array.isArray(p.variants) ? p.variants : [])]) {
    const r = readField(s)
    if (r.id) fieldIds.set(orgKey(org), r.id)
    if (!r.found) continue
    const text = r.value == null ? '' : typeof r.value === 'string' ? r.value.trim() : JSON.stringify(r.value)
    if (text) return text
    if (empty == null) empty = ''
  }
  return empty || ''
}

async function mapLimit<T>(items: T[], limit: number, fn: (item: T) => Promise<void>) {
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) await fn(items[next++])
    }),
  )
}

function explain(step: string, status: number, body: any, raw: unknown): never {
  const code = body && (body.code != null ? body.code : body.CODE)
  const message = (body && (body.message || body.errorMessage)) || ''
  if (code === 57 || code === 14 || status === 401 || /scope|not authorized|permission/i.test(message)) {
    throw new NotConnectedError(
      "This store's approval doesn't allow saving badges on products yet (it needs the Items update permission). Connect again and click Accept.",
    )
  }
  throw new ZohoError(step, message ? `${message}${code != null ? ` (code ${code})` : ''}` : 'Zoho returned an unexpected answer.', raw)
}

/** GET {api_root_endpoint}/products/{id}: one product with its variants' custom fields */
async function getProduct(org: Org, token: string, productId: string): Promise<any> {
  const step = 'Reading a product (badge field)'
  const { status, body, raw } = await zohoRequest(
    { url: `${org.api_root_endpoint}/products/${productId}`, method: 'GET', url_query: orgQuery(org), header: authHeader(token) },
    step,
  )
  if (!body || body.code !== 0) explain(step, status, body, raw)
  return body.product || body.item || body.data || {}
}

/**
 * Badges and settings from every product's field. Uses the product list when it carries custom fields;
 * otherwise reads each product (slower, once per load).
 */
export async function loadStore(
  org: Org,
  rawProducts: any[],
  onProgress?: (done: number, total: number) => void,
): Promise<{ store: BadgeStore; times: SyncTimes }> {
  const key = orgKey(org)
  const variants = new Map<string, string[]>()
  const saved = new Map<string, string>()
  const badges: BadgeMap = {}
  let settings: any = null

  const record = (p: any) => {
    const id = String(p.product_id)
    variants.set(id, variantIds(p))
    const text = rawValueOf(org, p)
    saved.set(id, text)
    const parsed = parseValue(text)
    if (parsed.badges.length) badges[id] = parsed.badges
    if (parsed.settings && (!settings || stamp(parsed.settings) > stamp(settings))) settings = parsed.settings
  }

  if (rawProducts.some(carriesCustomFields)) {
    rawProducts.forEach(record)
  } else if (rawProducts.length) {
    const token = await getAccessToken(org)
    let done = 0
    await mapLimit(rawProducts, READ_CONCURRENCY, async (p) => {
      const full = await getProduct(org, token, String(p.product_id))
      record({ ...p, ...full, product_id: p.product_id, variants: full.variants || p.variants })
      done++
      if (onProgress) onProgress(done, rawProducts.length)
    })
  }

  variantsOf.set(key, variants)
  savedValues.set(key, saved)
  const anchor = lowestId([...variants.keys()])
  if (anchor) settingsProduct.set(key, anchor)
  else settingsProduct.delete(key)

  const base = settings ? decodeSettings(settings) : { store: EMPTY_STORE, times: {} }
  return { store: { ...base.store, badges }, times: base.times }
}

// ---------- Writing the field ----------

// Fallback, one call per variant: PUT /variants/{id}. The ways the field can be sent; the first that Zoho accepts is remembered
type FieldBody = (value: string, fieldId?: string) => object | null
const FIELD_BODIES: FieldBody[] = [
  (value, fieldId) => (fieldId ? { custom_fields: [{ customfield_id: fieldId, value }] } : null),
  (value) => ({ custom_fields: [{ api_name: ITEM_BADGE_FIELD, value }] }),
  (value) => ({ custom_field_hash: { [ITEM_BADGE_FIELD]: value } }),
]
let workingBody = -1

/** False when Zoho's answer shows the field with a different value (it ignored what was sent) */
function applied(body: any, value: string): boolean {
  const r = readField(body && (body.variant || body.item || body.data))
  if (!r.found) return true // the answer doesn't show it: trust code 0
  const got = r.value == null ? '' : typeof r.value === 'string' ? r.value.trim() : JSON.stringify(r.value)
  return got === value || JSON.stringify(parseValue(got)) === JSON.stringify(parseValue(value))
}

async function putVariant(org: Org, token: string, variantId: string, value: string, step: string): Promise<void> {
  const key = orgKey(org)
  const all = FIELD_BODIES.map((_, i) => i)
  const order = workingBody >= 0 ? [workingBody, ...all.filter((i) => i !== workingBody)] : all
  let last: { status: number; body: any; raw: unknown } | null = null
  for (const index of order) {
    const payload = FIELD_BODIES[index](value, fieldIds.get(key))
    if (!payload) continue
    const result = await zohoRequest(
      {
        url: `${org.api_root_endpoint}/variants/${variantId}`,
        method: 'PUT',
        url_query: orgQuery(org),
        header: [
          ...authHeader(token),
          { key: 'X-com-zoho-store-organizationid', value: key },
          { key: 'Content-Type', value: 'application/json' },
        ],
        body: { mode: 'raw', raw: JSON.stringify(payload) },
      },
      step,
    )
    if (result.body && result.body.code === 0 && applied(result.body, value)) {
      workingBody = index
      const r = readField(result.body.variant || result.body.item)
      if (r.id) fieldIds.set(key, r.id)
      return
    }
    last = result
    const code = result.body && result.body.code
    if (code === 57 || code === 14 || result.status === 401) break // permission: another shape won't help
  }
  explain(step, last ? last.status : 0, last ? last.body : null, last ? last.raw : null)
}

// ---------- One call per product: PUT /products/{id} with every variant ----------
//
//   PUT {api_root_endpoint}/products/{product_id}
//   { variants: [ { variant_id, custom_fields: [ { customfield_id | api_name, value } ] }, … every variant … ] }
// Every variant id of the product is always sent (Zoho's docs don't say what happens to variants left out).
// If Zoho refuses this or ignores the field, the widget falls back to one call per variant, sent together.

type FieldEntry = (value: string, fieldId?: string) => object | null
const FIELD_ENTRIES: FieldEntry[] = [
  (value, fieldId) => (fieldId ? { customfield_id: fieldId, value } : null),
  (value) => ({ api_name: ITEM_BADGE_FIELD, value }),
]
let workingEntry = -1
/** 'no' once Zoho has refused the one-call way, so later saves go straight to the per-variant way */
let productRoute: 'unknown' | 'ok' | 'no' = 'unknown'

/** False when Zoho's answer shows a variant whose field has a different value (it ignored what was sent) */
function appliedToProduct(body: any, value: string): boolean {
  const product = body && (body.product || body.item || body.data)
  const variants = product && Array.isArray(product.variants) ? product.variants : []
  return variants.every((v: any) => applied({ variant: v }, value))
}

/** One call for the whole product; true when Zoho saved it */
async function putProduct(org: Org, token: string, productId: string, variants: string[], value: string, step: string): Promise<boolean> {
  const key = orgKey(org)
  const all = FIELD_ENTRIES.map((_, i) => i)
  const order = workingEntry >= 0 ? [workingEntry, ...all.filter((i) => i !== workingEntry)] : all
  for (const index of order) {
    const entry = FIELD_ENTRIES[index](value, fieldIds.get(key))
    if (!entry) continue
    const payload = { variants: variants.map((variant_id) => ({ variant_id, custom_fields: [entry] })) }
    const result = await zohoRequest(
      {
        url: `${org.api_root_endpoint}/products/${productId}`,
        method: 'PUT',
        url_query: orgQuery(org),
        header: [
          ...authHeader(token),
          { key: 'X-com-zoho-store-organizationid', value: key },
          { key: 'Content-Type', value: 'application/json' },
        ],
        body: { mode: 'raw', raw: JSON.stringify(payload) },
      },
      step,
    )
    if (result.body && result.body.code === 0 && appliedToProduct(result.body, value)) {
      workingEntry = index
      const product = result.body.product || result.body.item
      if (product) rawValueOf(org, product) // remembers the field's id when the answer shows it
      return true
    }
    const code = result.body && result.body.code
    if (code === 57 || code === 14 || result.status === 401) explain(step, result.status, result.body, result.raw) // permission
  }
  return false
}

/** Writes one product's field on all its variants: one call when Zoho allows it, else one call per variant (together) */
async function writeProduct(org: Org, token: string, productId: string, value: string): Promise<void> {
  const step = 'Saving badges on a product'
  const key = orgKey(org)
  let variants = variantsOf.get(key)?.get(productId) || []
  if (!variants.length) {
    // The variants (and the field's id) show up in the product's own answer
    const full = await getProduct(org, token, productId)
    rawValueOf(org, full)
    variants = variantIds(full)
    variantsOf.get(key)?.set(productId, variants)
  }
  if (!variants.length) throw new ZohoError(step, `Zoho returned no variants for product ${productId}.`, null)

  if (productRoute !== 'no') {
    let saved = await putProduct(org, token, productId, variants, value, step)
    if (!saved && !fieldIds.has(key)) {
      // Zoho may want the field's id rather than its API name: read it from the product and try once more
      rawValueOf(org, await getProduct(org, token, productId))
      if (fieldIds.has(key)) saved = await putProduct(org, token, productId, variants, value, step)
    }
    if (saved) {
      productRoute = 'ok'
      return
    }
    if (productRoute === 'unknown') productRoute = 'no'
  }
  await Promise.all(variants.map((v) => putVariant(org, token, v, value, step)))
}

/** What a product's field should hold now */
function valueFor(id: string, store: BadgeStore, times: SyncTimes, anchor?: string): string {
  const list = store.badges[id] || []
  if (id === anchor) return JSON.stringify({ b: list, s: encodeSettings(store, times) })
  return list.length ? JSON.stringify(list) : ''
}

/** Saves every product whose field differs from what it should hold (settings go on the settings product) */
export async function saveStore(
  org: Org,
  store: BadgeStore,
  times: SyncTimes,
  onProgress?: (done: number, total: number) => void,
): Promise<void> {
  const key = orgKey(org)
  const saved = savedValues.get(key) || new Map<string, string>()
  savedValues.set(key, saved)
  const anchor = settingsProduct.get(key)
  const ids = new Set([...saved.keys(), ...Object.keys(store.badges)])
  if (anchor) ids.add(anchor)
  const work = [...ids]
    .map((id) => ({ id, value: valueFor(id, store, times, anchor) }))
    .filter(({ id, value }) => value !== (saved.get(id) ?? ''))
  if (!work.length) return

  const token = await getAccessToken(org)
  const failures: any[] = []
  let done = 0
  await mapLimit(work, WRITE_CONCURRENCY, async ({ id, value }) => {
    try {
      await writeProduct(org, token, id, value)
      saved.set(id, value)
    } catch (err: any) {
      if (err && err.notConnected) throw err
      failures.push(err)
    }
    done++
    if (onProgress) onProgress(done, work.length)
  })
  if (failures.length) {
    const first = failures[0]
    throw new ZohoError(
      (first && first.step) || 'Saving badges on products',
      `Badges of ${failures.length} ${failures.length === 1 ? 'product' : 'products'} weren't saved: ${(first && first.message) || 'Zoho refused.'}`,
      first && first.raw,
    )
  }
}

/**
 * Keeps only badges of products in the store, so the counts match the cards.
 * Badges saved under a variant id (an earlier build listed variants separately) move to their product,
 * merged without repeats; ids of deleted products are dropped. Returns the same store when nothing changed.
 */
export function tidyStore(store: BadgeStore, products: { id: string; variantIds?: string[] }[]): BadgeStore {
  if (!products.length) return store // nothing loaded: don't drop anything
  const badges: BadgeMap = {}
  for (const p of products) {
    const list: string[] = []
    for (const id of [p.id, ...(p.variantIds || [])]) {
      for (const b of store.badges[id] || []) if (!list.some((x) => x.toLowerCase() === b.toLowerCase())) list.push(b)
    }
    if (list.length) badges[p.id] = list.slice(0, MAX_BADGES_PER_PRODUCT)
  }
  const before = Object.entries(store.badges).filter(([, l]) => l.length)
  const same = before.length === Object.keys(badges).length && before.every(([id, l]) => (badges[id] || []).join('|') === l.join('|'))
  return same ? store : { ...store, badges }
}
