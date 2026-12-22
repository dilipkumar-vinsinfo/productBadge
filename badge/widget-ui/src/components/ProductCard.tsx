import { useState, type MouseEvent } from 'react'
import type { BadgePosition, CustomColors, Product } from '../types'
import { BadgeChip } from './BadgeChip'
import { CheckIcon, PencilIcon } from './icons'

interface Props {
  product: Product
  badges: string[]
  colors: CustomColors
  /** Corner chosen in Badge style, so the card previews the storefront */
  position: BadgePosition
  currency: string
  selected: boolean
  onToggle: () => void
  onEdit: () => void
  /** Its badges are still being read: shown as loading */
  loading?: boolean
  /** Why editing isn't available now ('' = it is): badges still loading, or the store couldn't be read in full */
  locked?: string
}

/** Badges shown before the "+n" chip, as on the storefront */
const VISIBLE_BADGES = 1

function formatPrice(value: number | undefined, currency: string): string {
  return value == null ? '' : `${currency}${value.toLocaleString('en-IN')}`
}

// The selection checkbox sits top-left, so badges in that corner start below it
const CORNER: Record<BadgePosition, string> = {
  'top-left': 'top-8 left-1.5 items-start',
  'top-right': 'top-1.5 right-1.5 items-end',
  'bottom-left': 'bottom-1.5 left-1.5 items-start',
  'bottom-right': 'bottom-1.5 right-1.5 items-end',
}

export function ProductCard({ product, badges, colors, position, currency, selected, onToggle, onEdit, loading = false, locked = '' }: Props) {
  const [open, setOpen] = useState(false)
  // Tries the small image, then the original, then falls back to the initial
  const [failedImages, setFailedImages] = useState(0)
  const imageSrc = (product.images ?? [product.image, product.imageFallback]).filter(Boolean)[failedImages]
  const extra = badges.length - VISIBLE_BADGES
  const shown = open ? badges : badges.slice(0, VISIBLE_BADGES)
  // Bottom corners open upwards, so the extra badges stay on the image
  const bottom = position.startsWith('bottom')
  const more = bottom ? shown.slice(1).reverse() : shown.slice(1)

  function toggleMore(e: MouseEvent) {
    // Don't also select the card
    e.stopPropagation()
    setOpen((o) => !o)
  }

  return (
    <div
      className={`overflow-hidden rounded-lg border bg-white transition ${
        selected ? 'border-indigo-500 ring-2 ring-indigo-200' : 'border-slate-200 hover:border-slate-300'
      }`}
    >
      <div className="relative aspect-square w-full bg-slate-100">
        <button type="button" onClick={onToggle} className="absolute inset-0 block h-full w-full" aria-pressed={selected} aria-label={`Select ${product.name}`}>
          {imageSrc ? (
            <img src={imageSrc} alt="" loading="lazy" onError={() => setFailedImages((n) => n + 1)} className="h-full w-full object-cover" />
          ) : (
            <span className="flex h-full w-full items-center justify-center text-2xl font-semibold text-slate-400">
              {/* {product.name.slice(0, 1).toUpperCase()} */}
              No image
            </span>
          )}
          <span
            className={`absolute left-1.5 top-1.5 flex h-5 w-5 items-center justify-center rounded border ${
              selected ? 'border-indigo-600 bg-indigo-600 text-white' : 'border-slate-300 bg-white/90 text-transparent'
            }`}
          >
            <CheckIcon />
          </span>
          {product.outOfStock && (
            <span
              className={`absolute ${position === 'bottom-left' ? 'bottom-1.5 right-1.5' : 'bottom-1.5 left-1.5'} rounded bg-slate-900/70 px-1.5 py-0.5 text-[10px] font-medium text-white`}
            >
              Out of stock
            </span>
          )}
        </button>

        {loading && (
          <span className={`absolute z-[1] flex ${CORNER[position]}`}>
            <span className="flex items-center gap-1 rounded bg-white/90 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 shadow-sm">
              <span className="h-2.5 w-2.5 animate-spin rounded-full border-2 border-slate-200 border-t-indigo-500" aria-hidden />
              Loading
            </span>
          </span>
        )}

        {/* Assigned badges in the chosen corner: the first one, then "+n" which shows the rest */}
        {!loading && badges.length > 0 && (
          <span className={`absolute z-[1] flex max-w-[75%] gap-1 ${bottom ? 'flex-col-reverse' : 'flex-col'} ${CORNER[position]}`}>
            <span className={`flex items-center gap-1 ${position.endsWith('right') ? 'flex-row' : ''}`}>
              <BadgeChip label={shown[0]} colors={colors} />
              {extra > 0 && (
                <button
                  type="button"
                  onClick={toggleMore}
                  aria-expanded={open}
                  aria-label={open ? 'Show fewer badges' : `Show ${extra} more badge${extra > 1 ? 's' : ''}`}
                  className="relative rounded bg-slate-900/85 px-1.5 py-0.5 text-[10px] before:absolute before:-inset-2 before:content-[''] font-semibold leading-tight text-white"
                >
                  {open ? '−' : `+${extra}`}
                </button>
              )}
            </span>
            {more.map((b) => (
              <BadgeChip key={b} label={b} colors={colors} />
            ))}
          </span>
        )}
      </div>

      <div className="flex items-start gap-1 p-2">
        <div className="min-w-0 flex-1">
          <p className="truncate text-xs font-semibold text-slate-800" title={product.name}>
            {product.name}
          </p>
          <p className="mt-0.5 flex flex-wrap items-baseline gap-x-1 text-[11px]">
            <span className="text-slate-700">{formatPrice(product.price, currency)}</span>
            {product.onSale && product.labelPrice != null && product.price != null && product.labelPrice > product.price && (
              <s className="text-slate-400">{formatPrice(product.labelPrice, currency)}</s>
            )}
          </p>
        </div>
        <button
          type="button"
          onClick={onEdit}
          disabled={Boolean(locked)}
          className="-mr-1 -mt-1 rounded p-2 text-slate-600 hover:bg-slate-100 hover:text-indigo-600 disabled:cursor-not-allowed disabled:bg-transparent disabled:text-slate-400"
          title={locked || 'Edit badges'}
          aria-label={`Edit badges for ${product.name}`}
        >
          <PencilIcon />
        </button>
      </div>
    </div>
  )
}
