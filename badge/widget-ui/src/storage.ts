// Where the widget keeps badges (shared by every admin, browser and device):
//
// - Each badged product's item-level multi-line custom field holds its badges as JSON text: ["New","Trending"]
//   (empty = no badges). Only the predefined badges are used.
// - Every badged product is also in one manual collection, "Badges Collection" (created with the first badge,
//   left when a product's last badge is removed). The collection is the list of which products have badges, so
//   loading reads only those products (at most MAX_BADGED_PRODUCTS) instead of every product in the store.
// - The style and the change/publish times ride on the "settings product": the badged product with the lowest id,
//   whose field holds {"b":["New"],"s":{s,chg,pub}}. With no badged products there is nothing to keep.
//
// Zoho Commerce API (https://www.zoho.com/commerce/api/v1/), through ZFAPPS.request with the store's own token:
//   GET    /collections?search_text=…                       find the collection          (fullaccess.READ)
//   GET    /collections/{id}?include_products=true          its products                 (fullaccess.READ)
//   POST   /collections            {name,type:0}            create it (with product_ids only if Zoho insists) (fullaccess.CREATE)
//   POST   /collections/{id}/products  {product_ids:[…]}    add products                 (fullaccess.CREATE)
//   DELETE /collections/{id}/products?product_ids=a,b       remove products              (fullaccess.DELETE)
//   GET    /products/{id}                                   one product's badge field (on its variants) (items.READ)
//   PUT    /products/{id}  {variants:[{variant_id,custom_fields:[…]}]}  save the field, one call (items.UPDATE)
//   PUT    /variants/{id}  {custom_fields:[…]}              fallback, one call per variant  (items.UPDATE)
// Every call goes through zohoRequest, which keeps the store under Zoho's 100 calls a minute.
import { zohoRequest, ZohoError } from './zoho.js'
import { getAccessToken, NotConnectedError } from './auth.js'
import { CUSTOM_BADGE_MAX, DEFAULT_STYLE, MAX_BADGED_PRODUCTS, MAX_BADGES_PER_PRODUCT, cleanLabel, isPredefined, normalizeColors, normalizeStyle } from './badges'
import type { BadgeMap, BadgeStore, CustomColors } from './types'

/** API name of the item-level multi-line field (read as import.meta.env.VITE_… on its own: see README) */
export const ITEM_BADGE_FIELD: string = import.meta.env.VITE_ZOHO_ITEM_BADGE_FIELD || 'cf__in_1yjf6fp_badge'

/** Name of the manual collection that holds every badged product */
export const BADGE_COLLECTION_NAME: string = import.meta.env.VITE_BADGE_COLLECTION_NAME || 'Badges Collection'

export const EMPTY_STORE: BadgeStore = { badges: {}, customTags: [], defaultTags: [], customColors: {}, style: DEFAULT_STYLE }

/** When the badges last changed and when the storefront code was last generated (ISO times) */
export interface SyncTimes {
  /** Last edit in this session (not saved) */
  changedAt?: string
  publishedAt?: string
  /** Fingerprint of the badges and style the storefront code was generated from (see setupHash) */
  publishedHash?: string
}

type Org = { organization_id: string; api_root_endpoint: string }

// Zoho allows 10 calls in progress at once on paid plans (5 on free); the per-minute pace is kept by zohoRequest
const WRITE_CONCURRENCY = 4
const READ_CONCURRENCY = 5

/** Per organization: the text each product's field holds at Zoho (as last read or written) */
const savedValues = new Map<string, Map<string, string>>()
/** Per organization: the field's id (Zoho's update API asks for it) */
const fieldIds = new Map<string, string>()
/** Per organization: product id → its variant ids */
const variantsOf = new Map<string, Map<string, string[]>>()
/** Per organization: the collection's id (null: looked for and not found) */
const collectionIds = new Map<string, string | null>()
/** Per organization: the products in the collection, as last read or changed */
const members = new Map<string, Set<string>>()
/** Per organization: number of the latest load, so an older load that is still running stops */
const loadRuns = new Map<string, number>()
/** Per organization: products in the collection whose field isn't read yet (never written or dropped meanwhile) */
const unreadOf = new Map<string, Set<string>>()
/** Per organization: the read product whose field holds the newest settings */
const settingsHolder = new Map<string, string>()

function orgKey(org: Org) {
  return String(org.organization_id)
}

function authHeader(token: string) {
  return [{ key: 'Authorization', value: `Zoho-oauthtoken ${token}` }]
}

function orgQuery(org: Org) {
  return [{ key: 'organization_id', value: String(org.organization_id) }]
}

function jsonHeaders(org: Org, token: string) {
  return [
    ...authHeader(token),
    { key: 'X-com-zoho-store-organizationid', value: orgKey(org) },
    { key: 'Content-Type', value: 'application/json' },
  ]
}

// ---------- Settings (kept on the settings product) ----------

// Only the style and the last publish (time + fingerprint of what was published) are saved, so editing badges
// never rewrites the settings product: whether the storefront is outdated is worked out from the fingerprint.
function encodeSettings(store: BadgeStore, times: SyncTimes) {
  return { s: store.style, pub: times.publishedAt, ph: times.publishedHash }
}

function decodeSettings(data: any): { store: BadgeStore; times: SyncTimes } {
  return {
    store: { ...EMPTY_STORE, style: normalizeStyle(data.s) },
    times: {
      changedAt: typeof data.chg === 'string' ? data.chg : undefined, // saved by earlier builds
      publishedAt: typeof data.pub === 'string' ? data.pub : undefined,
      publishedHash: typeof data.ph === 'string' ? data.ph : undefined,
    },
  }
}

/** Same settings, whatever the key order or leftovers from earlier builds */
function sameSettings(a: any, b: any): boolean {
  const norm = (x: any) => JSON.stringify({ s: normalizeStyle(x && x.s), pub: (x && x.pub) || null, ph: (x && x.ph) || null })
  return norm(a) === norm(b)
}

/** Newest of the two times, for picking the latest settings */
function stamp(data: any): string {
  return [data && data.chg, data && data.pub].filter((t) => typeof t === 'string').sort().pop() || ''
}

// Lowest product id (ids are long numbers of the same length; shorter = older)
function lowestId(ids: string[]): string | undefined {
  return [...ids].sort((a, b) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0))[0]
}

/** Product ids that have at least one badge */
export function badgedIds(badges: BadgeMap): string[] {
  return Object.keys(badges).filter((id) => (badges[id] || []).length > 0)
}

// ---------- Reading the field ----------

/** Only predefined badges, at most MAX_BADGES_PER_PRODUCT, without repeats */
/** A badge name worth keeping: a preset, or a custom name of at most CUSTOM_BADGE_MAX characters */
export function validBadge(raw: unknown): string {
  const label = cleanLabel(String(raw ?? ''))
  if (!label) return ''
  if (isPredefined(label)) return label
  return label.length <= CUSTOM_BADGE_MAX ? label : ''
}

function cleanBadges(list: unknown[]): string[] {
  const out: string[] = []
  for (const raw of list) {
    const label = validBadge(raw)
    if (label && !out.some((b) => b.toLowerCase() === label.toLowerCase())) out.push(label)
  }
  return out.slice(0, MAX_BADGES_PER_PRODUCT)
}

/** Colours of a product's own custom badges (presets have fixed colours), keyed by the lowercased name */
function colorsOf(list: string[], colors: CustomColors | undefined): CustomColors {
  const out: CustomColors = {}
  for (const b of list) {
    const key = b.toLowerCase()
    if (!isPredefined(b) && colors && colors[key]) out[key] = colors[key]
  }
  return out
}

/**
 * The field's text. Shapes:
 *   ["New","Trending"]                                  presets only
 *   {"b":["New","Eco Friendly"],"c":{"eco friendly":"#16a34a"}}   with custom badges: their colours ride along
 *   {"b":[…],"c":{…},"s":{…}}                           the settings product also holds the style
 */
function parseValue(value: unknown): { badges: string[]; colors: CustomColors; settings?: any } {
  if (Array.isArray(value)) return { badges: cleanBadges(value), colors: {} }
  const text = value == null ? '' : String(value).trim()
  if (!text) return { badges: [], colors: {} }
  try {
    const data = JSON.parse(text)
    if (Array.isArray(data)) return { badges: cleanBadges(data), colors: {} }
    if (data && typeof data === 'object') {
      const badges = Array.isArray(data.b) ? cleanBadges(data.b) : []
      return {
        badges,
        colors: colorsOf(badges, normalizeColors(data.c)),
        settings: data.s && typeof data.s === 'object' ? data.s : undefined,
      }
    }
  } catch {
    /* not JSON: typed by hand */
  }
  return { badges: cleanBadges(text.split(',')), colors: {} }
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
      "This store's approval doesn't allow everything BadgeCraft needs (saving badges on products and the Badges Collection). Connect again and click Accept.",
    )
  }
  throw new ZohoError(step, message ? `${message}${code != null ? ` (code ${code})` : ''}` : 'Zoho returned an unexpected answer.', raw)
}

/** GET {api_root_endpoint}/products/{id}: one product with its variants' custom fields */
async function getProduct(org: Org, token: string, productId: string, background = false): Promise<any> {
  const step = 'Reading a product (badge field)'
  const { status, body, raw } = await zohoRequest(
    { url: `${org.api_root_endpoint}/products/${productId}`, method: 'GET', url_query: orgQuery(org), header: authHeader(token) },
    step,
    { background },
  )
  if (!body || body.code !== 0) explain(step, status, body, raw)
  return body.product || body.item || body.data || {}
}

// ---------- The Badges Collection ----------

/** Every object in Zoho's answer that looks like a collection (the list answer is nested oddly in the docs) */
function collectionsIn(body: any): any[] {
  const found: any[] = []
  const walk = (node: any, depth: number) => {
    if (!node || typeof node !== 'object' || depth > 6) return
    if (Array.isArray(node)) return node.forEach((n) => walk(n, depth + 1))
    if (node.collection_id != null && typeof node.name === 'string') found.push(node)
    for (const v of Object.values(node)) if (v && typeof v === 'object') walk(v, depth + 1)
  }
  walk(body, 0)
  return found
}

/** True when any page_context in the answer says another page follows */
function hasMorePage(body: any): boolean {
  let more = false
  const walk = (node: any, depth: number) => {
    if (!node || typeof node !== 'object' || depth > 6 || more) return
    if (node.page_context && node.page_context.has_more_page) more = true
    for (const v of Object.values(node)) if (v && typeof v === 'object') walk(v, depth + 1)
  }
  walk(body, 0)
  return more
}

const sameName = (c: any) => String(c.name || '').trim().toLowerCase() === BADGE_COLLECTION_NAME.toLowerCase()

/** The collection's id, or null when the store doesn't have it yet */
async function findCollection(org: Org, token: string): Promise<string | null> {
  const step = `Finding the "${BADGE_COLLECTION_NAME}"`
  for (let page = 1; page <= 20; page++) {
    const { status, body, raw } = await zohoRequest(
      {
        url: `${org.api_root_endpoint}/collections`,
        method: 'GET',
        url_query: [
          ...orgQuery(org),
          { key: 'search_text', value: BADGE_COLLECTION_NAME },
          { key: 'page', value: String(page) },
          { key: 'per_page', value: '200' },
        ],
        header: authHeader(token),
      },
      step,
    )
    if (!body || body.code !== 0) explain(step, status, body, raw)
    const hit = collectionsIn(body).find(sameName)
    if (hit) return String(hit.collection_id)
    if (!hasMorePage(body)) return null
  }
  return null
}

/** Product ids in the collection (GET /collections/{id}?include_products=true, page by page) */
async function collectionProducts(org: Org, token: string, collectionId: string): Promise<Set<string> | null> {
  const step = `Reading the "${BADGE_COLLECTION_NAME}"`
  const ids = new Set<string>()
  for (let page = 1; page <= 20; page++) {
    const { status, body, raw } = await zohoRequest(
      {
        url: `${org.api_root_endpoint}/collections/${collectionId}`,
        method: 'GET',
        url_query: [
          ...orgQuery(org),
          { key: 'include_products', value: 'true' },
          { key: 'page', value: String(page) },
          { key: 'per_page', value: '200' },
        ],
        header: authHeader(token),
      },
      step,
    )
    if (body && body.code !== 0 && status === 404) return null // deleted in Zoho
    if (!body || body.code !== 0) explain(step, status, body, raw)
    const c = body.collection || body.data || body
    const before = ids.size
    const list = Array.isArray(c.products) ? c.products : Array.isArray(body.products) ? body.products : []
    for (const p of list) {
      const id = p && typeof p === 'object' ? p.product_id ?? p.id : p
      if (id != null) ids.add(String(id))
    }
    const plain = c.product_ids ?? body.product_ids
    for (const id of Array.isArray(plain) ? plain : typeof plain === 'string' ? plain.split(',') : []) if (String(id).trim()) ids.add(String(id).trim())
    if (!hasMorePage(body) || ids.size === before) break
  }
  return ids
}


// Zoho's docs show product_ids both as strings and as numbers, and rejected one shape with
// "Invalid value passed for product_ids (code 4)". Each shape is tried in turn; the one Zoho accepts is remembered.
// Product ids are 19-digit numbers, past what JavaScript numbers hold exactly, so the number shape is written as text.
type IdsShape = (ids: string[]) => string // the JSON text of product_ids
const ID_SHAPES: IdsShape[] = [
  (ids) => JSON.stringify(ids), // ["123","456"]
  (ids) => `[${ids.filter((id) => /^\d+$/.test(id)).join(',')}]`, // [123,456]
  (ids) => JSON.stringify(ids.join(',')), // "123,456"
]
let workingShape = -1

function shapeOrder(): number[] {
  const all = ID_SHAPES.map((_, i) => i)
  return workingShape >= 0 ? [workingShape, ...all.filter((i) => i !== workingShape)] : all
}

const isPermission = (status: number, body: any) => {
  const code = body && body.code
  return code === 57 || code === 14 || status === 401 || /scope|not authorized|permission/i.test(String((body && body.message) || ''))
}

/**
 * Creates the manual collection: empty first (products are added next); if Zoho wants a manual collection made
 * with its products, with the first products in each id shape. `included` says the products are already in it.
 */
async function createCollection(org: Org, token: string, productIds: string[]): Promise<{ id: string; included: boolean }> {
  const step = `Creating the "${BADGE_COLLECTION_NAME}"`
  const base = JSON.stringify({ name: BADGE_COLLECTION_NAME, type: 0 }).slice(0, -1) // without the closing }
  const bodies: { raw: string; included: boolean; shape?: number }[] = [
    { raw: `${base}}`, included: false },
    ...shapeOrder().map((i) => ({ raw: `${base},"product_ids":${ID_SHAPES[i](productIds)}}`, included: true, shape: i })),
  ]
  let last: { status: number; body: any; raw: unknown } | null = null
  for (const attempt of bodies) {
    const result = await zohoRequest(
      {
        url: `${org.api_root_endpoint}/collections`,
        method: 'POST',
        url_query: orgQuery(org),
        header: jsonHeaders(org, token),
        body: { mode: 'raw', raw: attempt.raw },
      },
      step,
    )
    if (result.body && result.body.code === 0) {
      const id = result.body.collection && result.body.collection.collection_id
      if (id == null) throw new ZohoError(step, 'Zoho created the collection but returned no id.', result.raw)
      if (attempt.shape !== undefined) workingShape = attempt.shape
      return { id: String(id), included: attempt.included }
    }
    if (isPermission(result.status, result.body)) explain(step, result.status, result.body, result.raw)
    last = result
  }
  explain(step, last ? last.status : 0, last ? last.body : null, last ? last.raw : null)
}

type Attempt = { label: string; status: number; body: any }

/** What one add request answered, kept for "Technical details" */
function note(log: Attempt[], label: string, result: { status: number; body: any }) {
  log.push({ label, status: result.status, body: result.body })
}

/** Ways to add products: request body in each id shape, ids in the address, or the collection's whole product list */
type AddWay = { label: string; send: (ids: string[], all: string[]) => object; body?: number }

function addWays(org: Org, token: string, collectionId: string): AddWay[] {
  const url = `${org.api_root_endpoint}/collections/${collectionId}/products`
  const viaBody = (i: number): AddWay => ({
    label: `POST /collections/{id}/products body product_ids=${ID_SHAPES[i](['1', '2'])}`,
    body: i,
    send: (ids) => ({
      url,
      method: 'POST',
      url_query: orgQuery(org),
      header: jsonHeaders(org, token),
      body: { mode: 'raw', raw: `{"product_ids":${ID_SHAPES[i](ids)}}` },
    }),
  })
  return [
    ...shapeOrder().map(viaBody),
    {
      label: 'POST /collections/{id}/products?product_ids=a,b',
      send: (ids) => ({
        url,
        method: 'POST',
        url_query: [...orgQuery(org), { key: 'product_ids', value: ids.join(',') }],
        header: jsonHeaders(org, token),
        body: { mode: 'raw', raw: '{}' },
      }),
    },
    {
      label: 'PUT /collections/{id} with the whole product list',
      send: (_ids, all) => ({
        url: `${org.api_root_endpoint}/collections/${collectionId}`,
        method: 'PUT',
        url_query: orgQuery(org),
        header: jsonHeaders(org, token),
        body: { mode: 'raw', raw: `{"name":${JSON.stringify(BADGE_COLLECTION_NAME)},"type":0,"product_ids":${JSON.stringify(all)}}` },
      }),
    },
  ]
}

let workingWay = -1 // index in addWays() that Zoho accepted

type AddResult = { exists: boolean; added: string[]; refused: string[]; log: Attempt[] }

/**
 * Adds products to the collection. Tries each way until Zoho accepts one (remembered); if Zoho refuses them all,
 * adds the products one at a time so a single product Zoho won't take doesn't block the rest.
 * `alreadyIn` is the collection's current products (for the way that sends the whole list).
 */
async function addToCollection(org: Org, token: string, collectionId: string, productIds: string[], alreadyIn: string[]): Promise<AddResult> {
  const step = `Adding products to the "${BADGE_COLLECTION_NAME}"`
  const ways = addWays(org, token, collectionId)
  const order = workingWay >= 0 ? [workingWay, ...ways.map((_, i) => i).filter((i) => i !== workingWay)] : ways.map((_, i) => i)
  const log: Attempt[] = []
  const all = Array.from(new Set([...alreadyIn, ...productIds]))

  const tryWays = async (ids: string[], list: number[]): Promise<number> => {
    for (const index of list) {
      const result = await zohoRequest(ways[index].send(ids, index === ways.length - 1 ? Array.from(new Set([...alreadyIn, ...ids])) : all), step)
      note(log, `${ways[index].label} (${ids.length} ${ids.length === 1 ? 'product' : 'products'})`, result)
      if (result.body && result.body.code === 0) return index
      if (result.status === 404) return -2
      if (isPermission(result.status, result.body)) explain(step, result.status, result.body, result.raw)
    }
    return -1
  }

  const way = await tryWays(productIds, order)
  if (way === -2) return { exists: false, added: [], refused: [], log }
  if (way >= 0) {
    workingWay = way
    if (ways[way].body !== undefined) workingShape = ways[way].body!
    return { exists: true, added: productIds, refused: [], log }
  }
  if (productIds.length === 1) return { exists: true, added: [], refused: productIds, log }

  // Every way refused the whole batch: one product at a time (the first two ways only, to keep calls down)
  const added: string[] = []
  const refused: string[] = []
  for (const id of productIds) {
    const one = await tryWays([id], order.slice(0, 2))
    if (one >= 0) {
      added.push(id)
      alreadyIn = [...alreadyIn, id]
    } else refused.push(id)
  }
  return { exists: true, added, refused, log }
}

/** The collection as Zoho describes it (its type matters: a smart collection takes no hand-picked products) */
async function describeCollection(org: Org, token: string, collectionId: string): Promise<unknown> {
  try {
    const { body } = await zohoRequest(
      { url: `${org.api_root_endpoint}/collections/${collectionId}`, method: 'GET', url_query: orgQuery(org), header: authHeader(token) },
      'Reading the collection',
    )
    const c = (body && (body.collection || body.data)) || body
    return c && typeof c === 'object' ? { collection_id: c.collection_id, name: c.name, type: c.type, status: c.status, collection_type: c.collection_type } : c
  } catch (err: any) {
    return String((err && err.message) || err)
  }
}

/** Removes products from the collection (already gone counts as done) */
async function removeFromCollection(org: Org, token: string, collectionId: string, productIds: string[]): Promise<void> {
  const step = `Removing products from the "${BADGE_COLLECTION_NAME}"`
  const { status, body, raw } = await zohoRequest(
    {
      url: `${org.api_root_endpoint}/collections/${collectionId}/products`,
      method: 'DELETE',
      url_query: [...orgQuery(org), { key: 'product_ids', value: productIds.join(',') }],
      header: authHeader(token),
    },
    step,
  )
  if ((body && body.code === 0) || status === 404) return
  explain(step, status, body, raw)
}

/** Brings the collection in line with the badged products: creates it with the first one, adds and removes */
async function syncCollection(org: Org, token: string, wanted: Set<string>): Promise<void> {
  const key = orgKey(org)
  const current = members.get(key) || new Set<string>()
  members.set(key, current)
  const add = [...wanted].filter((id) => !current.has(id))
  const remove = [...current].filter((id) => !wanted.has(id))
  if (!add.length && !remove.length) return

  let id = collectionIds.get(key)
  if (id === undefined) {
    id = await findCollection(org, token)
    collectionIds.set(key, id)
  }
  if (add.length) {
    let result: AddResult | null = null
    if (id) {
      result = await addToCollection(org, token, id, add, [...current])
      if (!result.exists) id = null // deleted in Zoho meanwhile
    }
    if (!id) {
      // Never made (or deleted): looked for again by name, then created once
      id = await findCollection(org, token)
      let included = false
      if (!id) ({ id, included } = await createCollection(org, token, add))
      collectionIds.set(key, id)
      result = included ? { exists: true, added: add, refused: [], log: [] } : await addToCollection(org, token, id, add, [...current])
      if (!result.exists) throw new ZohoError('Badges Collection', `Zoho couldn't find the "${BADGE_COLLECTION_NAME}" it just made.`, result.log)
    }
    collectionIds.set(key, id)
    result!.added.forEach((p) => current.add(p))
    if (result!.refused.length) {
      const n = result!.refused.length
      throw new ZohoError(
        `Adding products to the "${BADGE_COLLECTION_NAME}"`,
        `Zoho refused to add ${n} ${n === 1 ? 'product' : 'products'} to it (${result!.added.length} added). Open Technical details for Zoho's answers.`,
        { collection: await describeCollection(org, token, id), refused_product_ids: result!.refused, attempts: result!.log },
      )
    }
  }
  if (remove.length && id) {
    await removeFromCollection(org, token, id, remove)
    remove.forEach((p) => current.delete(p))
  } else if (remove.length) {
    remove.forEach((p) => current.delete(p)) // no collection: nothing to remove from
  }
}


// ---------- Loading ----------

export interface LoadOptions {
  /** Called as each badged product is read, so its card can show its badges straight away */
  onBadges?: (productId: string, badges: string[], colors: CustomColors) => void
  onProgress?: (done: number, total: number) => void
  /** Products to read first (e.g. the ones on the page being viewed) */
  priority?: () => string[]
  /** Called once the collection is read, with the products whose badges are about to be read */
  onMembers?: (productIds: string[]) => void
}

/**
 * Badges and settings. Reads the Badges Collection to learn which products have badges, then reads only those
 * products' fields, a few at a time and paced under Zoho's per-minute limit (the pages being viewed first).
 * `rawProducts` is the product list, used for each product's variants (needed when saving).
 */
export async function loadStore(org: Org, rawProducts: any[], options: LoadOptions = {}): Promise<{ store: BadgeStore; times: SyncTimes }> {
  const key = orgKey(org)
  const run = (loadRuns.get(key) || 0) + 1
  loadRuns.set(key, run)
  const stale = () => loadRuns.get(key) !== run

  const variants = new Map<string, string[]>()
  for (const p of rawProducts) variants.set(String(p.product_id), variantIds(p))
  const saved = new Map<string, string>()
  const badges: BadgeMap = {}
  const customColors: CustomColors = {}
  let settings: any = null

  const token = await getAccessToken(org)
  const collectionId = await findCollection(org, token)
  const inCollection = (collectionId && (await collectionProducts(org, token, collectionId))) || new Set<string>()
  // Products deleted from the store can still sit in the collection: only the listed ones are read
  const listed = new Set(variants.keys())
  const toRead = [...inCollection].filter((id) => listed.has(id))
  if (stale()) throw Object.assign(new ZohoError('Loading', 'A newer load replaced this one.', null), { stale: true })

  // Shared straight away, so a save made while the rest is still being read sees the right state:
  // products read so far can be edited; unread ones are left alone (kept in the collection, field untouched)
  variantsOf.set(key, variants)
  savedValues.set(key, saved)
  collectionIds.set(key, collectionId)
  members.set(key, new Set(inCollection))
  const unread = new Set(toRead)
  unreadOf.set(key, unread)
  settingsHolder.delete(key)
  if (options.onMembers) options.onMembers(toRead)

  const queue = [...toRead]
  const nextId = () => {
    const wanted = options.priority ? options.priority() : []
    const i = wanted.length ? queue.findIndex((id) => wanted.includes(id)) : -1
    return queue.splice(i >= 0 ? i : 0, 1)[0]
  }
  let done = 0
  if (options.onProgress) options.onProgress(0, toRead.length)
  await mapLimit(toRead, READ_CONCURRENCY, async () => {
    const id = nextId()
    if (id === undefined || stale()) return
    const full = await getProduct(org, token, id, true) // background: the product list and saves go first
    if (stale()) return
    if (Array.isArray(full.variants) && full.variants.length) variants.set(id, variantIds(full))
    const text = rawValueOf(org, full)
    saved.set(id, text)
    unread.delete(id)
    const parsed = parseValue(text)
    if (parsed.badges.length) badges[id] = parsed.badges
    Object.assign(customColors, parsed.colors)
    if (parsed.settings && (!settings || stamp(parsed.settings) > stamp(settings))) {
      settings = parsed.settings
      settingsHolder.set(key, id)
    }
    done++
    if (options.onBadges) options.onBadges(id, parsed.badges, parsed.colors)
    if (options.onProgress) options.onProgress(done, toRead.length)
  })
  if (stale()) throw Object.assign(new ZohoError('Loading', 'A newer load replaced this one.', null), { stale: true })

  const base = settings ? decodeSettings(settings) : { store: EMPTY_STORE, times: {} }
  return { store: { ...base.store, badges, customColors }, times: base.times }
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
function valueFor(id: string, store: BadgeStore, anchor: string | undefined, settings: object | undefined): string {
  const list = store.badges[id] || []
  const c = colorsOf(list, store.customColors)
  const hasCustom = Object.keys(c).length > 0
  if (id === anchor && settings) return JSON.stringify(hasCustom ? { b: list, c, s: settings } : { b: list, s: settings })
  if (hasCustom) return JSON.stringify({ b: list, c })
  return list.length ? JSON.stringify(list) : ''
}

/**
 * True when a product's field must be written: its badges changed, it is the settings product and the settings
 * changed, or it still carries settings it should no longer hold. Compared by meaning, not by text, so fields
 * written by earlier builds (or spaced differently) aren't rewritten when nothing about them changed.
 */
function needsWrite(savedText: string, list: string[], colors: CustomColors, isAnchor: boolean, settings: object | undefined): boolean {
  const current = parseValue(savedText)
  if (current.badges.join('|') !== list.join('|')) return true
  // A custom badge's colour changed (or was never saved on this product)
  const wanted = colorsOf(list, colors)
  const keys = new Set([...Object.keys(wanted), ...Object.keys(current.colors)])
  for (const k of keys) if (wanted[k] !== current.colors[k]) return true
  if (isAnchor && settings) return !current.settings || !sameSettings(current.settings, settings)
  return false
}

/**
 * Saves only the products whose badges changed (plus the settings product when the style or publish changed),
 * then brings the Badges Collection in line: products whose field now has badges are in it, the rest are not.
 */
export async function saveStore(
  org: Org,
  store: BadgeStore,
  times: SyncTimes,
  onProgress?: (done: number, total: number) => void,
): Promise<void> {
  const key = orgKey(org)
  const saved = savedValues.get(key) || new Map<string, string>()
  savedValues.set(key, saved)
  // Products still being read are never written: their badges aren't known here yet
  const unread = unreadOf.get(key) || new Set<string>()
  const wanted = badgedIds(store.badges).filter((id) => !unread.has(id))
  const total = wanted.length + unread.size
  if (total > MAX_BADGED_PRODUCTS) {
    throw new ZohoError('Saving badges', `At most ${MAX_BADGED_PRODUCTS} products can have badges (${total} chosen). Remove some first.`, null)
  }
  // The settings stay on the product that holds them while it has badges (so badge edits elsewhere never touch it);
  // they move to the lowest badged product only when it loses its badges or none holds them yet.
  // While products are still being read the saved style may not be loaded yet, so the settings found are kept as they are.
  const holder = settingsHolder.get(key)
  const found = holder ? parseValue(saved.get(holder) ?? '').settings : undefined
  let anchor: string | undefined
  let settings: object | undefined
  if (unread.size) {
    if (found) settings = found
  } else {
    settings = encodeSettings(store, times) // compared by meaning: unchanged settings aren't rewritten
  }
  if (settings) anchor = holder && wanted.includes(holder) ? holder : lowestId(wanted)

  const ids = new Set([...saved.keys(), ...wanted].filter((id) => !unread.has(id)))
  const work = [...ids]
    .filter((id) => needsWrite(saved.get(id) ?? '', store.badges[id] || [], store.customColors, id === anchor, settings) || (id !== anchor && id === holder && Boolean(found)))
    .map((id) => ({ id, value: valueFor(id, store, anchor, settings) }))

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

  if (anchor && parseValue(saved.get(anchor) ?? '').settings) settingsHolder.set(key, anchor)

  // The collection follows what each field really holds now (a product whose save failed keeps its old place)
  const withBadges = new Set([...saved.entries()].filter(([, text]) => parseValue(text).badges.length > 0).map(([id]) => id))
  unread.forEach((id) => withBadges.add(id)) // not read yet: stays in the collection
  try {
    await syncCollection(org, token, withBadges)
  } catch (err: any) {
    if (err && err.notConnected) throw err
    throw new ZohoError(
      (err && err.step) || 'Badges Collection',
      `Badges were saved on the products, but the "${BADGE_COLLECTION_NAME}" couldn't be updated: ${(err && err.message) || 'Zoho refused.'}`,
      err && err.raw,
    )
  }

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
 * Keeps only predefined badges of products in the store, so the counts match the cards.
 * Badges saved under a variant id (an earlier build listed variants separately) move to their product,
 * merged without repeats; ids of deleted products are dropped. Returns the same store when nothing changed.
 */
export function tidyStore(store: BadgeStore, products: { id: string; variantIds?: string[] }[]): BadgeStore {
  if (!products.length) return store // nothing loaded: don't drop anything
  const badges: BadgeMap = {}
  for (const p of products) {
    const list: string[] = []
    for (const id of [p.id, ...(p.variantIds || [])]) {
      for (const b of store.badges[id] || []) {
        if (validBadge(b) && !list.some((x) => x.toLowerCase() === b.toLowerCase())) list.push(b)
      }
    }
    if (list.length) badges[p.id] = list.slice(0, MAX_BADGES_PER_PRODUCT)
  }
  const before = Object.entries(store.badges).filter(([, l]) => l.length)
  const same = before.length === Object.keys(badges).length && before.every(([id, l]) => (badges[id] || []).join('|') === l.join('|'))
  return same ? store : { ...store, badges }
}
