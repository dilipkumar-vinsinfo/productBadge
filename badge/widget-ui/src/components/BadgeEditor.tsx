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
  customTags: string[]
  /** Custom badges made default: shown under Badges instead of Custom badges */
  defaultTags: string[]
  customColors: CustomColors
  saving: boolean
  /** How many products currently use a badge, shown when confirming a delete */
  usageCount: (label: string) => number
  onCancel: () => void
  onSave: (chosen: string[], mode: BulkMode, customTags: string[], customColors: CustomColors, defaultTags: string[]) => void
  /** Deletes a custom badge everywhere: from the saved list and from every product that has it */
  onDeleteCustom: (label: string) => void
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

export function BadgeEditor({
  kind,
  title,
  subtitle,
  initial,
  customTags,
  defaultTags,
  customColors,
  saving,
  usageCount,
  onCancel,
  onSave,
  onDeleteCustom
}: Props) {
  const [chosen, setChosen] = useState<string[]>(initial)
  const [tags, setTags] = useState<string[]>(() => {
    // Custom badges already on the product should be offered even if not in the saved list
    const extra = initial.filter((b) => !isPredefined(b))
    return Array.from(new Set([...customTags, ...extra]))
  })
  const [draft, setDraft] = useState('')
  const [mode, setMode] = useState<BulkMode>(kind === 'single' ? 'replace' : 'add')
  const [error, setError] = useState('')
  // Custom badge waiting for delete confirmation
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)
  // Background colours of custom badges, keyed by lowercased label
  const [colors, setColors] = useState<CustomColors>(customColors)
  // Custom badge whose colour is being changed (opens by itself for a newly added badge)
  const [editingColor, setEditingColor] = useState<string | null>(null)

  // Custom badges made default (listed with the presets under Badges)
  const [defaults, setDefaults] = useState<string[]>(defaultTags)
  const isDefault = (label: string) => defaults.some((d) => d.toLowerCase() === label.toLowerCase())
  const toggleDefault = (label: string) =>
    setDefaults((prev) => (isDefault(label) ? prev.filter((d) => d.toLowerCase() !== label.toLowerCase()) : [...prev, label]))
  const defaultList = tags.filter(isDefault)
  const customList = tags.filter((t) => !isDefault(t))

  const setColor = (label: string, hex: string) => setColors((prev) => ({ ...prev, [label.toLowerCase()]: hex }))

  const draftLabel = cleanLabel(draft)
  const draftTooLong = draftLabel.length > CUSTOM_BADGE_MAX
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

  function addCustom(e: FormEvent) {
    e.preventDefault()
    const label = draftLabel
    if (!label) return
    if (draftTooLong) {
      setError(`Custom badges can have at most ${CUSTOM_BADGE_MAX} characters ("${label}" has ${label.length}).`)
      return
    }
    const all = [...PREDEFINED_BADGES, ...tags]
    const existing = all.find((t) => t.toLowerCase() === label.toLowerCase())
    setDraft('')
    if (existing) {
      if (!isChosen(existing)) toggle(existing)
      return
    }
    setTags((prev) => [...prev, label])
    setColor(label, CUSTOM_BADGE_COLOR)
    setEditingColor(label)
    if (atLimit) {
      // Keep the new badge in the list, unticked, so it can be chosen after deselecting another
      setError(`"${label}" was added to your custom badges. ${limitMessage}`)
      return
    }
    setChosen((prev) => [...prev, label])
    setError('')
  }

  function deleteCustom(label: string) {
    const key = label.toLowerCase()
    setTags((prev) => prev.filter((t) => t.toLowerCase() !== key))
    setDefaults((prev) => prev.filter((d) => d.toLowerCase() !== key))
    setChosen((prev) => prev.filter((c) => c.toLowerCase() !== key))
    setColors((prev) => {
      const next = { ...prev }
      delete next[key]
      return next
    })
    if (editingColor?.toLowerCase() === key) setEditingColor(null)
    setConfirmDelete(null)
    onDeleteCustom(label)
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
    onSave(chosen, mode, tags, colors, defaults)
  }

  /** Colour dot that opens the colour panel of a custom badge */
  const colorButton = (label: string) => (
    <button
      type="button"
      onClick={() => setEditingColor(editingColor === label ? null : label)}
      className={`rounded-full p-1 hover:bg-slate-100 ${editingColor === label ? 'ring-2 ring-indigo-300' : ''}`}
      title={`Colour of "${label}"`}
      aria-label={`Change colour of ${label}`}
      aria-expanded={editingColor === label}
    >
      <span className="block h-3.5 w-3.5 rounded-full border border-black/10" style={{ background: badgeColor(label, colors) }} />
    </button>
  )

  /** Plain text button (no chip styling) that moves a custom badge between Custom badges and Badges */
  const defaultButton = (label: string) => (
    <button
      type="button"
      onClick={() => toggleDefault(label)}
      className="px-1 text-[11px] text-indigo-600 hover:underline"
      title={isDefault(label) ? `Move "${label}" back to Custom badges` : `List "${label}" under Badges with the default ones`}
    >
      {isDefault(label) ? 'Remove default' : 'Make default'}
    </button>
  )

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
        {label}
      </button>
    )
  }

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
          <div className="flex flex-wrap gap-2">
            {PREDEFINED_BADGES.map(option)}
            {defaultList.map((label) => (
              <span key={label} className="flex items-center gap-0.5">
                {option(label)}
                {colorButton(label)}
                {defaultButton(label)}
              </span>
            ))}
          </div>
        </section>

        <section>
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Custom badges</h3>
          {customList.length > 0 && (
            <div className="mb-2 flex flex-wrap gap-2">
              {customList.map((label) => (
                <span key={label} className="flex items-center gap-0.5">
                  {option(label)}
                  {colorButton(label)}
                  {defaultButton(label)}
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(label)}
                    className="rounded-full p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                    title={`Delete "${label}"`}
                    aria-label={`Delete custom badge ${label}`}
                  >
                    <CloseIcon className="h-3 w-3" />
                  </button>
                </span>
              ))}
            </div>
          )}
          {editingColor && (
            <div className="mb-2 space-y-2 rounded-md border border-slate-200 bg-slate-50 px-3 py-2">
              <p className="text-xs text-slate-700">
                Background colour of <b>{editingColor}</b>
              </p>
              <ColorField id="edit-color" value={badgeColor(editingColor, colors)} onChange={(hex) => setColor(editingColor, hex)} />
              <button type="button" onClick={() => setEditingColor(null)} className="rounded-md border border-slate-300 bg-white px-3 py-1 text-xs hover:bg-slate-50">
                Done
              </button>
            </div>
          )}
          {confirmDelete && (
            <div className="mb-2 space-y-2 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800" role="alert">
              <p>
                Delete <b>{confirmDelete}</b>?{' '}
                {usageCount(confirmDelete) > 0
                  ? `It will be removed from ${usageCount(confirmDelete)} ${usageCount(confirmDelete) === 1 ? 'product' : 'products'}.`
                  : 'No products use it.'}
              </p>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => deleteCustom(confirmDelete)}
                  className="rounded-md bg-rose-600 px-3 py-1 font-semibold text-white hover:bg-rose-700"
                >
                  Delete
                </button>
                <button type="button" onClick={() => setConfirmDelete(null)} className="rounded-md border border-rose-300 px-3 py-1 hover:bg-white">
                  Cancel
                </button>
              </div>
            </div>
          )}
          <form onSubmit={addCustom} className="flex gap-2">
            <input
              value={draft}
              onChange={(e) => {
                setDraft(e.target.value)
                setError('')
              }}
              placeholder="e.g. Eco Friendly"
              aria-invalid={draftTooLong}
              aria-describedby="custom-badge-hint"
              className={`min-w-0 flex-1 rounded-md border px-2.5 py-1.5 text-xs outline-none focus:ring-2 ${
                draftTooLong ? 'border-rose-500 focus:border-rose-500 focus:ring-rose-100' : 'border-slate-300 focus:border-indigo-500 focus:ring-indigo-100'
              }`}
            />
            <button
              type="submit"
              disabled={!draftLabel || draftTooLong}
              className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
            >
              Add
            </button>
          </form>
          <p id="custom-badge-hint" className={`mt-1 text-[11px] ${draftTooLong ? 'text-rose-600' : 'text-slate-400'}`}>
            {draftTooLong
              ? `Too long: ${draftLabel.length}/${CUSTOM_BADGE_MAX} characters. Shorten it to ${CUSTOM_BADGE_MAX} or fewer.`
              : `${draftLabel.length}/${CUSTOM_BADGE_MAX} characters`}
          </p>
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
