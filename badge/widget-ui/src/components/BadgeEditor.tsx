import { useState, type FormEvent } from 'react'
import { CUSTOM_BADGE_COLOR, CUSTOM_BADGE_MAX, MAX_BADGES_PER_PRODUCT, PREDEFINED_BADGES, badgeColor, cleanLabel, isPredefined } from '../badges'
import type { BulkMode, CustomColors } from '../types'
import { BadgeChip } from './BadgeChip'
import { ColorField } from './ColorField'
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
  saving: boolean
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

export function BadgeEditor({ kind, title, subtitle, initial, customOptions, colors: initialColors, saving, onCancel, onSave }: Props) {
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

  // The per-product limit applies when badges are set; removing any number is fine
  const limited = mode !== 'remove'
  const atLimit = limited && chosen.length >= MAX_BADGES_PER_PRODUCT
  const limitMessage = `A product can have at most ${MAX_BADGES_PER_PRODUCT} badges. Deselect one to choose another.`

  const isChosen = (label: string) => chosen.some((c) => c.toLowerCase() === label.toLowerCase())

  function toggle(label: string) {
    if (!isChosen(label) && atLimit) {
      setError(limitMessage)
      return
    }
    setError('')
    setChosen((prev) => (isChosen(label) ? prev.filter((c) => c.toLowerCase() !== label.toLowerCase()) : [...prev, label]))
  }

  const setColor = (label: string, hex: string) => setColors((prev) => ({ ...prev, [label.toLowerCase()]: hex }))

  function addCustom(e: FormEvent) {
    e.preventDefault()
    const label = cleanLabel(draft)
    if (!label) return
    if (label.length > CUSTOM_BADGE_MAX) {
      setError(`Custom badges can have at most ${CUSTOM_BADGE_MAX} characters ("${label}" has ${label.length}).`)
      return
    }
    if (/[<>"]/.test(label)) {
      setError('Custom badge names can\'t contain <, > or ".')
      return
    }
    const preset = PREDEFINED_BADGES.find((b) => b.toLowerCase() === label.toLowerCase())
    const existing = preset ?? customs.find((b) => b.toLowerCase() === label.toLowerCase())
    const name = existing ?? label
    if (!existing) {
      setCustoms((prev) => [...prev, name])
      setColor(name, draftColor)
    }
    setDraft('')
    if (isChosen(name)) return
    if (atLimit) {
      setError(`"${name}" was added to the list. ${limitMessage}`)
      return
    }
    setError('')
    setChosen((prev) => [...prev, name])
  }

  function save() {
    if (limited && chosen.length > MAX_BADGES_PER_PRODUCT) {
      setError(`Choose at most ${MAX_BADGES_PER_PRODUCT} badges (${chosen.length} selected).`)
      return
    }
    if (kind === 'bulk' && mode !== 'replace' && chosen.length === 0) {
      setError(`Choose at least one badge to ${mode}.`)
      return
    }
    const problem = onSave(chosen, mode, colors)
    if (problem) setError(problem)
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
        aria-disabled={blocked}
        title={blocked ? limitMessage : undefined}
        className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition ${
          on
            ? 'border-indigo-600 bg-indigo-50 text-indigo-700'
            : blocked
              ? 'cursor-not-allowed border-slate-200 bg-slate-50 text-slate-400'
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
      className={`rounded-full p-1 hover:bg-slate-100 ${editingColor === label ? 'ring-2 ring-indigo-300' : ''}`}
      title={`Change the colour of "${label}"`}
      aria-label={`Change the colour of ${label}`}
      aria-expanded={editingColor === label}
    >
      <span className="block h-3.5 w-3.5 rounded-full border border-black/10" style={{ background: badgeColor(label, colors) }} />
    </button>
  )

  const saveLabel =
    kind === 'single' ? 'Save badges' : mode === 'add' ? 'Add badges' : mode === 'replace' ? 'Replace badges' : 'Remove badges'

  return (
    <div className="fixed inset-0 z-20 flex flex-col bg-white" role="dialog" aria-modal="true" aria-label={title}>
      <header className="flex items-start gap-2 border-b border-slate-200 px-4 py-3">
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-sm font-semibold text-slate-900">{title}</h2>
          <p className="truncate text-xs text-slate-500">{subtitle}</p>
        </div>
        <button type="button" onClick={onCancel} className="rounded p-1 text-slate-500 hover:bg-slate-100" aria-label="Close">
          <CloseIcon />
        </button>
      </header>

      <div className="flex-1 space-y-5 overflow-y-auto px-4 py-4">
        {kind === 'bulk' && (
          <section>
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Action</h3>
            <div className="grid grid-cols-3 rounded-lg bg-slate-100 p-0.5">
              {MODES.map((m) => (
                <button
                  key={m.value}
                  type="button"
                  onClick={() => setMode(m.value)}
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
        </section>

        <section>
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Custom badges</h3>
          {customs.length > 0 && (
            <div className="mb-2 flex flex-wrap gap-2">
              {customs.map((label) => (
                <span key={label} className="flex items-center gap-0.5">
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
                className="rounded-md bg-slate-800 px-3 text-xs font-semibold text-white hover:bg-slate-900 disabled:opacity-40"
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
            <p id="custom-badge-hint" className={`text-[11px] ${draftTooLong ? 'text-rose-600' : 'text-slate-400'}`}>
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
            {!chosen.length && <span className="absolute inset-0 flex items-center justify-center text-[11px] text-slate-400">No badges</span>}
          </div>
        </section>

        {error && <p className="text-xs text-rose-600">{error}</p>}
      </div>

      <footer className="flex gap-2 border-t border-slate-200 px-4 py-3">
        <button type="button" onClick={onCancel} className="flex-1 rounded-md border border-slate-300 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50">
          Cancel
        </button>
        <button
          type="button"
          onClick={save}
          disabled={saving}
          className="flex-1 rounded-md bg-indigo-600 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
        >
          {saving ? 'Saving…' : saveLabel}
        </button>
      </footer>
    </div>
  )
}
