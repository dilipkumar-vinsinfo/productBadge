import { useEffect, useState } from 'react'
import {
  BADGE_POSITIONS,
  FONT_OPTIONS,
  FONT_SIZE_MAX,
  FONT_SIZE_MIN,
  FONT_SIZE_RECOMMENDED,
  FONT_WEIGHTS,
  badgeColor,
  fontOption,
  letterSpacingFor
} from '../badges'
import type { BadgePosition, BadgeStyle, FontKey, FontWeight } from '../types'
import { Dialog, radioKeys } from './Dialog'
import { CloseIcon } from './icons'

interface Props {
  initial: BadgeStyle
  onCancel: () => void
  onSave: (style: BadgeStyle) => void
}

/** Loads a Google font into the widget so the preview shows it (the storefront code loads it there) */
function useGoogleFont(google: string | null) {
  useEffect(() => {
    if (!google) return
    const id = `pb-font-${google.split(':')[0]}`
    if (document.getElementById(id)) return
    const link = document.createElement('link')
    link.id = id
    link.rel = 'stylesheet'
    link.href = `https://fonts.googleapis.com/css2?family=${google}&display=swap`
    document.head.appendChild(link)
  }, [google])
}

const SAMPLE_BADGES = ['New', 'Bestsellers', 'Trending']

export function StyleDialog({ initial, onCancel, onSave }: Props) {
  const [font, setFont] = useState<FontKey>(initial.font)
  const [size, setSize] = useState(initial.size)
  const [weight, setWeight] = useState<FontWeight>(initial.weight)
  const [position, setPosition] = useState<BadgePosition>(initial.position)
  const option = fontOption(font)
  useGoogleFont(option.google)

  const [previewOpen, setPreviewOpen] = useState(false)
  const chipStyle = (label: string) => ({
    fontFamily: option.family,
    fontSize: '1em',
    fontWeight: weight,
    letterSpacing: letterSpacingFor(weight),
    lineHeight: 1.2,
    padding: '0.27em 0.64em',
    borderRadius: '0.36em',
    background: label ? badgeColor(label) : undefined,
    color: '#fff',
    boxShadow: '0 1px 2px rgba(0,0,0,.2)',
    whiteSpace: 'nowrap' as const,
  })

  const large = size > FONT_SIZE_RECOMMENDED.max
  const step = (delta: number) => setSize((s) => Math.min(FONT_SIZE_MAX, Math.max(FONT_SIZE_MIN, s + delta)))

  return (
    <Dialog label="Badge style" onClose={onCancel}>
      <header className="flex items-start gap-2 border-b border-slate-200 px-4 py-3">
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold text-slate-900">Badge style</h2>
          <p className="text-xs text-slate-500">Font, size and position of the badges on your storefront</p>
        </div>
        <button type="button" onClick={onCancel} className="rounded p-2 text-slate-500 hover:bg-slate-100" aria-label="Close">
          <CloseIcon />
        </button>
      </header>

      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 py-4">
        <section>
          <label htmlFor="pb-font" className="mb-2 block text-xs font-semibold uppercase tracking-wide text-slate-500">
            Font
          </label>
          <select
            id="pb-font"
            value={font}
            onChange={(e) => setFont(e.target.value as FontKey)}
            className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs"
          >
            {FONT_OPTIONS.map((f) => (
              <option key={f.key} value={f.key}>
                {f.label}
              </option>
            ))}
          </select>
          {font === 'store' && (
            <p className="mt-1 text-[11px] text-slate-500">
              Badges use your storefront theme's font, and follow it if you change themes. The preview below uses the widget's font.
            </p>
          )}
        </section>

        <section>
          <h3 id="pb-weight-label" className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
            Font weight
          </h3>
          <div role="radiogroup" onKeyDown={radioKeys} aria-labelledby="pb-weight-label" className="grid grid-cols-4 rounded-lg bg-slate-100 p-0.5">
            {FONT_WEIGHTS.map((w) => (
              <button
                key={w.value}
                type="button"
                role="radio"
                aria-checked={weight === w.value}
                tabIndex={weight === w.value ? 0 : -1}
                onClick={() => setWeight(w.value)}
                style={{ fontWeight: w.value }}
                className={`rounded-md py-1.5 text-xs ${weight === w.value ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}
              >
                {w.label}
              </button>
            ))}
          </div>
          <p className="mt-1 text-[11px] text-slate-500">Regular usually matches product titles; Bold stands out more.</p>
        </section>

        <section>
          <div className="mb-2 flex items-baseline justify-between">
            <label htmlFor="pb-size" className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Font size
            </label>
            <span className="text-xs font-semibold text-slate-800">{size}px</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => step(-1)}
              disabled={size <= FONT_SIZE_MIN}
              className="h-9 w-9 shrink-0 rounded-md border border-slate-300 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500"
              aria-label="Smaller"
            >
              −
            </button>
            <input
              id="pb-size"
              type="range"
              min={FONT_SIZE_MIN}
              max={FONT_SIZE_MAX}
              step={1}
              value={size}
              onChange={(e) => setSize(Number(e.target.value))}
              className="min-w-0 flex-1 accent-indigo-600"
            />
            <button
              type="button"
              onClick={() => step(1)}
              disabled={size >= FONT_SIZE_MAX}
              className="h-9 w-9 shrink-0 rounded-md border border-slate-300 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500"
              aria-label="Larger"
            >
              +
            </button>
          </div>
          <p className={`mt-1 text-[11px] ${large ? 'text-amber-700' : 'text-slate-500'}`}>
            {large
              ? `Large badges can cover small product images. ${FONT_SIZE_RECOMMENDED.min}–${FONT_SIZE_RECOMMENDED.max}px usually fits best.`
              : `${FONT_SIZE_MIN}–${FONT_SIZE_MAX}px. Recommended: ${FONT_SIZE_RECOMMENDED.min}–${FONT_SIZE_RECOMMENDED.max}px.`}
          </p>
        </section>

        <section>
          <h3 id="pb-position-label" className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
            Position on the image
          </h3>
          <div role="radiogroup" onKeyDown={radioKeys} aria-labelledby="pb-position-label" className="grid grid-cols-2 gap-1.5">
            {BADGE_POSITIONS.map((p) => (
              <button
                key={p.value}
                type="button"
                role="radio"
                aria-checked={position === p.value}
                tabIndex={position === p.value ? 0 : -1}
                onClick={() => setPosition(p.value)}
                className={`flex items-center gap-2 rounded-md border px-2 py-1.5 text-xs ${
                  position === p.value ? 'border-indigo-500 bg-indigo-50 font-semibold text-indigo-700' : 'border-slate-300 text-slate-600 hover:bg-slate-50'
                }`}
              >
                {/* Small square with a dot in the chosen corner */}
                <span className="relative h-4 w-4 shrink-0 rounded-sm border border-current opacity-70">
                  <span
                    className={`absolute h-1.5 w-1.5 rounded-[1px] bg-current ${p.value.startsWith('top') ? 'top-0.5' : 'bottom-0.5'} ${
                      p.value.endsWith('left') ? 'left-0.5' : 'right-0.5'
                    }`}
                  />
                </span>
                {p.label}
              </button>
            ))}
          </div>
          <p className="mt-1 text-[11px] text-slate-500">
            If your theme shows its own Sale label in the same corner, your badges sit above it and the Sale label moves just below them.
          </p>
        </section>

        <section>
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Preview</h3>
          <div className="relative aspect-square w-40 rounded-lg bg-slate-200">
            <span className="absolute inset-0 flex items-center justify-center text-3xl font-semibold text-slate-400">P</span>
            {/* As on the storefront: the first badge and "+n"; click it to show the rest */}
            <span
              className={`absolute flex gap-1 ${position.startsWith('top') ? 'top-2 flex-col' : 'bottom-2 flex-col-reverse'} ${
                position.endsWith('left') ? 'left-2 items-start' : 'right-2 items-end'
              }`}
              style={{ fontSize: `${size}px` }}
            >
              <span className={`flex items-center gap-1 ${position.endsWith('right') ? 'flex-row' : ''}`}>
                <span style={chipStyle(SAMPLE_BADGES[0])}>{SAMPLE_BADGES[0]}</span>
                <button
                  type="button"
                  onClick={() => setPreviewOpen((o) => !o)}
                  aria-expanded={previewOpen}
                  style={{ ...chipStyle(''), background: 'rgba(17,24,39,.85)', border: 0, cursor: 'pointer' }}
                >
                  {previewOpen ? '−' : `+${SAMPLE_BADGES.length - 1}`}
                </button>
              </span>
              {previewOpen &&
                (position.startsWith('top') ? SAMPLE_BADGES.slice(1) : SAMPLE_BADGES.slice(1).reverse()).map((b) => (
                  <span key={b} style={chipStyle(b)}>
                    {b}
                  </span>
                ))}
            </span>
          </div>
          <p className="mt-1 text-[11px] text-slate-500">Click the +{SAMPLE_BADGES.length - 1} chip to see how the other badges open. Phones show the same.</p>
        </section>
      </div>

      <footer className="flex gap-2 border-t border-slate-200 px-4 py-3">
        <button type="button" onClick={onCancel} className="flex-1 rounded-md border border-slate-300 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50">
          Cancel
        </button>
        <button
          type="button"
          onClick={() => onSave({ font, size, weight, position })}
          className="flex-1 rounded-md bg-indigo-600 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
        >
          Save style
        </button>
      </footer>
    </Dialog>
  )
}
