// Promise helpers around Zoho's widget SDK (window.ZFAPPS, loaded by widget.html).

const INIT_TIMEOUT_MS = 6000
const REQUEST_TIMEOUT_MS = 30000

let sdkInit = null // ZFAPPS.extension.init() is called once: Zoho registers the widget only once
let initPromise = null

// An error that remembers which step failed and Zoho's raw answer, for the "Technical details" panel
export class ZohoError extends Error {
  constructor(step, message, raw, kind) {
    super(message)
    this.kind = kind // see errors.js; undefined = worked out from the message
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
// After Zoho says "too many": every tab waits, a little longer each time it is refused again (its minute keeps rolling)
const THROTTLE_PAUSES_MS = [10000, 20000, 40000, 60000]
// Temporary failures (no answer, gateway errors): tried again after about 1, 2 and 4 seconds
const TEMPORARY_PAUSES_MS = [1000, 2000, 4000]
const TEMPORARY_STATUS = [502, 503, 504]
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

/**
 * Reads and updates the shared count as one step, so two tabs can't both take the last free place. Uses the browser's
 * Web Locks (shared by every tab of the widget); where they aren't available the count is still shared, just not locked.
 */
async function withCount(fn) {
  const locks = typeof navigator !== 'undefined' && navigator.locks
  if (locks) {
    let ran = false
    try {
      return await locks.request(CALLS_KEY, async () => {
        ran = true
        return fn()
      })
    } catch (err) {
      if (ran) throw err // fn itself failed; otherwise locks are blocked in this frame
    }
  }
  return fn()
}

/** Waits until this call fits in the minute; background calls also stay within their own share */
async function takeTurn(background) {
  let waited = false
  for (;;) {
    const { wait, byZoho } = await withCount(() => tryTurn(background))
    if (wait <= 0) {
      if (waited && waitListener) waitListener(0)
      return
    }
    waited = true
    if (waitListener) waitListener(Math.ceil(wait / 1000), byZoho ? 'zoho' : 'pace')
    await sleep(Math.min(wait, 1000))
  }
}

/** Counts this call when there is room now ({ wait: 0 }), or says how long until there is */
function tryTurn(background) {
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
    return { wait: 0, byZoho: false }
  }
  return { wait, byZoho: refused > 0 && refused >= Math.max(allFull, shareFull) }
}

function pauseAfterRefusal(ms) {
  return withCount(() => {
    const calls = readCalls()
    calls.p = Math.max(calls.p, Date.now() + ms)
    writeCalls(calls)
  })
}

/** The plan's daily allowance is used up: waiting a few seconds doesn't help, so it isn't retried */
function isDailyLimit(body) {
  return /per day|daily|24 hours/i.test(String((body && (body.message || body.errorMessage)) || ''))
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
// Tried again by itself: calls Zoho refused as too many, and temporary failures (no answer, 502/503/504) of calls that
// can safely be sent twice (GET, PUT and DELETE; a POST could create something twice). Every other error is final.
export async function zohoRequest(options, step, { background = false } = {}) {
  await initZoho()
  const repeatable = options.method !== 'POST'
  let refusals = 0
  let failures = 0
  const canRetry = () => repeatable && failures < TEMPORARY_PAUSES_MS.length
  // The wait varies a little, so tabs that failed together don't all come back together
  const backOff = () => sleep(TEMPORARY_PAUSES_MS[failures++] * (0.8 + Math.random() * 0.4))
  for (;;) {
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
      const blocked = /whitelist|domain/i.test(text)
      // Refused with a status of its own (e.g. 400): final. No answer for 30 seconds: one more try, not three
      const status = Number(err && (err.status_code || err.status || (err.data && err.data.status_code))) || 0
      const temporary = !blocked && (!status || TEMPORARY_STATUS.includes(status))
      const timedOut = /did not answer/.test(String(err && err.message))
      if (temporary && canRetry() && !(timedOut && failures > 0)) {
        await backOff()
        continue
      }
      const message = blocked
        ? `Zoho blocked the request to ${new URL(options.url).origin}. Add it to whiteListedDomains in plugin-manifest.json.`
        : (err && err.message) || 'Zoho could not make the request.'
      throw new ZohoError(step, message, err, blocked ? 'setup' : 'network')
    }
    const answer = { ...readResponse(res), raw: res }
    if (TEMPORARY_STATUS.includes(answer.status) && canRetry()) {
      await backOff()
      continue
    }
    if (!isThrottled(answer.status, answer.body)) return answer
    if (isDailyLimit(answer.body)) {
      throw new ZohoError(step, "This store has used up Zoho's API calls for today. Try again after the daily limit resets.", res, 'rate-limit')
    }
    if (refusals >= THROTTLE_PAUSES_MS.length) {
      throw new ZohoError(
        step,
        'Zoho is holding back calls from this store for a short while (too many in a minute). Wait a minute or two, then click Retry.',
        res,
        'rate-limit',
      )
    }
    await pauseAfterRefusal(THROTTLE_PAUSES_MS[refusals++])
  }
}
