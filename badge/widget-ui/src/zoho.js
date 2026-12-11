// Promise helpers around Zoho's widget SDK (window.ZFAPPS, loaded by widget.html).

const INIT_TIMEOUT_MS = 6000
const REQUEST_TIMEOUT_MS = 30000

let sdkInit = null // ZFAPPS.extension.init() is called once: Zoho registers the widget only once
let initPromise = null

// An error that remembers which step failed and Zoho's raw answer, for the "Technical details" panel
export class ZohoError extends Error {
  constructor(step, message, raw) {
    super(message)
    this.step = step
    this.raw = raw
  }
}

function withTimeout(promise, ms, message) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(message)), ms)),
  ])
}

// Resolves once the page has fully loaded. Zoho's own widget template calls init() from
// window.onload, so we wait for the same point (the React bundle runs earlier than that).
function pageLoaded() {
  if (document.readyState === 'complete') return Promise.resolve()
  return new Promise((resolve) => window.addEventListener('load', resolve, { once: true }))
}

// Connects the widget to Zoho once; every later call reuses the same connection.
// Outside Zoho (e.g. opened directly in a browser tab) init never answers, so it times out.
export function initZoho() {
  if (!window.ZFAPPS) {
    return Promise.reject(new Error("Zoho's widget SDK didn't load."))
  }
  if (!initPromise) {
    // Normally already started by public/zf-init.js, the moment the SDK loaded (Zoho sends its handshake
    // only once, as the frame loads). Called here only if that script didn't run.
    sdkInit ||= window.__pbZohoInit || pageLoaded().then(() => window.ZFAPPS.extension.init())
    initPromise = withTimeout(sdkInit, INIT_TIMEOUT_MS, 'Zoho did not respond. Open this widget inside Zoho Commerce.').catch(
      (err) => {
        // A missed handshake never comes again in this frame: the caller reloads the frame (see App.tsx)
        initPromise = null
        throw err
      },
    )
  }
  return initPromise
}

// The store the widget is open in: organization_id, name, api_root_endpoint, store_url, ...
export async function getOrganization() {
  await initZoho()
  const res = await window.ZFAPPS.get('organization')
  if (!res || !res.organization) throw new Error('Zoho returned no organization.')
  return res.organization
}

// ZFAPPS.request answers { code, data: { status_code, header, body } }; body is usually a JSON string
function readResponse(res) {
  const d = res && res.data !== undefined ? res.data : res
  const status = Number(d && (d.status_code || d.statusCode)) || 0
  let body = d && d.body !== undefined ? d.body : d
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body)
    } catch {
      /* not JSON: keep the text */
    }
  }
  return { status, body: body || {} }
}


// ---------- Request limit ----------
// Zoho allows a store 100 API calls a minute (API docs, "API Call Limit"); going over makes Zoho refuse calls for a
// while. The widget counts its calls in a rolling minute and keeps under that:
// - The count is kept in localStorage, so a refresh (or a second tab) doesn't start again from zero while Zoho still
//   counts the calls of the last minute. That was what made "Loading products…" wait after a refresh.
// - Reading badges is background work with its own, smaller share, so the product list, saving and token calls
//   always have room and don't wait behind it.
// A call Zoho still refuses as "too many" waits a little and is tried again.

const CALLS_PER_MINUTE = 90 // all calls together, under Zoho's 100
const BACKGROUND_PER_MINUTE = 78 // badge reading; the other 12 are kept free for the product list, saves and tokens
const MINUTE_MS = 60000
const THROTTLE_PAUSE_MS = 20000 // after Zoho says "too many": wait, then try again (its minute keeps rolling)
const THROTTLE_RETRIES = 4
const CALLS_KEY = 'product-badge:zoho-calls'

let memory = { s: [], b: [], p: 0 } // used when localStorage isn't available
let waitListener = null

/** Tells the screen when calls are held back: (seconds left, 'pace' | 'zoho'), or 0 when they flow again */
export function onRequestWait(listener) {
  waitListener = listener
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function readCalls() {
  let data = memory
  try {
    const text = localStorage.getItem(CALLS_KEY)
    if (text) data = JSON.parse(text)
  } catch {
    /* blocked storage: keep the in-memory count */
  }
  const now = Date.now()
  const recent = (list) => (Array.isArray(list) ? list.filter((t) => Number.isFinite(t) && now - t < MINUTE_MS && t <= now + 1000) : [])
  return { s: recent(data.s).sort((a, b) => a - b), b: recent(data.b).sort((a, b) => a - b), p: Number(data.p) || 0 }
}

function writeCalls(data) {
  memory = data
  try {
    localStorage.setItem(CALLS_KEY, JSON.stringify(data))
  } catch {
    /* blocked storage: the in-memory count still works */
  }
}

/** Waits until this call fits in the minute; background calls also stay within their own share */
async function takeTurn(background) {
  let waited = false
  for (;;) {
    const now = Date.now()
    const calls = readCalls()
    const allFull = calls.s.length >= CALLS_PER_MINUTE ? calls.s[calls.s.length - CALLS_PER_MINUTE] + MINUTE_MS - now : 0
    const shareFull = background && calls.b.length >= BACKGROUND_PER_MINUTE ? calls.b[calls.b.length - BACKGROUND_PER_MINUTE] + MINUTE_MS - now : 0
    const refused = calls.p - now
    const wait = Math.max(refused, allFull, shareFull)
    if (wait <= 0) {
      calls.s.push(now)
      if (background) calls.b.push(now)
      writeCalls(calls)
      if (waited && waitListener) waitListener(0)
      return
    }
    waited = true
    if (waitListener) waitListener(Math.ceil(wait / 1000), refused > 0 && refused >= Math.max(allFull, shareFull) ? 'zoho' : 'pace')
    await sleep(Math.min(wait, 1000))
  }
}

function pauseAfterRefusal() {
  const calls = readCalls()
  calls.p = Math.max(calls.p, Date.now() + THROTTLE_PAUSE_MS)
  writeCalls(calls)
}

function isThrottled(status, body) {
  const message = String((body && (body.message || body.errorMessage || body.error)) || '')
  const code = Number(body && body.code)
  // 44: per-minute limit · 45: call rate limit · 1070: too many calls in progress at once
  return status === 429 || code === 44 || code === 45 || code === 1070 ||/maximum number of requests|too many requests|rate limit|blocked for some time/i.test(message)
}

// Makes an HTTP call through Zoho's servers (not the browser), so CORS doesn't apply.
// No connection is used: the caller passes its own headers (e.g. Authorization).
// The target domain must be listed in plugin-manifest.json -> whiteListedDomains.
// `background: true` for work that may wait (reading badges); everything else goes first.
export async function zohoRequest(options, step, { background = false } = {}) {
  await initZoho()
  for (let attempt = 0; ; attempt++) {
    await takeTurn(background)
    let res
    try {
      res = await withTimeout(
        window.ZFAPPS.request(options),
        REQUEST_TIMEOUT_MS,
        `Zoho did not answer within ${REQUEST_TIMEOUT_MS / 1000} seconds.`,
      )
    } catch (err) {
      const text = JSON.stringify(err || '')
      const message = /whitelist|domain/i.test(text)
        ? `Zoho blocked the request to ${new URL(options.url).origin}. Add it to whiteListedDomains in plugin-manifest.json.`
        : (err && err.message) || 'Zoho could not make the request.'
      throw new ZohoError(step, message, err)
    }
    const answer = { ...readResponse(res), raw: res }
    if (!isThrottled(answer.status, answer.body)) return answer
    if (attempt >= THROTTLE_RETRIES) {
      throw new ZohoError(
        step,
        'Zoho is holding back calls from this store for a short while (too many in a minute). Wait a minute or two, then click Retry.',
        res,
      )
    }
    pauseAfterRefusal()
  }
}
