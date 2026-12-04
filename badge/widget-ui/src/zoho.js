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

// Makes an HTTP call through Zoho's servers (not the browser), so CORS doesn't apply.
// No connection is used: the caller passes its own headers (e.g. Authorization).
// The target domain must be listed in plugin-manifest.json -> whiteListedDomains.
export async function zohoRequest(options, step) {
  await initZoho()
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
  return { ...readResponse(res), raw: res }
}
