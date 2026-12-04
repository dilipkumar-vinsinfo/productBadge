import { badgeColor, textColorFor } from '../badges'
import type { CustomColors } from '../types'

interface Props {
  label: string
  size?: 'xs' | 'sm'
  /** Custom badge colours; presets use their fixed colours */
  colors?: CustomColors
}

export function BadgeChip({ label, size = 'xs', colors }: Props) {
  const sizing = size === 'xs' ? 'px-1.5 py-0.5 text-[10px]' : 'px-2 py-0.5 text-xs'
  const background = badgeColor(label, colors)
  // Presets keep white text, as on the storefront; custom colours get whichever text reads better
  const custom = colors?.[label.toLowerCase()]
  return (
    <span
      className={`inline-block max-w-full truncate rounded font-semibold leading-tight shadow-sm ${sizing}`}
      style={{ background, color: custom ? textColorFor(custom) : '#ffffff' }}
    >
      {label}
    </span>
  )
}
