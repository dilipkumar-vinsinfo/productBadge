import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { applyBadges, isPredefined } from './badges'
import type { BadgeMap, BadgeStore, BadgeStyle, BulkMode, CustomColors, Product } from './types'
import { getOrganization } from './zoho.js'
import {
  authorizeUrl,
  completeConnect,
  connectReason,
  disconnect,
  restoreApproval,
  isExpectedState,
  missingCredentials,
  readPastedApproval,
  redirectUri,
} from './auth.js'
import { defaultStoreUrl, fetchAllProducts, toProduct, toStoreUrl } from './products.js'
import { EMPTY_STORE, loadStore, saveStore, storageUsage, tidyStore, type SyncTimes } from './storage'
import { MOCK_PRODUCTS } from './mock'
import { BadgeEditor } from './components/BadgeEditor'
import { PublishDialog } from './components/PublishDialog'
import { StyleDialog } from './components/StyleDialog'
import { ProductCard } from './components/ProductCard'
import { RefreshIcon, SearchIcon } from './components/icons'

declare const __BUILD_TIME__: string

/** Inside Zoho the widget is framed and has the SDK; opened directly it previews with sample products */
const inZoho = typeof window !== 'undefined' && window.parent !== window && Boolean((window as any).ZFAPPS)

type View = 'starting' | 'connect' | 'waiting' | 'loading' | 'ready' | 'error'
type Editing = { kind: 'single'; productId: string } | { kind: 'bulk' } | null
type Filter = 'all' | 'badged' | 'unbadged'
/** Zoho returns to a hosted callback page (Catalyst) that hands the code back by itself; localhost means pasting by hand */
const hostedCallback = !/^https?:\/\/(localhost|127\.0\.0\.1)([:/]|$)/i.test(redirectUri())

/** Reloads the widget frame, unless it was already reloaded in the last 30 seconds (no reload loops) */
function reloadOnce(): boolean {
  const KEY = 'product-badge:reloaded-at'
  try {
    const last = Number(sessionStorage.getItem(KEY)) || 0
    if (Date.now() - last < 30000) return false
    sessionStorage.setItem(KEY, String(Date.now()))
  } catch {
    return false // can't remember the reload, so don't risk a loop
  }
  window.location.reload()
  return true
}

type SaveState = { kind: 'idle' } | { kind: 'saving' } | { kind: 'saved' } | { kind: 'error'; message: string }
type Problem = { message: string; step?: string; raw?: unknown }

const SAVE_DELAY_MS = 700

function asProblem(err: unknown): Problem {
  if (err && typeof err === 'object' && 'message' in err) {
    const e = err as any
    return { message: String(e.message), step: e.step, raw: e.raw }
  }
  return { message: String(err) }
}

function technicalDetails(p: Problem) {
  let raw: unknown = p.raw
  try {
    raw = typeof raw === 'string' ? raw : JSON.stringify(raw, null, 2)
  } catch {
    raw = String(raw)
  }
  return `Step: ${p.step || 'Starting the widget'}\n\n${String(raw || '(empty answer)').slice(0, 4000)}`
}

function ProblemBox({ problem }: { problem: Problem | null }) {
  if (!problem) return null
  return (
    <div className="space-y-1">
      <p className="whitespace-pre-wrap break-words rounded-md bg-rose-50 px-2 py-1.5 text-[11px] text-rose-700">{problem.message}</p>
      {(problem.step || problem.raw !== undefined) && (
        <details className="text-[11px] text-slate-500">
          <summary className="cursor-pointer">Technical details</summary>
          <pre className="mt-1 max-h-52 overflow-auto whitespace-pre-wrap break-words rounded border border-slate-200 bg-slate-50 p-2 text-[10px]">
            {technicalDetails(problem)}
          </pre>
        </details>
      )}
    </div>
  )
}

function Credit() {
  return (
    <footer
      className="fixed inset-x-0 bottom-0 z-20 flex h-9 items-center justify-center gap-1.5 border-t border-slate-200 bg-white text-xs"
      title={`Build ${__BUILD_TIME__}`}
    >
      <span className="font-medium text-slate-500">Developed By</span>
      <img src="img/Vinsinfo.png" alt="" className="h-4 w-4 object-contain" />
      <span className="font-semibold text-[#1e4a9c]">Vinsinfo</span>
    </footer>
  )
}

export default function App() {
  const [view, setView] = useState<View>('starting')
  const [org, setOrg] = useState<any>(null)
  const [products, setProducts] = useState<Product[]>([])
  const [store, setStore] = useState<BadgeStore>(EMPTY_STORE)
  const [times, setTimes] = useState<SyncTimes>({})
  const [problem, setProblem] = useState<Problem | null>(null)
  const [notice, setNotice] = useState('')
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const [saveState, setSaveState] = useState<SaveState>({ kind: 'idle' })

  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [editing, setEditing] = useState<Editing>(null)
  const [publishing, setPublishing] = useState(false)
  const [styling, setStyling] = useState(false)
  const [toast, setToast] = useState('')

  // Connect flow
  const [authLink, setAuthLink] = useState('')
  const [popupBlocked, setPopupBlocked] = useState(false)
  const [pasted, setPasted] = useState('')
  const [showPaste, setShowPaste] = useState(false)
  const popup = useRef<Window | null>(null)

  // Latest data waiting to be saved (also kept if a save fails, so a reconnect can save it)
  const pending = useRef<{ store: BadgeStore; times: SyncTimes } | null>(null)
  const saveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  // The change being sent right now; once sent, closing the panel no longer needs a warning
  const sending = useRef<{ store: BadgeStore; times: SyncTimes } | null>(null)

  // ---------- Loading ----------

  const loadData = useCallback(async (o: any) => {
    setView('loading')
    setProblem(null)
    setNotice('')
    setSelected(new Set())
    try {
      setStatus('Loading products…')
      const storeUrl = toStoreUrl(o.store_url || o.website) || defaultStoreUrl(o)
      const [list, saved] = await Promise.all([
        fetchAllProducts(o, (n: number) => setStatus(`Loading… ${n} products so far`)),
        loadStore(o),
      ])
      const loaded = list.map((p: any) => toProduct(p, storeUrl, o.organization_id))
      setProducts(loaded)
      // Drops badges of ids that match no card (deleted products, old per-variant badges); saved with the next change
      setStore(tidyStore(saved.store, loaded))
      setTimes(saved.times)
      setSaveState({ kind: 'idle' })
      setStatus('')
      setView('ready')
    } catch (err: any) {
      setStatus('')
      if (err && err.notConnected) {
        setNotice(err.message)
        setView('connect')
      } else {
        setProblem(asProblem(err))
        setView('error')
      }
    }
  }, [])

  const start = useCallback(async () => {
    setProblem(null)
    if (!inZoho) {
      // Preview outside Zoho: sample products, nothing saved
      setProducts(MOCK_PRODUCTS.map((p) => ({ ...p, badges: [] })))
      setView('ready')
      return
    }
    const missing = missingCredentials()
    if (missing.length) {
      setProblem({ message: `Missing ${missing.join(', ')} in widget-ui/.env. Add them and rebuild.` })
      setView('error')
      return
    }
    setStatus('Connecting to Zoho…')
    try {
      const o = await getOrganization().catch((err) => {
        // Zoho sends its handshake once per frame; if it was missed, only a fresh frame gets a new one
        // (what closing and reopening the widget did). Reload this frame once, at most every 30 seconds.
        if (reloadOnce()) {
          setStatus('Connecting to Zoho…')
          return new Promise<never>(() => {})
        }
        throw err
      })
      setOrg(o)
      setStatus('')
      // This browser's copy, or the approval another admin/device saved in Zoho's extension data store
      setStatus("Checking this store's approval…")
      if (await restoreApproval(o)) await loadData(o)
      else {
        setNotice(connectReason(o))
        setView('connect')
      }
    } catch (err) {
      setStatus('')
      setProblem(asProblem(err))
      setView('error')
    }
  }, [loadData])

  useEffect(() => {
    start()
  }, [start])

  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(''), 3500)
    return () => clearTimeout(t)
  }, [toast])

  // ---------- Saving (debounced; every change goes to the custom module record) ----------

  const flushSave = useCallback(async () => {
    const job = pending.current
    if (!job || !inZoho || !org) return
    clearTimeout(saveTimer.current)
    sending.current = job
    setSaveState({ kind: 'saving' })
    try {
      await saveStore(org, job.store, job.times)
      if (pending.current === job) pending.current = null
      setSaveState({ kind: 'saved' })
    } catch (err: any) {
      sending.current = null // not saved: warn on leaving again
      if (err && err.notConnected) {
        setNotice(err.message)
        setView('connect')
        setSaveState({ kind: 'error', message: 'Not saved: connect again to save.' })
      } else {
        setSaveState({ kind: 'error', message: asProblem(err).message })
      }
    }
  }, [org])

  function queueSave(nextStore: BadgeStore, nextTimes: SyncTimes) {
    pending.current = { store: nextStore, times: nextTimes }
    clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(flushSave, SAVE_DELAY_MS)
  }

  // Leaving the page: a change still waiting (the short delay before saving) is sent at once, so the browser's
  // "Changes may not be saved" box only appears when a save actually failed and the change is still unsaved
  const flushRef = useRef(flushSave)
  flushRef.current = flushSave
  useEffect(() => {
    const leave = (e: BeforeUnloadEvent) => {
      const job = pending.current
      if (!job || job === sending.current) return
      if (saveState.kind !== 'error') {
        flushRef.current()
        return
      }
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', leave)
    return () => window.removeEventListener('beforeunload', leave)
  }, [saveState.kind])

  /** Applies a change: shows it, checks it fits in the badge field, and saves it */
  function persist(next: BadgeStore, message: string) {
    const nextTimes = { ...times, changedAt: new Date().toISOString() }
    const usage = storageUsage(next, nextTimes)
    if (usage.used > usage.limit) {
      setToast(`Not enough room to save this (${usage.percent}% of the storage). Remove badges from some products first.`)
      return false
    }
    setStore(next)
    setTimes(nextTimes)
    setToast(message)
    if (inZoho) queueSave(next, nextTimes)
    return true
  }

  function markPublished() {
    const nextTimes = { ...times, publishedAt: new Date().toISOString() }
    setTimes(nextTimes)
    if (inZoho) queueSave(store, nextTimes)
  }

  // ---------- Connect flow ----------

  const finishConnect = useCallback(
    async (code: string, accountsServer: string | null) => {
      if (!org || !code) return
      setBusy(true)
      setProblem(null)
      setStatus('Saving the approval…')
      try {
        const shared = await completeConnect(org, code, accountsServer)
        if (!shared) setToast('Connected in this browser. Other devices will still ask to connect (saving the approval for the store failed).')
        try {
          if (popup.current && !popup.current.closed) popup.current.close()
        } catch {
          /* window already gone */
        }
        setPasted('')
        setStatus('')
        // Changes that couldn't be saved before reconnecting are saved now, instead of reloading over them
        if (pending.current) {
          setView('ready')
          await flushSave()
        } else {
          await loadData(org)
        }
      } catch (err) {
        setStatus('')
        setProblem(asProblem(err))
      } finally {
        setBusy(false)
      }
    },
    [org, loadData, flushSave],
  )

  // The hosted callback page (catalyst-callback/, VITE_ZOHO_REDIRECT_URI) posts Zoho's answer back to this window
  useEffect(() => {
    function onMessage(event: MessageEvent) {
      const data = event.data
      if (!data || data.source !== 'product-badge-oauth' || !isExpectedState(data.state)) return
      if (data.error) {
        setProblem({ message: `Zoho did not approve the connection (${data.error}).` })
        setView('connect')
        return
      }
      finishConnect(data.code, data.accountsServer)
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [finishConnect])

  // Runs straight from the click (no await first), or the browser blocks the window
  function connect() {
    const url = authorizeUrl(org)
    setAuthLink(url)
    setProblem(null)
    setNotice('')
    const win = window.open(url, 'product-badge-zoho', 'width=520,height=700')
    popup.current = win
    setPopupBlocked(!win)
    setView('waiting')
  }

  function usePasted() {
    const { code, accountsServer, error } = readPastedApproval(pasted)
    if (error) return setProblem({ message: `Zoho did not approve the connection (${error}). Click Connect again.` })
    if (!code) return setProblem({ message: 'No code found. Paste the whole address from the Zoho window (it contains "code=").' })
    finishConnect(code, accountsServer)
  }

  async function onDisconnect() {
    if (!window.confirm('Disconnect this store? The badges stay saved; connect again to edit them.')) return
    await disconnect(org)
    setNotice('This store was disconnected. Connect again to load its products.')
    setView('connect')
  }

  // ---------- Products, selection, editing ----------

  const badgesById = useMemo<BadgeMap>(() => {
    const map: BadgeMap = {}
    for (const p of products) map[p.id] = store.badges[p.id] ?? []
    return map
  }, [products, store.badges])

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    return products.filter((p) => {
      const has = badgesById[p.id].length > 0
      if (filter === 'badged' && !has) return false
      if (filter === 'unbadged' && has) return false
      return !q || p.name.toLowerCase().includes(q) || p.sku?.toLowerCase().includes(q)
    })
  }, [products, badgesById, query, filter])

  const usage = useMemo(() => storageUsage(store, times), [store, times])
  const publishSetup = useMemo(() => ({ customTags: store.customTags, defaultTags: store.defaultTags }), [store.customTags, store.defaultTags])
  const allVisibleSelected = visible.length > 0 && visible.every((p) => selected.has(p.id))
  const badgedCount = products.filter((p) => badgesById[p.id].length > 0).length
  const hasAnything = badgedCount > 0 || store.customTags.length > 0
  // The pasted storefront code holds the badges as they were when it was generated
  const codeOutdated = Boolean(times.changedAt && (!times.publishedAt || times.changedAt > times.publishedAt)) && hasAnything

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function toggleAllVisible() {
    setSelected((prev) => {
      const next = new Set(prev)
      if (allVisibleSelected) visible.forEach((p) => next.delete(p.id))
      else visible.forEach((p) => next.add(p.id))
      return next
    })
  }

  function handleSave(chosen: string[], mode: BulkMode, customTags: string[], customColors: CustomColors, defaultTags: string[]) {
    if (!editing) return
    const ids = editing.kind === 'single' ? [editing.productId] : Array.from(selected)
    const tags = Array.from(new Set(customTags.filter((t) => !isPredefined(t))))
    const badges = applyBadges(store.badges, ids, chosen, mode)
    // Products without badges are left out entirely, to keep the stored data small
    for (const id of Object.keys(badges)) if (!badges[id].length) delete badges[id]
    const next: BadgeStore = {
      badges,
      customTags: tags,
      defaultTags: defaultTags.filter((d) => tags.some((t) => t.toLowerCase() === d.toLowerCase())),
      customColors,
      style: store.style,
    }
    const count = ids.length === 1 ? '1 product' : `${ids.length} products`
    if (persist(next, `Badges updated for ${count}.`)) {
      setEditing(null)
      if (editing.kind === 'bulk') setSelected(new Set())
    }
  }

  function handleSaveStyle(style: BadgeStyle) {
    if (persist({ ...store, style }, 'Badge style saved.')) setStyling(false)
  }

  function usageCount(label: string): number {
    const key = label.toLowerCase()
    return products.filter((p) => badgesById[p.id].some((b) => b.toLowerCase() === key)).length
  }

  function handleDeleteCustom(label: string) {
    const key = label.toLowerCase()
    const badges: BadgeMap = {}
    for (const [id, list] of Object.entries(store.badges)) {
      const kept = list.filter((b) => b.toLowerCase() !== key)
      if (kept.length) badges[id] = kept
    }
    const customColors = { ...store.customColors }
    delete customColors[key]
    persist(
      {
        badges,
        customTags: store.customTags.filter((t) => t.toLowerCase() !== key),
        defaultTags: store.defaultTags.filter((t) => t.toLowerCase() !== key),
        customColors,
        style: store.style,
      },
      `Deleted "${label}".`,
    )
  }

  const editingProduct = editing?.kind === 'single' ? products.find((p) => p.id === editing.productId) : undefined
  const currency = (org && org.currency_symbol) || '₹'

  // ---------- Screens ----------

  if (view === 'starting' || view === 'loading') {
    return (
      <div className="flex min-h-screen flex-col bg-white pb-12">
        <p className="p-4 text-sm text-slate-500">{status || 'Loading…'}</p>
        <Credit />
      </div>
    )
  }

  if (view === 'error') {
    return (
      <div className="min-h-screen space-y-3 bg-white p-4 pb-12">
        <ProblemBox problem={problem} />
        <button
          type="button"
          onClick={() => (org ? loadData(org) : start())}
          className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium hover:bg-slate-50"
        >
          Retry
        </button>
        <Credit />
      </div>
    )
  }

  if (view === 'connect' || view === 'waiting') {
    return (
      <div className="min-h-screen space-y-3 bg-white p-4 pb-12 text-slate-800">
        <h1 className="text-sm font-semibold text-slate-900">Product Badges</h1>
        {notice && <p className="rounded-md bg-blue-50 px-2 py-1.5 text-[11px] text-blue-800">{notice}</p>}
        {status && <p className="text-xs text-slate-500">{status}</p>}
        <ProblemBox problem={problem} />

        {view === 'connect' ? (
          <section className="space-y-3">
            <h2 className="text-sm font-semibold">Connect this store</h2>
            <p className="text-xs leading-relaxed text-slate-600">
              Product Badge needs your approval to read this store's products and save its badges. Click Connect, sign in to Zoho as this store's admin if
              asked, and click <b>Accept</b>. You do this once per store in this browser.
            </p>
            <button
              type="button"
              onClick={connect}
              disabled={busy || !org}
              className="w-full rounded-md bg-indigo-600 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
            >
              Connect with Zoho
            </button>
            <p className="text-[11px] text-slate-500" hidden={hostedCallback}>
              Zoho returns to <code className="break-all rounded bg-slate-100 px-1">{redirectUri()}</code>. It must be listed exactly like that under
              Authorized Redirect URIs on the client in the API Console.
            </p>
          </section>
        ) : (
          <section className="space-y-3">
            <h2 className="text-sm font-semibold">Approve in the Zoho window</h2>
            {popupBlocked && (
              <p className="text-xs text-slate-600">
                The browser blocked the Zoho window.{' '}
                <a href={authLink} target="_blank" rel="noreferrer" className="font-semibold text-indigo-600 underline">
                  Open the approval page
                </a>{' '}
                and follow the steps below there.
              </p>
            )}
            {hostedCallback ? (
              <>
                <p className="text-xs leading-relaxed text-slate-600">
                  Sign in as this store's admin if asked, and click <b>Accept</b>. The Zoho window closes by itself and the products load here.
                </p>
                <p className="flex items-center gap-2 text-xs text-slate-500">
                  <span className="h-3 w-3 animate-spin rounded-full border-2 border-indigo-200 border-t-indigo-600" aria-hidden />
                  {status || 'Waiting for your approval…'}
                </p>
              </>
            ) : (
              <ol className="list-decimal space-y-1 pl-4 text-xs leading-relaxed text-slate-600">
                <li>
                  Sign in as this store's admin if asked, and click <b>Accept</b>.
                </li>
                <li>
                  The window then shows <b>"This site can't be reached"</b>. That's expected.
                </li>
                <li>
                  Copy the <b>whole address</b> from that window's address bar (it starts with{' '}
                  <code className="break-all rounded bg-slate-100 px-1">{redirectUri()}</code> and contains <code>code=</code>), paste it below and click{' '}
                  <b>Connect</b>, within 2 minutes.
                </li>
              </ol>
            )}
            {hostedCallback && (
              <button type="button" onClick={() => setShowPaste((v) => !v)} className="block text-[11px] text-slate-500 underline">
                The Zoho window showed a code instead of closing?
              </button>
            )}
            {(!hostedCallback || showPaste) && (
            <form
              className="space-y-1.5"
              onSubmit={(e) => {
                e.preventDefault()
                usePasted()
              }}
            >
              <label htmlFor="pb-code" className="block text-[11px] text-slate-600">
                Address from the Zoho window (or just the code):
              </label>
              <div className="flex gap-1.5">
                <input
                  id="pb-code"
                  value={pasted}
                  onChange={(e) => setPasted(e.target.value)}
                  placeholder={`${redirectUri()}?code=1000.…`}
                  autoComplete="off"
                  className="min-w-0 flex-1 rounded-md border border-slate-300 px-2 py-1.5 text-xs outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
                />
                <button
                  type="submit"
                  disabled={busy || !pasted.trim()}
                  className="rounded-md bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
                >
                  Connect
                </button>
              </div>
            </form>
            )}
            <button type="button" onClick={() => setView('connect')} disabled={busy} className="block text-xs text-slate-500 underline">
              Cancel
            </button>
          </section>
        )}
        <Credit />
      </div>
    )
  }

  // view === 'ready'
  const meterColor = usage.percent >= 90 ? 'bg-rose-500' : usage.percent >= 70 ? 'bg-amber-500' : 'bg-emerald-500'

  return (
    <div className="flex min-h-screen flex-col bg-slate-50 text-slate-800">
      <header className="sticky top-0 z-10 space-y-2 border-b border-slate-200 bg-white px-3 py-3">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-sm font-semibold text-slate-900">Product Badges</h1>
            <p className="text-[11px] text-slate-500">
              {products.length} products · {badgedCount} with badges
            </p>
          </div>
          <div className="flex items-center gap-1">
            <span
              className={`text-[11px] ${saveState.kind === 'error' ? 'text-rose-600' : 'text-slate-400'}`}
              title={saveState.kind === 'error' ? saveState.message : undefined}
            >
              {saveState.kind === 'saving' ? 'Saving…' : saveState.kind === 'saved' ? 'Saved' : saveState.kind === 'error' ? 'Not saved' : ''}
            </span>
            <button
              type="button"
              onClick={() => {
                if (!pending.current || window.confirm('A change is still being saved. Reload anyway?')) inZoho ? loadData(org) : start()
              }}
              className="rounded p-1.5 text-slate-500 hover:bg-slate-100"
              title="Refresh"
              aria-label="Refresh"
            >
              <RefreshIcon />
            </button>
          </div>
        </div>

        {/* Storage meter: the badges live in one custom-module field of 36,000 characters */}
        <div title={`${usage.used.toLocaleString()} of ${usage.limit.toLocaleString()} characters used in the badge field (custom module)`}>
          <div className="h-1.5 overflow-hidden rounded-full bg-slate-100">
            <div className={`h-full ${meterColor}`} style={{ width: `${Math.max(usage.percent, usage.used > 0 ? 1 : 0)}%` }} />
          </div>
          <p className="mt-1 text-[11px] text-slate-500">
            Storage {usage.percent}% used · {usage.productsWithBadges} {usage.productsWithBadges === 1 ? 'product' : 'products'} with badges
          </p>
        </div>

        {!inZoho && (
          <p className="rounded-md bg-amber-50 px-2 py-1.5 text-[11px] text-amber-800">
            Preview mode: sample products, nothing is saved. Open the widget inside Zoho Commerce for real data.
          </p>
        )}
        {saveState.kind === 'error' && (
          <div className="flex items-center gap-2 rounded-md bg-rose-50 px-2 py-1.5 text-[11px] text-rose-800">
            <span className="flex-1 break-words">Couldn't save the last change: {saveState.message}</span>
            <button type="button" onClick={flushSave} className="font-semibold underline">
              Retry
            </button>
          </div>
        )}
        {codeOutdated && (
          <p className="rounded-md bg-amber-50 px-2 py-1.5 text-[11px] text-amber-800">
            Badges are saved, but your storefront still shows the previous ones. Click <b>Publish to storefront</b> and paste the new code.
          </p>
        )}

        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setStyling(true)}
            className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            Badge style
          </button>
          <button
            type="button"
            onClick={() => setPublishing(true)}
            className="flex-1 rounded-md bg-indigo-600 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
          >
            Publish to storefront
          </button>
        </div>

        <div className="relative">
          <SearchIcon className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by name or SKU"
            className="w-full rounded-md border border-slate-300 py-1.5 pl-7 pr-2 text-xs outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
          />
        </div>

        <div className="flex items-center justify-between gap-2">
          <label className="flex items-center gap-1.5 text-xs text-slate-600">
            <input type="checkbox" checked={allVisibleSelected} onChange={toggleAllVisible} className="h-3.5 w-3.5 accent-indigo-600" />
            Select all
          </label>
          <select
            value={filter}
            onChange={(e) => setFilter(e.target.value as Filter)}
            className="rounded-md border border-slate-300 bg-white px-1.5 py-1 text-xs"
            aria-label="Filter products"
          >
            <option value="all">All products</option>
            <option value="badged">With badges</option>
            <option value="unbadged">Without badges</option>
          </select>
        </div>
      </header>

      {/* Bottom space for the fixed credit bar, plus the selection bar when it shows */}
      <main className={`flex-1 p-3 ${selected.size > 0 ? 'pb-28' : 'pb-12'}`}>
        {visible.length === 0 ? (
          <p className="py-8 text-center text-xs text-slate-500">{products.length ? 'No products match.' : 'No products in this store yet.'}</p>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            {visible.map((p) => (
              <ProductCard
                key={p.id}
                product={p}
                badges={badgesById[p.id]}
                colors={store.customColors}
                position={store.style.position}
                currency={currency}
                selected={selected.has(p.id)}
                onToggle={() => toggle(p.id)}
                onEdit={() => setEditing({ kind: 'single', productId: p.id })}
              />
            ))}
          </div>
        )}
        {inZoho && (
          <p className="mt-4 text-center">
            <button type="button" onClick={onDisconnect} className="text-[11px] text-slate-400 underline hover:text-slate-600">
              Disconnect this store
            </button>
          </p>
        )}
      </main>

      <Credit />

      {selected.size > 0 && (
        <div className="fixed inset-x-0 bottom-9 z-10 flex items-center gap-2 border-t border-slate-200 bg-white px-3 py-2.5 shadow-[0_-2px_8px_rgba(0,0,0,0.05)]">
          <span className="flex-1 text-xs font-medium text-slate-700">{selected.size} selected</span>
          <button type="button" onClick={() => setSelected(new Set())} className="rounded-md px-2.5 py-1.5 text-xs text-slate-600 hover:bg-slate-100">
            Clear
          </button>
          <button
            type="button"
            onClick={() => setEditing({ kind: 'bulk' })}
            className="rounded-md bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
          >
            Assign badges
          </button>
        </div>
      )}

      {toast && <div className="fixed inset-x-3 bottom-24 z-30 rounded-md bg-slate-900 px-3 py-2 text-center text-xs text-white shadow-lg">{toast}</div>}

      {publishing && (
        <PublishDialog
          badges={badgesById}
          colors={store.customColors}
          style={store.style}
          setup={publishSetup}
          onCopied={markPublished}
          onClose={() => setPublishing(false)}
        />
      )}

      {styling && <StyleDialog initial={store.style} onCancel={() => setStyling(false)} onSave={handleSaveStyle} />}

      {editing && (
        <BadgeEditor
          kind={editing.kind}
          title={editing.kind === 'single' ? 'Edit badges' : 'Assign badges'}
          subtitle={editing.kind === 'single' ? editingProduct?.name ?? '' : `${selected.size} selected products`}
          initial={editing.kind === 'single' ? badgesById[editing.productId] ?? [] : []}
          customTags={store.customTags}
          defaultTags={store.defaultTags}
          customColors={store.customColors}
          saving={false}
          usageCount={usageCount}
          onCancel={() => setEditing(null)}
          onSave={handleSave}
          onDeleteCustom={handleDeleteCustom}
        />
      )}
    </div>
  )
}
