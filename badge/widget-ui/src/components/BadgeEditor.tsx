import { useState, type FormEvent } from 'react'
import { CUSTOM_BADGE_COLOR, CUSTOM_BADGE_MAX, MAX_BADGES_PER_PRODUCT, PREDEFINED_BADGES, badgeColor, checkBadgeList, checkLabel, cleanLabel, isPredefined, type BulkPreview } from '../badges'
import type { BulkMode, CustomColors } from '../types'
import { BadgeChip } from './BadgeChip'
import { ColorField } from './ColorField'
import { Dialog } from './Dialog'
import { CheckIcon, CloseIcon } from './icons'

interface Props {
  /** 'single' edits one product (its badges are preselected); 'bulk' edits the selection */
  kind: 'single' | 'bulk'
  title: string
  subtitle: string
  initial: string[]
  /** Custom badges already used on products (offered for reuse) */
  customOptions: string[]
  /** Colours of the custom badges, keyed by lowercased name */
  colors: CustomColors
  /** What the change would do to the selection, shown before a bulk edit is applied; or why it can't be done */
  onPreview: (chosen: string[], mode: BulkMode, colors: CustomColors) => (BulkPreview & { recolored: number }) | string
  onCancel: () => void
  /** Applies the change; returns a message when it can't (e.g. the badged-products limit). Colours are saved on each product's field. */
  onSave: (chosen: string[], mode: BulkMode, colors: CustomColors) => string | void
}

const MODES: { value: BulkMode; label: string; hint: string }[] = [
  {
    value: 'add',
    label: 'Add',
    hint: `Keeps existing badges and adds the chosen ones. A product keeps at most ${MAX_BADGES_PER_PRODUCT}: the newly added ones win.`
  },
  { value: 'replace', label: 'Replace', hint: 'Removes existing badges and sets only the chosen ones.' },
  { value: 'remove', label: 'Remove', hint: 'Removes the chosen badges from the selected products.' }
]

export function BadgeEditor({ kind, title, subtitle, initial, customOptions, colors: initialColors, onPreview, onCancel, onSave }: Props) {
  const [chosen, setChosen] = useState<string[]>(initial)
  // Custom badges offered here: the store's ones, the product's own, and any added in this dialog
  const [customs, setCustoms] = useState<string[]>(() => {
    const out: string[] = []
    for (const b of [...customOptions, ...initial]) {
      if (!isPredefined(b) && !out.some((x) => x.toLowerCase() === b.toLowerCase())) out.push(b)
    }
    return out
  })
  const [colors, setColors] = useState<CustomColors>(initialColors)
  const [draft, setDraft] = useState('')
  const [draftColor, setDraftColor] = useState(CUSTOM_BADGE_COLOR)
  // Custom badge whose colour panel is open
  const [editingColor, setEditingColor] = useState<string | null>(null)
  const draftTooLong = cleanLabel(draft).length > CUSTOM_BADGE_MAX
  const [mode, setMode] = useState<BulkMode>(kind === 'single' ? 'replace' : 'add')
  const [error, setError] = useState('')
  // Bulk edits: what will happen, waiting for the admin's OK
  const [preview, setPreview] = useState<(BulkPreview & { recolored: number }) | null>(null)

  // The per-product limit applies when badges are set; removing any number is fine
  const limited = mode !== 'remove'
  const atLimit = limited && chosen.length >= MAX_BADGES_PER_PRODUCT
  const limitMessage = `A product can have at most ${MAX_BADGES_PER_PRODUCT} badges. Deselect one to choose another.`

  const isChosen = (label: string) => chosen.some((c) => c.toLowerCase() === label.toLowerCase())

  function toggle(label: string) {
    if (!isChosen(label) && atLimit) return // its button is disabled
    setError('')
    setChosen((prev) => (isChosen(label) ? prev.filter((c) => c.toLowerCase() !== label.toLowerCase()) : [...prev, label]))
  }

  const setColor = (label: string, hex: string) => setColors((prev) => ({ ...prev, [label.toLowerCase()]: hex }))

  function addCustom(e: FormEvent) {
    e.preventDefault()
    const { label, error: problem } = checkLabel(draft)
    if (problem) {
      setError(problem)
      return
    }
    const existing = isPredefined(label) ? label : customs.find((b) => b.toLowerCase() === label.toLowerCase())
    const name = existing ?? label
    if (!existing) {
      setCustoms((prev) => [...prev, name])
      setColor(name, draftColor)
    }
    setDraft('')
    if (isChosen(name)) {
      setError(`"${name}" is already chosen.`)
      return
    }
    if (atLimit) {
      setError(`"${name}" was added to the list. ${limitMessage}`)
      return
    }
    setError('')
    setChosen((prev) => [...prev, name])
  }

  function save() {
    const invalid = limited ? checkBadgeList(chosen) : ''
    if (invalid) {
      setError(invalid)
      return
    }
    if (kind === 'bulk' && mode !== 'replace' && chosen.length === 0) {
      setError(`Choose at least one badge to ${mode}.`)
      return
    }
    if (kind === 'bulk') {
      const plan = onPreview(chosen, mode, colors)
      if (typeof plan === 'string') setError(plan)
      else {
        setError('')
        setPreview(plan)
      }
      return
    }
    apply()
  }

  function apply() {
    const problem = onSave(chosen, mode, colors)
    if (problem) {
      setPreview(null)
      setError(problem)
    }
  }

  const option = (label: string) => {
    const on = isChosen(label)
    const blocked = !on && atLimit
    return (
      <button
        key={label}
        type="button"
        onClick={() => toggle(label)}
        aria-pressed={on}
        disabled={blocked}
        title={blocked ? limitMessage : undefined}
        className={`flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition ${
          on
            ? 'border-indigo-600 bg-indigo-50 text-indigo-700'
            : blocked
              ? 'cursor-not-allowed border-slate-200 bg-slate-100 text-slate-500'
              : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
        }`}
      >
        <span className={`flex h-3.5 w-3.5 items-center justify-center rounded-full ${on ? 'bg-indigo-600 text-white' : 'border border-slate-300'}`}>
          {on && <CheckIcon className="h-2.5 w-2.5" />}
        </span>
        {!isPredefined(label) && (
          <span className="h-2.5 w-2.5 rounded-full border border-black/10" style={{ background: badgeColor(label, colors) }} aria-hidden />
        )}
        {label}
      </button>
    )
  }

  /** Colour dot next to a custom badge: opens its colour panel */
  const colorButton = (label: string) => (
    <button
      type="button"
      onClick={() => setEditingColor(editingColor === label ? null : label)}
      className={`rounded-full p-2 hover:bg-slate-100 ${editingColor === label ? 'ring-2 ring-indigo-300' : ''}`}
      title={`Change the colour of "${label}"`}
      aria-label={`Change the colour of ${label}`}
      aria-expanded={editingColor === label}
    >
      <span className="block h-3.5 w-3.5 rounded-full border border-black/10" style={{ background: badgeColor(label, colors) }} />
    </button>
  )

  const products = (n: number) => `${n} ${n === 1 ? 'product' : 'products'}`

  if (preview) {
    const verb = { add: 'Add', replace: 'Replace with', remove: 'Remove' }[mode]
    const clears = mode === 'replace' && !chosen.length
    return (
      <Dialog key="confirm" label="Confirm bulk change" onClose={() => setPreview(null)}>
        <header className="border-b border-slate-200 px-4 py-3">
          <h2 className="text-sm font-semibold text-slate-900">Confirm the change</h2>
          <p className="text-xs text-slate-500">{products(preview.products)} selected</p>
        </header>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-4 text-xs text-slate-700">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-semibold">{clears ? 'Remove every badge' : verb}</span>
            {chosen.map((b) => (
              <BadgeChip key={b} label={b} colors={colors} />
            ))}
          </div>
          <ul className="list-disc space-y-1 pl-4">
            <li>{products(preview.changed)} will change</li>
            {preview.products > preview.changed && <li>{products(preview.products - preview.changed)} already match and stay as they are</li>}
            {preview.recolored > 0 && <li>{products(preview.recolored)} in the store will show a new badge colour</li>}
          </ul>
          {preview.losing > 0 && (
            <p className="rounded-md bg-amber-50 px-2 py-1.5 text-amber-900">
              {products(preview.losing)} will lose badges {preview.losing === 1 ? 'it has' : 'they have'} now
              {mode === 'add' ? `, because a product can have at most ${MAX_BADGES_PER_PRODUCT}` : ''}
              {preview.emptied > 0 ? `. ${products(preview.emptied)} will have no badges left` : ''}. This can't be undone.
            </p>
          )}
        </div>
        <footer className="flex gap-2 border-t border-slate-200 px-4 py-3">
          <button type="button" onClick={() => setPreview(null)} className="flex-1 rounded-md border border-slate-300 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50">
            Back
          </button>
          <button
            type="button"
            onClick={apply}
            className={`flex-1 rounded-md py-2 text-xs font-semibold text-white ${preview.losing > 0 ? 'bg-rose-600 hover:bg-rose-700' : 'bg-indigo-600 hover:bg-indigo-700'}`}
          >
            Apply to {products(preview.changed || preview.recolored)}
          </button>
        </footer>
      </Dialog>
    )
  }

  return (
    <Dialog key="edit" label={title} onClose={onCancel}>
      <header className="flex items-start gap-2 border-b border-slate-200 px-4 py-3">
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-sm font-semibold text-slate-900">{title}</h2>
          <p className="truncate text-xs text-slate-500">{subtitle}</p>
        </div>
        <button type="button" onClick={onCancel} className="rounded p-2 text-slate-500 hover:bg-slate-100" aria-label="Close">
          <CloseIcon />
        </button>
      </header>

      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 py-4">
        {kind === 'bulk' && (
          <section>
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Action</h3>
            <div className="grid grid-cols-3 rounded-lg bg-slate-100 p-0.5">
              {MODES.map((m) => (
                <button
                  key={m.value}
                  type="button"
                  onClick={() => setMode(m.value)}
                  aria-pressed={mode === m.value}
                  className={`rounded-md py-1.5 text-xs font-medium ${mode === m.value ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}
                >
                  {m.label}
                </button>
              ))}
            </div>
            <p className="mt-1.5 text-[11px] text-slate-500">{MODES.find((m) => m.value === mode)?.hint}</p>
          </section>
        )}

        <section>
          <div className="mb-2 flex items-baseline justify-between gap-2">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Badges</h3>
            {limited && (
              <span className={`text-[11px] ${chosen.length > MAX_BADGES_PER_PRODUCT ? 'text-rose-600' : 'text-slate-500'}`}>
                {chosen.length}/{MAX_BADGES_PER_PRODUCT} chosen · up to {MAX_BADGES_PER_PRODUCT} per product
              </span>
            )}
          </div>
          <div className="flex flex-wrap gap-2">{PREDEFINED_BADGES.map(option)}</div>
          {atLimit && <p className="mt-1.5 text-[11px] text-slate-600">{limitMessage}</p>}
        </section>

        <section>
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Custom badges</h3>
          {customs.length > 0 && (
            <div className="mb-2 flex flex-wrap gap-2">
              {customs.map((label) => (
                <span key={label} className="flex max-w-full items-center gap-0.5">
                  {option(label)}
                  {colorButton(label)}
                </span>
              ))}
            </div>
          )}
          {editingColor && (
            <div className="mb-2 space-y-2 rounded-md border border-slate-200 bg-slate-50 p-2">
              <p className="text-[11px] text-slate-600">
                Background colour of <b>{editingColor}</b> (every product with this badge uses it)
              </p>
              <ColorField id="edit-color" value={badgeColor(editingColor, colors)} onChange={(hex) => setColor(editingColor, hex)} />
              <button type="button" onClick={() => setEditingColor(null)} className="rounded-md border border-slate-300 bg-white px-3 py-1 text-xs hover:bg-slate-50">
                Done
              </button>
            </div>
          )}
          <form onSubmit={addCustom} className="space-y-2">
            <div className="flex gap-2">
              <input
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder="e.g. Eco Friendly"
                maxLength={CUSTOM_BADGE_MAX + 10}
                className={`min-w-0 flex-1 rounded-md border px-2 py-1.5 text-xs outline-none focus:border-indigo-500 ${draftTooLong ? 'border-rose-400' : 'border-slate-300'}`}
                aria-label="New custom badge name"
                aria-describedby="custom-badge-hint"
              />
              <button
                type="submit"
                disabled={!cleanLabel(draft) || draftTooLong}
                className="rounded-md bg-slate-800 px-3 text-xs font-semibold text-white hover:bg-slate-900 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500"
              >
                Add
              </button>
            </div>
            {cleanLabel(draft) && !draftTooLong && (
              <div className="space-y-1">
                <p className="text-[11px] text-slate-500">Colour for the new badge</p>
                <ColorField id="new-color" value={draftColor} onChange={setDraftColor} />
              </div>
            )}
            <p id="custom-badge-hint" className={`text-[11px] ${draftTooLong ? 'text-rose-600' : 'text-slate-500'}`}>
              {cleanLabel(draft).length}/{CUSTOM_BADGE_MAX} characters. Saved with the product, colour included.
            </p>
          </form>
        </section>

        <section>
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Preview</h3>
          <div className="relative h-24 w-24 rounded-lg bg-slate-100">
            <span className="absolute right-1.5 top-1.5 flex flex-col items-end gap-1">
              {chosen.slice(0, MAX_BADGES_PER_PRODUCT).map((b) => (
                <BadgeChip key={b} label={b} colors={colors} />
              ))}
            </span>
            {!chosen.length && <span className="absolute inset-0 flex items-center justify-center text-[11px] text-slate-500">No badges</span>}
          </div>
        </section>

      </div>

      {/* Outside the scrolling part, so it is seen wherever the admin is */}
      <p role="alert" className={error ? 'border-t border-rose-100 bg-rose-50 px-4 py-2 text-xs text-rose-700' : 'sr-only'}>
        {error}
      </p>

      <footer className="flex gap-2 border-t border-slate-200 px-4 py-3">
        <button type="button" onClick={onCancel} className="flex-1 rounded-md border border-slate-300 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50">
          Cancel
        </button>
        <button
          type="button"
          onClick={save}
          className="flex-1 rounded-md bg-indigo-600 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
        >
          {kind === 'bulk' ? 'Review change' : 'Save badges'}
        </button>
      </footer>
    </Dialog>
  )
}
