// Per-store Zoho authorization.
//
// Each store's admin approves the app once ("Connect with Zoho"). Zoho returns a one-time code to
// the callback page on Catalyst (catalyst-callback/), the widget exchanges it for that store's refresh token and saves it twice:
// in Zoho's extension data store (shared.js), so every admin, browser and device uses it without connecting
// again, and in this browser (localStorage) as a quick copy. Access tokens are renewed from it automatically.
// Client ID and secret (widget-ui/.env) are the app's own, the same for every store.
import { zohoRequest, ZohoError } from './zoho.js'
import { readSharedApproval, writeSharedApproval } from './shared.js'

const CLIENT_ID = import.meta.env.VITE_ZOHO_CLIENT_ID
const CLIENT_SECRET = import.meta.env.VITE_ZOHO_CLIENT_SECRET
const REDIRECT_OVERRIDE = import.meta.env.VITE_ZOHO_REDIRECT_URI // optional: a callback page hosted elsewhere

// items.READ: the product list · items.UPDATE: each product's badge field (see storage.ts)
// fullaccess.READ/CREATE/DELETE: the "Badges Collection" (find it, create it, add and remove its products)
const REQUIRED_SCOPES = [
  'ZohoCommerce.items.READ',
  'ZohoCommerce.items.UPDATE',
  'ZohoCommerce.fullaccess.READ',
  'ZohoCommerce.fullaccess.CREATE',
  'ZohoCommerce.fullaccess.DELETE',
]
export const SCOPE = REQUIRED_SCOPES.join(',')
const REFRESH_MARGIN_MS = 5 * 60 * 1000 // renew 5 minutes before the hour runs out
const STORAGE_PREFIX = 'product-badge:zoho:'

// Thrown when the store has no (valid) saved approval: the widget then shows "Connect with Zoho"
export class NotConnectedError extends Error {
  constructor(message = 'Connect this store to Zoho to load its products.') {
    super(message)
    this.notConnected = true
  }
}

export function missingCredentials() {
  return [
    ['VITE_ZOHO_CLIENT_ID', CLIENT_ID],
    ['VITE_ZOHO_CLIENT_SECRET', CLIENT_SECRET],
  ]
    .filter(([, value]) => !value)
    .map(([name]) => name)
}

// Where Zoho sends the admin after Accept. Default http://localhost: nothing runs there, so the
// browser shows "This site can't be reached" with ?code=... in the address bar, and the admin
// pastes that address into the widget. (Zoho's widget host won't serve a page opened outside its
// frame, so the callback can't live in the extension itself.) Set VITE_ZOHO_REDIRECT_URI to a hosted
// callback page (catalyst-callback/) to make it automatic. Either way it must be listed under Authorized Redirect
// URIs on the client in the API Console, exactly as written here.
export function redirectUri() {
  return REDIRECT_OVERRIDE || 'http://localhost'
}

// What the admin pasted: the whole address from the Zoho window (…?code=…&accounts-server=…) or just the code
export function readPastedApproval(text) {
  const value = String(text || '').trim()
  if (!/[?&](code|error)=/.test(value)) return { code: value, accountsServer: null, error: null }
  const param = (name) => {
    const m = value.match(new RegExp(`[?&]${name}=([^&#\\s]*)`))
    if (!m) return null
    try {
      return decodeURIComponent(m[1].replace(/\+/g, ' '))
    } catch {
      return m[1]
    }
  }
  return { code: param('code'), accountsServer: param('accounts-server'), error: param('error') }
}

// https://www.zohoapis.in/commerce/v1 -> https://accounts.zoho.in (the store's data centre)
export function accountsUrlFor(org) {
  try {
    const host = new URL(org.api_root_endpoint).hostname
    if (host.startsWith('www.zohoapis.')) return `https://accounts.zoho.${host.slice('www.zohoapis.'.length)}`
  } catch {
    /* fall through */
  }
  return 'https://accounts.zoho.in'
}

// Only ever send the client secret to a real Zoho accounts server
function isZohoAccountsUrl(url) {
  return /^https:\/\/accounts\.zoho\.[a-z]{2,3}(\.[a-z]{2})?$/.test(url)
}

// ---------- Saved approval (one per organization, in this browser) ----------

function storageKey(org) {
  return STORAGE_PREFIX + org.organization_id
}

function readSaved(org) {
  try {
    const raw = localStorage.getItem(storageKey(org))
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

function save(org, data) {
  try {
    localStorage.setItem(storageKey(org), JSON.stringify(data))
    return true
  } catch {
    return false
  }
}

function forget(org) {
  try {
    localStorage.removeItem(storageKey(org))
  } catch {
    /* nothing saved */
  }
  tokens.delete(org.organization_id)
}

// Every permission the widget needs must be in the granted scope
function hasScopes(scope) {
  const granted = String(scope || '').toLowerCase()
  return REQUIRED_SCOPES.every((s) => granted.includes(s.toLowerCase()))
}

// Connected = a saved approval (in this browser) with every permission the widget needs. Approvals from
// older builds lack one of them, so those stores are asked to connect once more.
export function isConnected(org) {
  const saved = readSaved(org)
  return !!(saved && saved.refreshToken && hasScopes(saved.scope))
}

// A refresh token Zoho refused is remembered here, so the same one isn't taken from the shared store again
function rejectedKey(org) {
  return `${STORAGE_PREFIX}rejected:${org.organization_id}`
}
function fingerprint(token) {
  return String(token || '').slice(-16)
}
function wasRejected(org, token) {
  try {
    return localStorage.getItem(rejectedKey(org)) === fingerprint(token)
  } catch {
    return false
  }
}
function markRejected(org, token) {
  try {
    localStorage.setItem(rejectedKey(org), fingerprint(token))
  } catch {
    /* site data blocked */
  }
}

// The shared copy carries no scope list, so it's only trusted when saved after the last scope change
const SHARED_SCOPE_VERSION = 3 // 3: collection permissions added

/**
 * True when this browser can work without Connect: it has its own copy, or the store's shared approval
 * (saved by any admin on any device) is taken from Zoho's extension data store now.
 */
export async function restoreApproval(org) {
  const shared = await readSharedApproval()
  const local = readSaved(org)
  if (isConnected(org)) {
    // Approved in this browser before sharing existed (or sharing failed then): share it now, in the background
    if (!shared || shared.refreshToken !== local.refreshToken || shared.version !== SHARED_SCOPE_VERSION) {
      writeSharedApproval({ refreshToken: local.refreshToken, accountsUrl: local.accountsUrl, version: SHARED_SCOPE_VERSION })
    }
    return true
  }
  if (!shared || shared.version !== SHARED_SCOPE_VERSION || wasRejected(org, shared.refreshToken)) return false
  const accounts = String(shared.accountsUrl || '')
  return save(org, {
    refreshToken: shared.refreshToken,
    accountsUrl: isZohoAccountsUrl(accounts) ? accounts : accountsUrlFor(org),
    scope: SCOPE, // only approvals with every scope are shared
    savedAt: new Date().toISOString(),
    fromShared: true,
  })
}

// Why the store isn't connected, for the Connect screen ('' for a store that never connected)
export function connectReason(org) {
  const saved = readSaved(org)
  if (saved && saved.refreshToken && !isConnected(org)) {
    return 'Product Badge now keeps badged products in a "Badges Collection", which needs more permissions. Connect once more and click Accept.'
  }
  return ''
}

// ---------- Connecting a store ----------

let pendingState = null // random value tying Zoho's answer to the Connect click that asked for it

export function authorizeUrl(org) {
  pendingState = crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}${Math.random()}`.replace('.', '')
  return (
    `${accountsUrlFor(org)}/oauth/v2/auth?` +
    new URLSearchParams({
      client_id: CLIENT_ID,
      response_type: 'code',
      access_type: 'offline', // ask for a refresh token
      prompt: 'consent', // always show Accept, so a fresh refresh token is issued
      scope: SCOPE,
      redirect_uri: redirectUri(),
      state: pendingState,
    })
  )
}

export function isExpectedState(state) {
  return !!pendingState && state === pendingState
}

function connectProblem(error) {
  if (error === 'invalid_code') return 'The approval code expired or was already used. Click Connect again.'
  if (error === 'invalid_client') return 'Zoho did not accept the client ID or secret in this build.'
  if (error === 'invalid_redirect_uri') {
    return `Add ${redirectUri()} to Authorized Redirect URIs on the client in the API Console, then connect again.`
  }
  return `Zoho did not return a refresh token (${error}).`
}

// Exchanges the one-time code for this store's refresh token and saves it (here, and shared with the store).
// Returns whether the shared copy was saved: when it wasn't, other devices still ask to connect.
export async function completeConnect(org, code, accountsServer) {
  const step = 'Connecting the store (exchanging the code)'
  const fromZoho = String(accountsServer || '').replace(/\/+$/, '')
  const accounts = isZohoAccountsUrl(fromZoho) ? fromZoho : accountsUrlFor(org)

  const { body, raw } = await zohoRequest(
    {
      url: `${accounts}/oauth/v2/token`,
      method: 'POST',
      url_query: [
        { key: 'grant_type', value: 'authorization_code' },
        { key: 'client_id', value: CLIENT_ID },
        { key: 'client_secret', value: CLIENT_SECRET },
        { key: 'redirect_uri', value: redirectUri() },
        { key: 'code', value: code },
      ],
    },
    step,
  )
  if (!body.refresh_token) {
    throw new ZohoError(step, connectProblem(body.error || 'no refresh_token in the answer'), raw)
  }
  const approval = {
    refreshToken: body.refresh_token,
    accountsUrl: accounts,
    scope: body.scope,
    savedAt: new Date().toISOString(),
  }
  const saved = save(org, approval)
  if (!saved) {
    throw new ZohoError(step, 'This browser blocked saving the approval (site data is turned off for this page).', null)
  }
  pendingState = null
  if (body.access_token) {
    tokens.set(org.organization_id, {
      accessToken: body.access_token,
      expiresAt: Date.now() + (Number(body.expires_in) || 3600) * 1000,
    })
    if (!hasScopes(body.scope || SCOPE)) return false
    return writeSharedApproval({ ...approval, version: SHARED_SCOPE_VERSION })
  }
  return false
}

// Forgets this store's approval (here and in the shared store, so every device asks to connect)
// and asks Zoho to revoke the refresh token (best effort)
export async function disconnect(org) {
  const saved = readSaved(org)
  if (saved && saved.refreshToken) await writeSharedApproval(null)
  forget(org)
  if (!saved || !saved.refreshToken) return
  try {
    await zohoRequest(
      {
        url: `${saved.accountsUrl || accountsUrlFor(org)}/oauth/v2/token/revoke`,
        method: 'POST',
        url_query: [{ key: 'token', value: saved.refreshToken }],
      },
      'Revoking the approval',
    )
  } catch {
    /* already forgotten locally; the token simply stays valid at Zoho until revoked there */
  }
}

// ---------- Access tokens (per organization, in memory and in the saved approval) ----------

const tokens = new Map() // organization_id -> { accessToken, expiresAt }
const renewing = new Map() // organization_id -> promise, so parallel callers share one renewal

// The access token is also kept with the saved approval, so reopening the widget reuses it for its hour.
// Renewing on every open runs into Zoho's limit on refresh-token use (about 10 per 10 minutes),
// which made opening the widget fail now and then.
function storedToken(org) {
  const saved = readSaved(org)
  return saved && saved.accessToken && saved.expiresAt ? { accessToken: saved.accessToken, expiresAt: saved.expiresAt } : null
}

// A valid access token for this store: the cached one, or a new one when it's about to expire (or `force`)
export function getAccessToken(org, { force = false } = {}) {
  const id = org.organization_id
  const cached = tokens.get(id) || storedToken(org)
  if (!force && cached && Date.now() < cached.expiresAt - REFRESH_MARGIN_MS) {
    return Promise.resolve(cached.accessToken)
  }
  if (!renewing.has(id)) {
    renewing.set(
      id,
      renew(org).finally(() => renewing.delete(id)),
    )
  }
  return renewing.get(id)
}

// POST {accounts}/oauth/v2/token?grant_type=refresh_token&...
async function renew(org) {
  const saved = readSaved(org)
  if (!saved || !saved.refreshToken) throw new NotConnectedError()

  const step = 'Getting an access token'
  const { body, raw } = await zohoRequest(
    {
      url: `${saved.accountsUrl || accountsUrlFor(org)}/oauth/v2/token`,
      method: 'POST',
      url_query: [
        { key: 'grant_type', value: 'refresh_token' },
        { key: 'client_id', value: CLIENT_ID },
        { key: 'client_secret', value: CLIENT_SECRET },
        { key: 'refresh_token', value: saved.refreshToken },
      ],
    },
    step,
  )
  if (!body.access_token) {
    // Revoked, replaced or from another client: the saved approval is useless, so ask again
    if (body.error === 'invalid_code' || body.error === 'invalid_token') {
      markRejected(org, saved.refreshToken)
      forget(org)
      throw new NotConnectedError("Zoho no longer accepts this store's approval (it was revoked or replaced). Connect again.")
    }
    const tooMany = /too many|access denied/i.test(`${body.error || ''} ${body.error_description || ''}`)
    throw new ZohoError(
      step,
      tooMany
        ? 'Zoho is limiting token requests for a few minutes (too many in a short time). Wait a minute and click Retry.'
        : body.error ? `Zoho refused to renew the token (${body.error}).` : 'Zoho returned no access token.',
      raw,
    )
  }
  const token = { accessToken: body.access_token, expiresAt: Date.now() + (Number(body.expires_in) || 3600) * 1000 }
  tokens.set(org.organization_id, token)
  const current = readSaved(org)
  if (current && current.refreshToken === saved.refreshToken) save(org, { ...current, ...token })
  return body.access_token
}
