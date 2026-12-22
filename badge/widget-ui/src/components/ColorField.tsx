import { useEffect, useState } from 'react'
import { radioKeys } from './Dialog'
import { normalizeHex, textColorFor } from '../badges'

// Ready-made colours: tap one to use it. Rows go from strong to dark shades of each hue.
const PALETTE: { name: string; hex: string }[] = [
  { name: 'Red', hex: '#ef4444' },
  { name: 'Orange', hex: '#f97316' },
  { name: 'Amber', hex: '#f59e0b' },
  { name: 'Yellow', hex: '#facc15' },
  { name: 'Lime', hex: '#84cc16' },
  { name: 'Green', hex: '#22c55e' },
  { name: 'Emerald', hex: '#10b981' },
  { name: 'Teal', hex: '#14b8a6' },
  { name: 'Cyan', hex: '#06b6d4' },
  { name: 'Sky', hex: '#0ea5e9' },
  { name: 'Blue', hex: '#3b82f6' },
  { name: 'Indigo', hex: '#6366f1' },
  { name: 'Violet', hex: '#8b5cf6' },
  { name: 'Purple', hex: '#a855f7' },
  { name: 'Pink', hex: '#ec4899' },
  { name: 'Rose', hex: '#f43f5e' },
  { name: 'Dark red', hex: '#991b1b' },
  { name: 'Brown', hex: '#92400e' },
  { name: 'Olive', hex: '#3f6212' },
  { name: 'Dark green', hex: '#166534' },
  { name: 'Navy', hex: '#1e3a8a' },
  { name: 'Plum', hex: '#6b21a8' },
  { name: 'Maroon', hex: '#831843' },
  { name: 'Gold', hex: '#ca8a04' },
  { name: 'Black', hex: '#111827' },
  { name: 'Charcoal', hex: '#334155' },
  { name: 'Grey', hex: '#64748b' },
  { name: 'Silver', hex: '#cbd5e1' },
  { name: 'White', hex: '#ffffff' },
  { name: 'Cream', hex: '#fef3c7' },
  { name: 'Mint', hex: '#d1fae5' },
  { name: 'Baby blue', hex: '#dbeafe' }
]

interface Props {
  id: string
  value: string
  /** Called with a normalized "#rrggbb" whenever a valid colour is chosen */
  onChange: (hex: string) => void
  /** Reports whether the typed hex code is valid, so the parent can block saving */
  onValidityChange?: (valid: boolean) => void
}

export function ColorField({ id, value, onChange, onValidityChange }: Props) {
  const [text, setText] = useState(value)
  const [invalid, setInvalid] = useState(false)
  const current = normalizeHex(value)

  // Follow outside changes (palette, picker, switching badges)
  useEffect(() => {
    setText(value)
    setInvalid(false)
  }, [value])

  useEffect(() => {
    onValidityChange?.(!invalid)
  }, [invalid, onValidityChange])

  function typed(next: string) {
    setText(next)
    const hex = normalizeHex(next)
    setInvalid(!hex)
    if (hex) onChange(hex)
  }

  return (
    <div>
      <div className="grid grid-cols-8 gap-1.5" role="radiogroup" onKeyDown={radioKeys} aria-label="Badge colours">
        {PALETTE.map((c, i) => {
          const selected = current === c.hex
          return (
            <button
              key={c.hex}
              type="button"
              role="radio"
              aria-checked={selected}
              tabIndex={selected || (i === 0 && !PALETTE.some((x) => x.hex === current)) ? 0 : -1}
              aria-label={c.name}
              title={`${c.name} ${c.hex}`}
              onClick={() => onChange(c.hex)}
              className={`flex h-7 w-full items-center justify-center rounded border text-[11px] font-bold ${
                selected ? 'border-slate-900 ring-2 ring-indigo-400 ring-offset-1' : 'border-slate-200 hover:scale-110'
              }`}
              style={{ background: c.hex, color: textColorFor(c.hex) }}
            >
              {selected ? '✓' : ''}
            </button>
          )
        })}
      </div>
      <div className="mt-2 flex items-center gap-2">
        <label htmlFor={`${id}-swatch`} className="sr-only">
          Custom colour
        </label>
        <input
          id={`${id}-swatch`}
          type="color"
          value={current ?? '#334155'}
          onChange={(e) => onChange(e.target.value)}
          className="h-7 w-9 cursor-pointer rounded border border-slate-300 bg-white p-0.5"
          title="Choose any other colour"
        />
        <label htmlFor={`${id}-hex`} className="sr-only">
          Hex code
        </label>
        <input
          id={`${id}-hex`}
          value={text}
          onChange={(e) => typed(e.target.value)}
          placeholder="#334155"
          maxLength={7}
          spellCheck={false}
          aria-invalid={invalid}
          className={`w-24 rounded-md border px-2 py-1 font-mono text-xs outline-none focus:ring-2 ${
            invalid ? 'border-rose-500 focus:ring-rose-100' : 'border-slate-300 focus:border-indigo-500 focus:ring-indigo-100'
          }`}
        />
        <span
          className="ml-auto rounded px-1.5 py-0.5 text-[10px] font-semibold"
          style={{ background: current ?? '#334155', color: textColorFor(value) }}
          aria-hidden="true"
        >
          Aa
        </span>
      </div>
      {invalid && <p role="alert" className="mt-1 text-[11px] text-rose-600">Use a hex code like #E11D48 or #e1d.</p>}
    </div>
  )
}
