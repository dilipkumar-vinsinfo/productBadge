// Badge setup saved in one record of the extension's custom module, so every admin, browser and device
// sees the same badges. (Zoho support: global fields cap multi-line text at 1,000 characters, so they
// can't hold this; a custom-module multi-line field holds 36,000.)
//
//   GET  {api_root_endpoint}/{module}?organization_id=…          -> { module_records: [ … ] }  (find our record)
//   GET  {api_root_endpoint}/{module}/{module_record_id}        -> { module_record: { … } }   (full value)
//   POST {api_root_endpoint}/{module}        {key field, badge field}   (first save in a new store)
//   PUT  {api_root_endpoint}/{module}/{id}   {badge field}              (every later save)
//
// Called through ZFAPPS.request with the store's own access token (no connection), like the Products API.
// The token needs the custom-modules scope (see SCOPE in auth.js).
//
// The field holds about 36,000 characters, so the setup is stored compactly:
//   { v, l: badge labels, p: shared product-id prefix, b: { idSuffix: [label index…] }, ct, dt, cc, s, chg, pub }
import { zohoRequest, ZohoError } from './zoho.js'
import { getAccessToken, NotConnectedError } from './auth.js'
import { DEFAULT_STYLE, MAX_BADGES_PER_PRODUCT, normalizeColors, normalizeStyle } from './badges'
import type { BadgeMap, BadgeStore } from './types'

// Each value read as import.meta.env.VITE_… on its own: reading the whole import.meta.env object makes Vite
// build every VITE_ variable of .env into the zip (including ones that must stay private)
/** Module API name (Developer Portal → Build → Preferences → Custom Modules) */
export const BADGES_MODULE: string = import.meta.env.VITE_ZOHO_BADGES_MODULE || 'cm__in_1yjf6fp_badge_test_sigma'
/** Multi-line field that holds the encoded badge setup */
export const BADGES_FIELD: string = import.meta.env.VITE_ZOHO_BADGES_FIELD || 'cf__in_1yjf6fp_badge_multi_line'
/** Mandatory single-line field ("Empty"): filled with BADGES_KEY so the widget recognises its own record */
export const BADGES_KEY_FIELD: string = import.meta.env.VITE_ZOHO_BADGES_KEY_FIELD || 'cf__in_1yjf6fp_empty'
export const BADGES_KEY = 'productBadges'

/** The field holds 36,000 characters; 1,000 are kept free so a save never fails at the edge */
export const SAFE_LIMIT = 35000

export const EMPTY_STORE: BadgeStore = { badges: {}, customTags: [], defaultTags: [], customColors: {}, style: DEFAULT_STYLE }

/** When the badges last changed and when the storefront code was last generated (ISO times) */
export interface SyncTimes {
  changedAt?: string
  publishedAt?: string
}

type Org = { organization_id: string; api_root_endpoint: string }

// ---------- Compact encoding ----------

function commonPrefix(ids: string[]): string {
  if (ids.length < 2) return ''
  let prefix = ids[0]
  for (const id of ids) {
    while (!id.startsWith(prefix)) prefix = prefix.slice(0, -1)
    if (!prefix) return ''
  }
  // Every id keeps at least one character of its own
  const shortest = Math.min(...ids.map((id) => id.length))
  return prefix.slice(0, shortest - 1)
}

export function encodeStore(store: BadgeStore, times: SyncTimes = {}): string {
  const entries = Object.entries(store.badges).filter(([, list]) => list.length > 0)
  const labels: string[] = []
  const indexOf = new Map<string, number>()
  for (const [, list] of entries) {
    for (const label of list) {
      const key = label.toLowerCase()
      if (!indexOf.has(key)) {
        indexOf.set(key, labels.length)
        labels.push(label)
      }
    }
  }
  const prefix = commonPrefix(entries.map(([id]) => id))
  const b: Record<string, number[]> = {}
  for (const [id, list] of entries) b[id.slice(prefix.length)] = list.map((l) => indexOf.get(l.toLowerCase()) as number)
  return JSON.stringify({
    v: 1,
    l: labels,
    p: prefix,
    b,
    ct: store.customTags,
    dt: store.defaultTags,
    cc: store.customColors,
    s: store.style,
    chg: times.changedAt,
    pub: times.publishedAt,
  })
}

export function decodeStore(raw: unknown): { store: BadgeStore; times: SyncTimes } {
  let data: any = raw
  if (typeof raw === 'string') {
    if (!raw.trim()) return { store: EMPTY_STORE, times: {} }
    try {
      data = JSON.parse(raw)
    } catch {
      throw new Error('The badge record holds text that is not badge data. Clear its Badge field in the custom module.')
    }
  }
  if (!data || typeof data !== 'object') return { store: EMPTY_STORE, times: {} }
  const labels: string[] = Array.isArray(data.l) ? data.l.map(String) : []
  const prefix = typeof data.p === 'string' ? data.p : ''
  const badges: BadgeMap = {}
  if (data.b && typeof data.b === 'object') {
    for (const [suffix, list] of Object.entries(data.b)) {
      if (!Array.isArray(list)) continue
      const names = list.map((i) => labels[Number(i)]).filter(Boolean)
      if (names.length) badges[prefix + suffix] = names
    }
  }
  return {
    store: {
      badges,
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

// ---------- Storage meter ----------

export interface Usage {
  used: number
  limit: number
  percent: number
  productsWithBadges: number
}

export function storageUsage(store: BadgeStore, times: SyncTimes = {}): Usage {
  const used = encodeStore(store, times).length
  return {
    used,
    limit: SAFE_LIMIT,
    percent: Math.min(100, Math.round((used / SAFE_LIMIT) * 1000) / 10),
    productsWithBadges: Object.values(store.badges).filter((list) => list.length > 0).length,
  }
}

// ---------- Read / write the custom module record ----------

function moduleUrl(org: Org, recordId?: string) {
  return `${org.api_root_endpoint}/${BADGES_MODULE}${recordId ? `/${recordId}` : ''}`
}

function authHeader(token: string) {
  return [{ key: 'Authorization', value: `Zoho-oauthtoken ${token}` }]
}

function orgQuery(org: Org) {
  return [{ key: 'organization_id', value: String(org.organization_id) }]
}

function explain(step: string, status: number, body: any, raw: unknown): never {
  const code = body && (body.code != null ? body.code : body.CODE)
  const message = (body && (body.message || body.errorMessage)) || ''
  if (code === 57 || code === 14 || status === 401 || /scope|not authorized|permission/i.test(message)) {
    throw new NotConnectedError(
      "This store's approval doesn't allow saving badges yet (it needs the Custom Modules permission). Connect again and click Accept.",
    )
  }
  if (status === 404 || /does not exist|invalid.*(module|url)|not found/i.test(message)) {
    throw new ZohoError(step, `Zoho can't find the custom module "${BADGES_MODULE}" or its field "${BADGES_FIELD}". Check their API names in the Developer Portal.`, raw)
  }
  throw new ZohoError(step, message ? `${message}${code != null ? ` (code ${code})` : ''}` : 'Zoho returned an unexpected answer.', raw)
}

/** A field's value from a record, whichever shape Zoho uses (top-level key, custom_fields, or module_fields) */
function fieldValue(record: any, apiName: string): unknown {
  if (!record || typeof record !== 'object') return undefined
  if (record[apiName] !== undefined) return record[apiName]
  for (const listKey of ['custom_fields', 'module_fields']) {
    const list = record[listKey]
    if (Array.isArray(list)) {
      const hit = list.find((f: any) => f && (f.api_name === apiName || f.placeholder === apiName))
      if (hit) return hit.value
    } else if (list && typeof list === 'object' && list[apiName] !== undefined) {
      return list[apiName]
    }
  }
  return undefined
}

function recordIdOf(record: any): string | undefined {
  const id = record && (record.module_record_id ?? record.record_id ?? record.id)
  return id != null ? String(id) : undefined
}

/** The record this widget saves into, once found or created (one per organization) */
const recordIds = new Map<string, string>()

/** Finds the badge record: the one whose key field says BADGES_KEY, else the oldest record */
async function findRecord(org: Org, token: string, step: string): Promise<any | null> {
  const { status, body, raw } = await zohoRequest(
    { url: moduleUrl(org), method: 'GET', url_query: orgQuery(org), header: authHeader(token) },
    step,
  )
  if (!body || body.code !== 0) explain(step, status, body, raw)
  const list: any[] = body.module_records || body.records || body.data || []
  if (!Array.isArray(list) || list.length === 0) return null
  return list.find((r) => fieldValue(r, BADGES_KEY_FIELD) === BADGES_KEY) || list[list.length - 1]
}

/** Reads one record in full (list answers may leave out long multi-line values) */
async function getRecord(org: Org, token: string, id: string, step: string): Promise<any> {
  const { status, body, raw } = await zohoRequest(
    { url: moduleUrl(org, id), method: 'GET', url_query: orgQuery(org), header: authHeader(token) },
    step,
  )
  if (!body || body.code !== 0) explain(step, status, body, raw)
  return body.module_record || body.record || body.data || {}
}

export async function loadStore(org: Org): Promise<{ store: BadgeStore; times: SyncTimes }> {
  const step = 'Reading the saved badges (custom module)'
  const token = await getAccessToken(org)
  const found = await findRecord(org, token, step)
  const id = recordIdOf(found)
  if (!id) {
    recordIds.delete(String(org.organization_id))
    return { store: EMPTY_STORE, times: {} }
  }
  recordIds.set(String(org.organization_id), id)
  let value = fieldValue(found, BADGES_FIELD)
  if (typeof value !== 'string' || !value) value = fieldValue(await getRecord(org, token, id, step), BADGES_FIELD)
  return decodeStore(value ?? '')
}

// Commerce APIs take either a JSONString form field or a raw JSON body; the one that worked is remembered.
const BODY_FORMATS = [
  (json: string) => ({ header: [{ key: 'Content-Type', value: 'application/json' }], body: { mode: 'raw', raw: json } }),
  (json: string) => ({ header: [], body: { mode: 'urlencoded', urlencoded: [{ key: 'JSONString', value: json }] } }),
] as const
let workingFormat = 0

async function send(org: Org, token: string, method: 'POST' | 'PUT', url: string, json: string, step: string) {
  let last: { status: number; body: any; raw: unknown } | null = null
  for (let i = 0; i < BODY_FORMATS.length; i++) {
    const index = (workingFormat + i) % BODY_FORMATS.length
    const format = BODY_FORMATS[index](json)
    const result = await zohoRequest(
      { url, method, url_query: orgQuery(org), header: [...authHeader(token), ...format.header], body: format.body },
      step,
    )
    if (result.body && result.body.code === 0) {
      workingFormat = index
      return result.body
    }
    last = result
    const code = result.body && result.body.code
    // A permission problem won't be fixed by another body format
    if (code === 57 || code === 14 || result.status === 401) break
  }
  explain(step, last ? last.status : 0, last ? last.body : null, last ? last.raw : null)
}

export async function saveStore(org: Org, store: BadgeStore, times: SyncTimes): Promise<void> {
  const step = 'Saving the badges (custom module)'
  const value = encodeStore(store, times)
  if (value.length > SAFE_LIMIT) {
    throw new ZohoError(step, `The badge data is full (${value.length.toLocaleString()} of ${SAFE_LIMIT.toLocaleString()} characters). Remove badges from some products.`, null)
  }
  const token = await getAccessToken(org)
  const orgId = String(org.organization_id)
  let id = recordIds.get(orgId)
  if (!id) {
    // First save in this session without a load (or nothing saved yet): look again so we never make a second record
    id = recordIdOf(await findRecord(org, token, step))
    if (id) recordIds.set(orgId, id)
  }
  if (id) {
    await send(org, token, 'PUT', moduleUrl(org, id), JSON.stringify({ [BADGES_FIELD]: value }), step)
    return
  }
  const created = await send(org, token, 'POST', moduleUrl(org), JSON.stringify({ [BADGES_KEY_FIELD]: BADGES_KEY, [BADGES_FIELD]: value }), step)
  const newId = recordIdOf(created && (created.module_record || created.record || created.data))
  if (newId) recordIds.set(orgId, newId)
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
