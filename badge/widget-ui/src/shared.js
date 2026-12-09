// The store's approval, shared by every admin, browser and device.
//
// After Connect, the refresh token is also kept in Zoho's extension data store (ZFAPPS.store, SDK v1.0).
// Data stored with the default visibility ("Everyone") is shared by every user of the organization, so the
// widget on another device or browser reads it back with ZFAPPS.retrieve and doesn't ask to Connect again.
// Neither call needs a token or an API permission.
//
// Zoho's docs say a stored value can be at most 20 characters, so the value is saved in 20-character pieces:
//   pb_ap_n = number of pieces, pb_ap_0 … pb_ap_{n-1} = the pieces of "<version>:<accounts domain>|<refresh token>"
// (version = which set of permissions the approval has; values saved by older builds have none)
//
// Whoever can open this widget in the store can use this approval (within its scopes); only this
// extension's widgets can read the data.
import { initZoho } from './zoho.js'

const PREFIX = 'pb_ap_'
const COUNT_KEY = `${PREFIX}n`
const PIECE = 20
const TIMEOUT_MS = 8000

function withTimeout(promise, ms) {
  return Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), ms))])
}

function sdk() {
  const z = window.ZFAPPS
  return z && typeof z.store === 'function' && typeof z.retrieve === 'function' ? z : null
}

// retrieve answers { messgage, <key>: value } (sometimes wrapped in { data })
async function get(key) {
  const res = await withTimeout(sdk().retrieve(key), TIMEOUT_MS)
  const box = res && typeof res === 'object' ? (res[key] !== undefined ? res : res.data || res) : res
  const value = box && typeof box === 'object' ? box[key] ?? box.value : box
  return value == null ? '' : String(value)
}

async function put(key, value) {
  await withTimeout(sdk().store(key, { value }), TIMEOUT_MS)
}

// "in" for https://accounts.zoho.in, "com" for https://accounts.zoho.com, …
function domainOf(accountsUrl) {
  const m = String(accountsUrl || '').match(/^https:\/\/accounts\.zoho\.([a-z.]+)$/)
  return m ? m[1] : ''
}

/** The shared approval { refreshToken, accountsUrl, version }, or null (none saved, or Zoho couldn't answer) */
export async function readSharedApproval() {
  try {
    await initZoho()
    if (!sdk()) return null
    const count = parseInt(await get(COUNT_KEY), 10)
    if (!count || count < 1 || count > 20) return null
    const pieces = await Promise.all(Array.from({ length: count }, (_, i) => get(PREFIX + i)))
    let text = pieces.join('')
    const v = text.match(/^(\d+):/)
    if (v) text = text.slice(v[0].length)
    const bar = text.indexOf('|')
    const refreshToken = bar >= 0 ? text.slice(bar + 1) : ''
    if (!/^1000\.[0-9a-f]+\.[0-9a-f]+$/i.test(refreshToken)) return null // incomplete or not ours
    const domain = text.slice(0, bar)
    return { refreshToken, accountsUrl: domain ? `https://accounts.zoho.${domain}` : '', version: v ? Number(v[1]) : 0 }
  } catch {
    return null
  }
}

/** Saves (or, with null, clears) the shared approval. Returns true when Zoho stored it. */
export async function writeSharedApproval(approval) {
  try {
    await initZoho()
    if (!sdk()) return false
    if (!approval) {
      await put(COUNT_KEY, '0')
      return true
    }
    const text = `${approval.version ? `${approval.version}:` : ''}${domainOf(approval.accountsUrl)}|${approval.refreshToken}`
    const pieces = text.match(new RegExp(`.{1,${PIECE}}`, 'g')) || []
    // Pieces first, the count last: a device reading in between still sees the previous complete value
    for (let i = 0; i < pieces.length; i++) await put(PREFIX + i, pieces[i])
    await put(COUNT_KEY, String(pieces.length))
    const back = await readSharedApproval()
    return !!back && back.refreshToken === approval.refreshToken && back.version === (approval.version || 0)
  } catch {
    return false
  }
}
