import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { MAX_BADGED_PRODUCTS, MAX_BADGES_PER_PRODUCT, applyBadges, checkBadgeList, isPredefined, previewBadges, setupHash } from './badges'
import { normalizeError } from './errors.js'
import type { BadgeMap, BadgeStore, BadgeStyle, BulkMode, CustomColors, Product } from './types'
import { getOrganization, onRequestWait } from './zoho.js'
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
import { EMPTY_STORE, FIELD_HELP, loadStore, saveStore, tidyStore, type LoadIssues, type SyncTimes } from './storage'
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

type SaveState =
  | { kind: 'idle' }
  | { kind: 'saving'; progress?: string }
  | { kind: 'saved' }
  | { kind: 'error'; message: string; problem?: Problem }
/** An error as errors.js describes it: its kind, a title, and whether trying again can help */
type Problem = { kind?: string; title?: string; message: string; retryable?: boolean; step?: string; raw?: unknown }

const SAVE_DELAY_MS = 700
/** Product cards per page */
const PAGE_SIZE = 20
const NO_SETUP = { customTags: [], defaultTags: [] }

const asProblem = (err: unknown): Problem => normalizeError(err)

/** The storefront code the admin copied last: which badges it held, and when. Kept so closing the panel doesn't lose it */
type Copied = { hash: string; at: string }
const copiedKey = (org: any) => `product-badge:copied:${org ? org.organization_id : 'preview'}`

function readCopied(org: any): Copied | null {
  try {
    const data = JSON.parse(localStorage.getItem(copiedKey(org)) || 'null')
    return data && typeof data.hash === 'string' && typeof data.at === 'string' ? data : null
  } catch {
    return null
  }
}

function saveCopied(org: any, copied: Copied) {
  try {
    localStorage.setItem(copiedKey(org), JSON.stringify(copied))
  } catch {
    /* site data blocked: remembered until the widget closes */
  }
}

const plural = (n: number, one = 'product', many = 'products') => `${n} ${n === 1 ? one : many}`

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
    <div className="space-y-1" role="alert">
      {problem.title && <p className="text-xs font-semibold text-slate-900">{problem.title}</p>}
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

/** Grey cards in place of the products while they load */
function Skeleton() {
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] gap-2" aria-hidden>
      {Array.from({ length: 6 }, (_, i) => (
        <div key={i} className="overflow-hidden rounded-lg border border-slate-200 bg-white motion-safe:animate-pulse">
          <div className="aspect-square bg-slate-200" />
          <div className="space-y-1.5 p-2">
            <div className="h-2.5 w-4/5 rounded bg-slate-200" />
            <div className="h-2.5 w-2/5 rounded bg-slate-200" />
          </div>
        </div>
      ))}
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
  // Seconds until Zoho calls flow again (held back to stay under Zoho's per-minute limit); 0 when not waiting
  const [waitSeconds, setWaitSeconds] = useState(0)
  // 'zoho': Zoho itself refused a call as too many (e.g. calls from a moment ago); 'pace': the widget is spacing calls
  const [waitReason, setWaitReason] = useState<'pace' | 'zoho'>('pace')
  useEffect(() => {
    onRequestWait((seconds: number, reason?: 'pace' | 'zoho') => {
      setWaitSeconds(seconds)
      if (reason) setWaitReason(reason)
    })
    return () => onRequestWait(null)
  }, [])
  // Shown to the user while calls are held back: no counts or seconds, just that it is still working.
  const waitNote = waitSeconds <= 0 ? '' : 'Still loading, this may take a moment…'

  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [editing, setEditing] = useState<Editing>(null)
  const [publishing, setPublishing] = useState(false)
  const [styling, setStyling] = useState(false)
  const [toast, setToast] = useState('')
  const [page, setPage] = useState(0)
  // Badges of the products in the Badges Collection are read after the cards show; null once all are read
  const [reading, setReading] = useState<{ done: number; total: number } | null>(null)
  // While reading: false until the collection is read; then `unread` holds the products not read yet.
  // Every other product can already be edited.
  const [membersKnown, setMembersKnown] = useState(false)
  const [unread, setUnread] = useState<Set<string>>(new Set())
  // The products loaded but their badges couldn't be read; the products stay on screen, for viewing
  const [badgeProblem, setBadgeProblem] = useState<Problem | null>(null)
  // Only part of the products could be loaded
  const [partial, setPartial] = useState<Problem | null>(null)
  const [issues, setIssues] = useState<LoadIssues | null>(null)
  const [copied, setCopied] = useState<Copied | null>(null)
  // Number of the latest load, so an older one that is still running doesn't overwrite it
  const loadSeq = useRef(0)
  // Products on the page being viewed: their badges are read first
  const pageIds = useRef<string[]>([])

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
  const running = useRef<Promise<void>>(Promise.resolve())
  // Shown once the change is really saved, not when it is made
  const doneMessage = useRef('')

  // ---------- Loading ----------

  const loadData = useCallback(async (o: any) => {
    const seq = ++loadSeq.current
    const current = () => seq === loadSeq.current
    setView('loading')
    setProblem(null)
    setNotice('')
    setSelected(new Set())
    setReading(null)
    setMembersKnown(false)
    setUnread(new Set())
    setBadgeProblem(null)
    setPartial(null)
    setIssues(null)
    setCopied(readCopied(o))
    let shown = false
    try {
      // 1. Every product (GET /products, 200 per call): the cards show straight away
      setStatus('Loading products…')
      const storeUrl = toStoreUrl(o.store_url || o.website) || defaultStoreUrl(o)
      const result = await fetchAllProducts(
        o,
        (n: number) => current() && setStatus(`Loading… ${n} products so far`),
        () => !current(),
      )
      if (!result || !current()) return
      const list = result.products
      if (result.problem) setPartial(asProblem(result.problem))
      const loaded = list.map((p: any) => toProduct(p, storeUrl, o.organization_id, o))
      setProducts(loaded)
      setStore(EMPTY_STORE)
      setTimes({})
      setSaveState({ kind: 'idle' })
      setPage(0)
      setStatus('')
      setReading({ done: 0, total: 0 })
      setView('ready')
      shown = true

      // 2. Badges: only the products in the Badges Collection are read, the page being viewed first
      const saved = await loadStore(o, list, {
        onMembers: (ids: string[]) => {
          if (!current()) return
          setUnread(new Set(ids))
          setMembersKnown(true)
        },
        onBadges: (id: string, badges: string[], colors: CustomColors) => {
          if (!current()) return
          if (badges.length) {
            setStore((prev) => ({ ...prev, badges: { ...prev.badges, [id]: badges }, customColors: { ...prev.customColors, ...colors } }))
          }
          setUnread((prev) => {
            const next = new Set(prev)
            next.delete(id)
            return next
          })
        },
        onProgress: (done: number, total: number) => {
          if (current()) setReading({ done, total })
        },
        priority: () => pageIds.current,
      })
      if (!current()) return
      // The badges shown are already the read ones plus any edits made while reading; the saved style is added now.
      // Drops badges of ids that match no card (deleted products, old per-variant badges); saved with the next change
      setStore((prev) => tidyStore({ ...saved.store, badges: prev.badges }, loaded))
      setTimes((prev) => ({
        changedAt: [prev.changedAt, saved.times.changedAt].filter(Boolean).sort().pop(),
        publishedAt: saved.times.publishedAt ?? prev.publishedAt,
        publishedHash: saved.times.publishedHash ?? prev.publishedHash,
        settingsAt: saved.times.settingsAt ?? prev.settingsAt,
      }))
      setIssues(saved.issues)
      setUnread(new Set())
      setReading(null)
    } catch (err: any) {
      if (!current() || (err && err.stale)) return
      setReading(null)
      setUnread(new Set())
      setStatus('')
      if (err && err.notConnected) {
        setNotice(err.message)
        setView('connect')
      } else if (shown) {
        setBadgeProblem(asProblem(err))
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
      setProblem({ kind: 'setup', title: 'Setup needed', message: `Missing ${missing.join(', ')} in widget-ui/.env. Add them and rebuild.` })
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
    return () => {
      loadSeq.current++ // closed: a load still running stops at its next step
    }
  }, [start])

  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(''), 3500)
    return () => clearTimeout(t)
  }, [toast])

  // ---------- Saving (debounced; each changed product's badge field; settings go on one product) ----------

  const runSave = useCallback(async (overwrite: boolean) => {
    const job = pending.current
    if (!job || !inZoho || !org) return
    clearTimeout(saveTimer.current)
    sending.current = job
    setSaveState({ kind: 'saving' })
    try {
      await saveStore(
        org,
        job.store,
        job.times,
        (done: number, total: number) => setSaveState({ kind: 'saving', progress: total > 1 ? `${done}/${total}` : undefined }),
        overwrite,
      )
      if (pending.current === job) pending.current = null
      setSaveState({ kind: 'saved' })
      const message = doneMessage.current
      doneMessage.current = ''
      if (message) setToast(message)
    } catch (err: any) {
      sending.current = null // not saved: warn on leaving again
      if (err && err.notConnected) {
        setNotice(err.message)
        setView('connect')
        setSaveState({ kind: 'error', message: 'Not saved: connect again to save.' })
      } else {
        const problem = asProblem(err)
        setSaveState({ kind: 'error', message: problem.message, problem })
      }
    }
  }, [org])

  // One save at a time: a change made while another is being sent waits for it, then sends the latest state
  const flushSave = useCallback(
    (overwrite = false) => {
      const next = running.current.then(() => runSave(overwrite))
      running.current = next
      return next
    },
    [runSave],
  )

  function queueSave(nextStore: BadgeStore, nextTimes: SyncTimes) {
    pending.current = { store: nextStore, times: nextTimes }
    clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(() => flushSave(), SAVE_DELAY_MS)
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

  /** Applies a change: shows it and saves it */
  function persist(next: BadgeStore, message: string, settingsChanged = false) {
    const nextTimes = { ...times, changedAt: new Date().toISOString(), ...(settingsChanged ? { settingsAt: Date.now() } : {}) }
    setStore(next)
    setTimes(nextTimes)
    if (inZoho) {
      doneMessage.current = message
      queueSave(next, nextTimes)
    } else setToast(message)
    return true
  }

  function markCopied() {
    const next = { hash: currentHash, at: new Date().toISOString() }
    setCopied(next)
    saveCopied(org, next)
  }

  /** The admin says the copied code is live. Only then is it recorded as published */
  function markPublished() {
    if (!copied) return
    // The fingerprint of what was published is saved with the settings (badge edits then need no settings write)
    const nextTimes = { ...times, publishedAt: new Date().toISOString(), publishedHash: copied.hash, settingsAt: Date.now() }
    setTimes(nextTimes)
    if (inZoho) {
      doneMessage.current = 'Marked as published.'
      queueSave(store, nextTimes)
    } else setToast('Marked as published.')
  }

  /** Drops the change that couldn't be saved and shows what the store holds now */
  function reloadLatest() {
    clearTimeout(saveTimer.current)
    pending.current = null
    sending.current = null
    loadData(org)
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

  // Pages of cards; a new search or filter starts again at the first page
  useEffect(() => setPage(0), [query, filter])
  const pageCount = Math.max(1, Math.ceil(visible.length / PAGE_SIZE))
  const currentPage = Math.min(page, pageCount - 1)
  const paged = visible.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE)
  pageIds.current = paged.map((p) => p.id)

  const allVisibleSelected = visible.length > 0 && visible.every((p) => selected.has(p.id))
  const badgedCount = products.filter((p) => badgesById[p.id].length > 0).length
  // Including the products in the Badges Collection that aren't read yet
  const badgedTotal = badgedCount + unread.size
  const hasAnything = badgedCount > 0
  // Why badges can't be edited now ('' = they can). Saving with only part of the store known could drop badges
  const locked = reading
    ? 'Badges are still loading'
    : partial
      ? 'Not all products could be loaded'
      : badgeProblem
        ? "The saved badges couldn't be loaded"
        : issues?.field === 'wrong-type'
          ? "The badge field isn't a text field"
          : ''
  // The pasted storefront code holds the badges as they were when it was generated
  const currentHash = useMemo(() => setupHash(badgesById, store.style, store.customColors), [badgesById, store.style, store.customColors])
  // Each product's variant ids, for the storefront code (some themes show variant pictures)
  const variantsById = useMemo(() => {
    const out: Record<string, string[]> = {}
    for (const p of products) if (p.variantIds && p.variantIds.length) out[p.id] = p.variantIds
    return out
  }, [products])
  // Custom badges used on any product, offered in the editor for reuse
  const customBadges = useMemo(() => {
    const out: string[] = []
    for (const list of Object.values(badgesById)) {
      for (const b of list) if (!isPredefined(b) && !out.some((x) => x.toLowerCase() === b.toLowerCase())) out.push(b)
    }
    return out.sort((a, b) => a.localeCompare(b))
  }, [badgesById])
  // Published since this build: compare fingerprints. Earlier publishes have no fingerprint: compare times.
  // With every badge removed, a published storefront still shows the old ones until the new code is pasted
  const codeOutdated =
    !locked &&
    (hasAnything || Boolean(times.publishedHash)) &&
    (times.publishedHash
      ? currentHash !== times.publishedHash
      : Boolean(times.changedAt && (!times.publishedAt || times.changedAt > times.publishedAt)))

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

  /** Editing waits until every badge is read, so counts, the 100 limit and the collection are right */
  function openEditor(next: Editing) {
    if (!locked) setEditing(next)
  }

  /** Products whose badges look different with these colours */
  function recolored(badges: BadgeMap, colors: CustomColors) {
    const changed = Object.keys(colors).filter((k) => store.customColors[k] && store.customColors[k] !== colors[k])
    return changed.length ? Object.keys(badges).filter((id) => badges[id].some((b) => changed.includes(b.toLowerCase()))).length : 0
  }

  /** What a bulk edit would do, or why it can't be done */
  function previewSave(chosen: string[], mode: BulkMode, colors: CustomColors) {
    const ids = Array.from(selected)
    const badges = applyBadges(store.badges, ids, chosen, mode)
    const plan = { ...previewBadges(store.badges, badges, ids), recolored: recolored(badges, colors) }
    if (!plan.changed && !plan.recolored) return 'Nothing to change: the selected products already match.'
    return overLimit(badges) || plan
  }

  /** The store-wide limit; a change that lowers the number is always allowed */
  function overLimit(badges: BadgeMap) {
    const after = Object.values(badges).filter((l) => l.length).length + unread.size
    if (after <= MAX_BADGED_PRODUCTS || after <= badgedTotal) return ''
    return `Only ${MAX_BADGED_PRODUCTS} products can have badges. This would make ${after} (${badgedTotal} have badges now). Remove badges from other products first, or choose fewer products.`
  }

  function handleSave(chosen: string[], mode: BulkMode, colors: CustomColors): string | void {
    if (!editing) return
    if (locked) return `${locked}. Try again once everything is loaded.`
    const invalid = mode === 'remove' ? '' : checkBadgeList(chosen)
    if (invalid) return invalid
    const ids = editing.kind === 'single' ? [editing.productId] : Array.from(selected)
    const badges = applyBadges(store.badges, ids, chosen, mode)
    const { changed } = previewBadges(store.badges, badges, ids)
    // Products without badges are left out entirely (they leave the Badges Collection when saved)
    for (const id of Object.keys(badges)) if (!badges[id].length) delete badges[id]
    const tooMany = overLimit(badges)
    if (tooMany) return tooMany
    // Custom badge colours are saved on every product that has the badge (a changed colour updates them all)
    const next: BadgeStore = { badges, customTags: [], defaultTags: [], customColors: { ...store.customColors, ...colors }, style: store.style }
    const same = ids.length - changed
    const summary = `Badges updated on ${plural(changed)}.${ids.length > 1 && same ? ` ${plural(same)} already matched.` : ''}`
    if (persist(next, changed ? summary : 'Badge colours updated.')) {
      setEditing(null)
      if (editing.kind === 'bulk') setSelected(new Set())
    }
  }

  function handleSaveStyle(style: BadgeStyle) {
    if (persist({ ...store, style }, 'Badge style saved.', true)) setStyling(false)
  }

  const pager =
    pageCount > 1 ? (
      <nav className="flex items-center justify-between gap-2 text-xs text-slate-600" aria-label="Pages">
        <button
          type="button"
          onClick={() => setPage(currentPage - 1)}
          disabled={currentPage === 0}
          className="rounded-md border border-slate-300 bg-white px-3 py-2 hover:bg-slate-50 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500"
        >
          Previous
        </button>
        <span>
          Page {currentPage + 1} of {pageCount}
        </span>
        <button
          type="button"
          onClick={() => setPage(currentPage + 1)}
          disabled={currentPage >= pageCount - 1}
          className="rounded-md border border-slate-300 bg-white px-3 py-2 hover:bg-slate-50 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500"
        >
          Next
        </button>
      </nav>
    ) : null

  const editingProduct = editing?.kind === 'single' ? products.find((p) => p.id === editing.productId) : undefined
  const currency = (org && org.currency_symbol) || '₹'

  // ---------- Screens ----------

  if (view === 'starting' || view === 'loading') {
    return (
      <div className="flex min-h-screen flex-col bg-white pb-12">
        <div role="status" className="px-3 py-4">
          <p className="flex items-center gap-2 text-sm text-slate-600">
            <span className="h-3 w-3 shrink-0 animate-spin rounded-full border-2 border-indigo-200 border-t-indigo-600" aria-hidden />
            {status || 'Loading…'}
          </p>
          {waitNote && <p className="mt-1 text-xs text-amber-700">{waitNote}</p>}
        </div>
        {view === 'loading' && (
          <div className="px-3">
            <Skeleton />
          </div>
        )}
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
        <h1 className="text-sm font-semibold text-slate-900">BadgeCraft</h1>
        {notice && <p className="rounded-md bg-blue-50 px-2 py-1.5 text-[11px] text-blue-800">{notice}</p>}
        {status && <p className="text-xs text-slate-500">{status}</p>}
        <ProblemBox problem={problem} />

        {view === 'connect' ? (
          <section className="space-y-3">
            <h2 className="text-sm font-semibold">Connect this store</h2>
            <p className="text-xs leading-relaxed text-slate-600">
              BadgeCraft needs your approval to read this store's products and save its badges. Click Connect, sign in to Zoho as this store's admin if
              asked, and click <b>Accept</b>. You do this once per store in this browser.
            </p>
            <button
              type="button"
              onClick={connect}
              disabled={busy || !org}
              className="w-full rounded-md bg-indigo-600 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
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
                  className="rounded-md bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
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
  return (
    <div className="flex min-h-screen flex-col bg-slate-50 text-slate-800">
      <header className="sticky top-0 z-10 space-y-2 border-b border-slate-200 bg-white px-3 py-3">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h1 id="badgecraft-title" tabIndex={-1} className="text-sm font-semibold text-slate-900 outline-none">
              BadgeCraft
            </h1>
            <p className="text-[11px] text-slate-500">
              {plural(products.length)}
              {partial ? ' loaded' : ''} · {(reading && !membersKnown) || badgeProblem ? (reading ? 'reading badges…' : 'badges not loaded') : `${badgedTotal}/${MAX_BADGED_PRODUCTS} with badges`}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <span
              role="status"
              className={`text-[11px] ${saveState.kind === 'error' ? 'text-rose-600' : 'text-slate-500'}`}
              title={saveState.kind === 'error' ? saveState.message : waitNote || undefined}
            >
              {saveState.kind === 'saving' ? `Saving${saveState.progress ? ` ${saveState.progress}` : ''}${waitSeconds > 0 ? ` (waiting ${waitSeconds}s)` : ''}…`: saveState.kind === 'saved' ? 'Saved' : saveState.kind === 'error' ? 'Not saved' : ''}
            </span>
            <button
              type="button"
              onClick={() => {
                if (!pending.current || window.confirm('A change is still being saved. Reload anyway?')) inZoho ? loadData(org) : start()
              }}
              className="rounded p-2 text-slate-500 hover:bg-slate-100"
              title="Refresh"
              aria-label="Refresh"
            >
              <RefreshIcon />
            </button>
          </div>
        </div>

        {!inZoho && (
          <p className="rounded-md bg-amber-50 px-2 py-1.5 text-[11px] text-amber-800">
            Preview mode: sample products, nothing is saved. Open the widget inside Zoho Commerce for real data.
          </p>
        )}
        {partial && (
          <div role="alert" className="flex items-center gap-2 rounded-md bg-amber-50 px-2 py-1.5 text-[11px] text-amber-900">
            <span className="min-w-0 flex-1 break-words">
              Only {plural(products.length)} loaded, so this list isn't complete: {partial.message} Badges can be viewed but not edited.
            </span>
            {partial.retryable && (
              <button type="button" onClick={() => loadData(org)} className="shrink-0 p-1 font-semibold underline">
                Retry
              </button>
            )}
          </div>
        )}
        {badgeProblem && (
          <div className="space-y-1 rounded-md bg-rose-50 px-2 py-1.5 text-[11px] text-rose-800" role="alert">
            <div className="flex items-center gap-2">
              <span className="min-w-0 flex-1 break-words">
                Couldn't load all the saved badges, so the ones shown may not be complete. Editing is off until they load. {badgeProblem.message}
              </span>
              <button type="button" onClick={() => loadData(org)} className="shrink-0 p-1 font-semibold underline">
                Retry
              </button>
            </div>
            <details className="text-slate-600">
              <summary className="cursor-pointer">Technical details</summary>
              <pre className="mt-1 max-h-52 overflow-auto whitespace-pre-wrap break-words rounded border border-slate-200 bg-white p-2 text-[10px]">
                {technicalDetails(badgeProblem)}
              </pre>
            </details>
          </div>
        )}
        {issues && issues.field !== 'ok' && (
          <p role="alert" className="break-words rounded-md bg-amber-50 px-2 py-1.5 text-[11px] text-amber-900">
            <b>{issues.field === 'wrong-type' ? "The badge field isn't a text field, so badges can't be saved." : 'The badge field could not be confirmed yet.'}</b>{' '}
            {issues.field === 'unseen' && 'The first badge you save checks it. If that save fails: '}
            {FIELD_HELP}
          </p>
        )}
        {issues && issues.overLimit > 0 && (
          <p className="rounded-md bg-amber-50 px-2 py-1.5 text-[11px] text-amber-900">
            {plural(issues.overLimit)} had more than {MAX_BADGES_PER_PRODUCT} badges saved. Only the first {MAX_BADGES_PER_PRODUCT} are used.
          </p>
        )}
        {reading && (
          <p role="status" className="flex items-center gap-2 rounded-md bg-indigo-50 px-2 py-1.5 text-[11px] text-indigo-800">
            <span className="h-3 w-3 shrink-0 animate-spin rounded-full border-2 border-indigo-200 border-t-indigo-600" aria-hidden />
            <span className="flex-1">
              Loading your product badges… This may take a moment. Badges will appear on the products as they load.
              {/* Thin bar so it's clear the reading is moving (no numbers) */}
              <span className="mt-1 block h-1 overflow-hidden rounded-full bg-indigo-100">
                <span
                  className="block h-full rounded-full bg-indigo-500 transition-all duration-500"
                  style={{ width: `${reading.total ? Math.max(4, Math.round((reading.done / reading.total) * 100)) : 4}%` }}
                />
              </span>
            </span>
          </p>
        )}
        {saveState.kind === 'error' && (
          <div role="alert" className="space-y-1 rounded-md bg-rose-50 px-2 py-1.5 text-[11px] text-rose-800">
            <p className="break-words">
              <b>{saveState.problem?.title ?? 'Not saved'}.</b> {saveState.message}
              {saveState.problem?.kind === 'conflict' && ' Reload to see the newer badges, or save yours over them.'}
            </p>
            <div className="flex flex-wrap gap-x-4">
              {saveState.problem?.kind === 'conflict' ? (
                <button type="button" onClick={() => flushSave(true)} className="py-1 font-semibold underline">
                  Save mine anyway
                </button>
              ) : saveState.problem?.retryable !== false ? (
                <button type="button" onClick={() => flushSave()} className="py-1 font-semibold underline">
                  Retry
                </button>
              ) : null}
              <button type="button" onClick={reloadLatest} className="py-1 font-semibold underline">
                Discard my change and reload
              </button>
            </div>
            {saveState.problem && (saveState.problem.step || saveState.problem.raw !== undefined) && (
              <details className="text-slate-600">
                <summary className="cursor-pointer">Technical details</summary>
                <pre className="mt-1 max-h-52 overflow-auto whitespace-pre-wrap break-words rounded border border-slate-200 bg-white p-2 text-[10px]">
                  {technicalDetails(saveState.problem)}
                </pre>
                <button
                  type="button"
                  onClick={() => navigator.clipboard && navigator.clipboard.writeText(technicalDetails(saveState.problem!)).then(() => setToast('Technical details copied.'))}
                  className="mt-1 underline"
                >
                  Copy technical details
                </button>
              </details>
            )}
          </div>
        )}
        {codeOutdated &&
          (copied && copied.hash === currentHash ? (
            <div className="flex items-center gap-2 rounded-md bg-amber-50 px-2 py-1.5 text-[11px] text-amber-900">
              <span className="min-w-0 flex-1">The new code is copied. Pasted it in Header Code and published your store?</span>
              <button type="button" onClick={markPublished} className="shrink-0 p-1 font-semibold underline">
                Mark as published
              </button>
            </div>
          ) : (
            <p className="rounded-md bg-amber-50 px-2 py-1.5 text-[11px] text-amber-900">
              Your storefront doesn't show the latest badges yet. Click <b>Publish to storefront</b> and paste the new code.
            </p>
          ))}

        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setStyling(true)}
            disabled={Boolean(locked)}
            title={locked || undefined}
            className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
          >
            Badge style
          </button>
          <button
            type="button"
            onClick={() => setPublishing(true)}
            disabled={Boolean(locked)}
            title={locked || undefined}
            className="flex-1 rounded-md bg-indigo-600 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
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
            aria-label="Search products by name or SKU"
            className="w-full rounded-md border border-slate-300 py-1.5 pl-7 pr-2 text-xs outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
          />
        </div>

        <div className="flex items-center justify-between gap-2">
          <label className="flex items-center gap-1.5 py-1.5 text-xs text-slate-600">
            <input type="checkbox" checked={allVisibleSelected} onChange={toggleAllVisible} className="h-3.5 w-3.5 accent-indigo-600" />
            Select all
          </label>
          <select
            value={filter}
            onChange={(e) => setFilter(e.target.value as Filter)}
            disabled={Boolean(reading || badgeProblem)}
            title={reading ? 'Available once all badges are read' : undefined}
            className="min-w-0 rounded-md border border-slate-300 bg-white px-1.5 py-1.5 text-xs disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500"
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
          <div className="space-y-2 px-4 py-8 text-center text-xs text-slate-500">
            {!products.length ? (
              <>
                <p className="font-semibold text-slate-700">No products in this store yet</p>
                <p>Add products in Zoho Commerce, then click Refresh above.</p>
              </>
            ) : filter === 'badged' && !hasAnything ? (
              <>
                <p className="font-semibold text-slate-700">No product has a badge yet</p>
                <p>Click the pencil on a product, or select several and click Assign badges.</p>
              </>
            ) : (
              <p className="font-semibold text-slate-700">No products match your search or filter</p>
            )}
            {products.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setQuery('')
                  setFilter('all')
                }}
                className="rounded-md border border-slate-300 bg-white px-3 py-2 font-medium text-slate-700 hover:bg-slate-50"
              >
                Show all products
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            {pager}
            <div className="grid grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] gap-2">
              {paged.map((p) => (
                <ProductCard
                  key={p.id}
                  product={p}
                  badges={badgesById[p.id]}
                  colors={store.customColors}
                  position={store.style.position}
                  currency={currency}
                  loading={Boolean(reading) && unread.has(p.id)}
                  locked={locked}
                  selected={selected.has(p.id)}
                  onToggle={() => toggle(p.id)}
                  onEdit={() => openEditor({ kind: 'single', productId: p.id })}
                />
              ))}
            </div>
            {pager}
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
          <span role="status" className="min-w-0 flex-1 text-xs font-medium text-slate-700">
            {selected.size} selected
            {locked && <span className="block text-[11px] font-normal text-slate-500">{locked}</span>}
          </span>
          <button type="button" onClick={() => setSelected(new Set())} className="rounded-md px-3 py-2 text-xs text-slate-600 hover:bg-slate-100">
            Clear
          </button>
          <button
            type="button"
            onClick={() => openEditor({ kind: 'bulk' })}
            disabled={Boolean(locked)}
            className="rounded-md bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
          >
            Assign badges
          </button>
        </div>
      )}

      {/* Always in the page, so screen readers announce what appears in it */}
      <div role="status" className="pointer-events-none fixed inset-x-3 bottom-24 z-30">
        {toast && <p className="mx-auto max-w-md rounded-md bg-slate-900 px-3 py-2 text-center text-xs text-white shadow-lg">{toast}</p>}
      </div>

      {publishing && (
        <PublishDialog
          badges={badgesById}
          colors={store.customColors}
          style={store.style}
          setup={NO_SETUP}
          variants={variantsById}
          copiedAt={copied && copied.hash === currentHash ? copied.at : undefined}
          publishedAt={times.publishedAt}
          upToDate={Boolean(times.publishedHash) && times.publishedHash === currentHash}
          onCopied={markCopied}
          onPublished={markPublished}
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
          customOptions={customBadges}
          colors={store.customColors}
          onPreview={previewSave}
          onCancel={() => setEditing(null)}
          onSave={handleSave}
        />
      )}
    </div>
  )
}
