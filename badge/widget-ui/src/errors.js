// One place that decides what kind of problem an error is, so every screen words it the same way and offers
// Retry only where trying again can help.
//
//   network     no answer, or the connection dropped             retry
//   rate-limit  too many calls in a minute, or the daily limit   retry (later)
//   server      Zoho had a problem of its own (5xx)              retry
//   permission  approval missing, revoked or too narrow          connect again
//   setup       the store or this build isn't set up yet         fix the setup, then retry
//   conflict    someone else changed the same products           reload or overwrite
//   validation  Zoho (or the widget) refused the data            change it; retrying sends the same thing
//   unknown     anything else                                    retry

const TITLES = {
  network: 'Connection problem',
  'rate-limit': 'Zoho is busy',
  server: 'Zoho had a problem',
  permission: 'Permission needed',
  setup: 'Setup needed',
  conflict: 'Changed by someone else',
  validation: 'Not accepted',
  unknown: 'Something went wrong',
}

/** Kind of a failed HTTP answer */
export function kindOfAnswer(status, body) {
  const code = Number(body && body.code)
  const message = String((body && (body.message || body.errorMessage || body.error)) || '')
  if (status === 429 || code === 44 || code === 45 || code === 1070 || /too many requests|maximum number of requests|rate limit/i.test(message)) return 'rate-limit'
  if (status === 401 || status === 403 || code === 57 || code === 14 || /scope|not authorized|permission/i.test(message)) return 'permission'
  if (status >= 500) return 'server'
  if (status >= 400 || (Number.isFinite(code) && code !== 0)) return 'validation'
  return 'unknown'
}

/** { kind, title, message, retryable, step, raw } for anything thrown */
export function normalizeError(err) {
  const e = err && typeof err === 'object' ? err : { message: String(err) }
  const message = String(e.message || 'Something went wrong.')
  let kind = e.kind
  if (!kind && e.notConnected) kind = 'permission'
  if (!kind && /did not (answer|respond)|network|failed to fetch|timeout/i.test(message)) kind = 'network'
  if (!kind) kind = 'unknown'
  return {
    kind,
    title: TITLES[kind] || TITLES.unknown,
    message,
    retryable: kind !== 'validation' && kind !== 'conflict' && kind !== 'permission',
    step: e.step,
    raw: e.raw,
  }
}
