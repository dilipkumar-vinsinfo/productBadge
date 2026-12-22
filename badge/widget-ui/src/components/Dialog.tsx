import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react'

interface Props {
  label: string
  /** Escape closes the dialog the same way as its Cancel button */
  onClose: () => void
  children: ReactNode
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])'

/**
 * Full-panel dialog used by every screen that opens over the products: moves focus in when it opens, keeps Tab inside,
 * closes on Escape and gives focus back to the button that opened it (or the page title when that button is gone).
 */
export function Dialog({ label, onClose, children }: Props) {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null
    ref.current?.focus()
    return () => {
      // After the screen behind has updated: the opener may be disabled or removed by the change just made
      setTimeout(() => {
        const usable = opener && opener !== document.body && opener.isConnected && !(opener as HTMLButtonElement).disabled
        ;(usable ? opener : document.getElementById('badgecraft-title'))?.focus()
      })
    }
  }, [])

  function onKeyDown(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.stopPropagation()
      onClose()
      return
    }
    if (e.key !== 'Tab' || !ref.current) return
    const items = [...ref.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.getClientRects().length)
    if (!items.length) return
    const first = items[0]
    const last = items[items.length - 1]
    const active = document.activeElement
    if (e.shiftKey && (active === first || active === ref.current)) {
      e.preventDefault()
      last.focus()
    } else if (!e.shiftKey && active === last) {
      e.preventDefault()
      first.focus()
    }
  }

  return (
    <div ref={ref} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1} onKeyDown={onKeyDown} className="fixed inset-0 z-20 bg-white outline-none">
      <div className="mx-auto flex h-full w-full max-w-2xl flex-col">{children}</div>
    </div>
  )
}

/** Arrow keys move between the options of a radio group, as in any native one */
export function radioKeys(e: KeyboardEvent<HTMLElement>) {
  const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]
  if (!step) return
  const options = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')]
  const at = options.indexOf(document.activeElement as HTMLElement)
  if (at < 0) return
  e.preventDefault()
  const next = options[(at + step + options.length) % options.length]
  next.focus()
  next.click()
}
