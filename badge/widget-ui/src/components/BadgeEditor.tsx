import { useState } from 'react'
import { MAX_BADGES_PER_PRODUCT, PREDEFINED_BADGES } from '../badges'
import type { BulkMode } from '../types'
import { BadgeChip } from './BadgeChip'
import { CheckIcon, CloseIcon } from './icons'

interface Props {
  /** 'single' edits one product (its badges are preselected); 'bulk' edits the selection */
  kind: 'single' | 'bulk'
  title: string
  subtitle: string
  initial: string[]
  saving: boolean
  onCancel: () => void
  /** Applies the change; returns a message when it can't (e.g. the badged-products limit) */
  onSave: (chosen: string[], mode: BulkMode) => string | void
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

export function BadgeEditor({ kind, title, subtitle, initial, saving, onCancel, onSave }: Props) {
  const [chosen, setChosen] = useState<string[]>(initial)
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

  function save() {
    if (limited && chosen.length > MAX_BADGES_PER_PRODUCT) {
      setError(`Choose at most ${MAX_BADGES_PER_PRODUCT} badges (${chosen.length} selected).`)
      return
    }
    if (kind === 'bulk' && mode !== 'replace' && chosen.length === 0) {
      setError(`Choose at least one badge to ${mode}.`)
      return
    }
    const problem = onSave(chosen, mode)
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
          <div className="flex flex-wrap gap-2">{PREDEFINED_BADGES.map(option)}</div>
        </section>

        <section>
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Preview</h3>
          <div className="relative h-24 w-24 rounded-lg bg-slate-100">
            <span className="absolute right-1.5 top-1.5 flex flex-col items-end gap-1">
              {chosen.slice(0, MAX_BADGES_PER_PRODUCT).map((b) => (
                <BadgeChip key={b} label={b} />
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
