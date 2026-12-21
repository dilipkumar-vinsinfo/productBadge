import { useMemo, useRef, useState } from 'react'
import { buildStorefrontSnippet, type SnippetSetup } from '../storefrontSnippet'
import type { BadgeMap, BadgeStyle, CustomColors } from '../types'
import { CloseIcon } from './icons'

interface Props {
  badges: BadgeMap
  colors: CustomColors
  style: BadgeStyle
  setup: SnippetSetup
  /** productId → variant ids (themes that show variant pictures) */
  variants: Record<string, string[]>
  /** Called when the admin copies the code: the widget records it as published */
  onCopied: () => void
  onClose: () => void
}

// Zoho's header-code API isn't available to extensions yet, so the admin pastes the generated code by hand.
export function PublishDialog({ badges, colors, style, setup, variants, onCopied, onClose }: Props) {
  const code = useMemo(() => buildStorefrontSnippet(badges, style, colors, setup, variants), [badges, style, colors, setup, variants])
  const count = Object.values(badges).filter((l) => l.length).length
  const textRef = useRef<HTMLTextAreaElement>(null)
  const [copied, setCopied] = useState<'' | 'done' | 'select'>('')

  async function copy() {
    try {
      await navigator.clipboard.writeText(code)
      setCopied('done')
      onCopied()
      return
    } catch {
      // The Clipboard API is often blocked inside Zoho's frame: select the text instead
    }
    const el = textRef.current
    if (!el) return
    el.focus()
    el.select()
    setCopied(document.execCommand('copy') ? 'done' : 'select')
    onCopied()
  }

  return (
    <div className="fixed inset-0 z-20 flex flex-col bg-white" role="dialog" aria-modal="true" aria-label="Publish to storefront">
      <header className="flex items-start gap-2 border-b border-slate-200 px-4 py-3">
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold text-slate-900">Publish to storefront</h2>
          <p className="text-xs text-slate-500">
            {count} {count === 1 ? 'product has' : 'products have'} badges · code size {(code.length / 1024).toFixed(1)} KB
          </p>
        </div>
        <button type="button" onClick={onClose} className="rounded p-1 text-slate-500 hover:bg-slate-100" aria-label="Close">
          <CloseIcon />
        </button>
      </header>

      <div className="flex-1 space-y-3 overflow-y-auto px-4 py-4">
        <ol className="list-decimal space-y-1 pl-4 text-xs text-slate-700">
          <li>
            Click <b>Copy code</b>.
          </li>
          <li>
            In Commerce, open <b>Settings → Online Store → Code → Header Code</b>.
          </li>
          <li>
            Replace any earlier <i>PRODUCT-BADGE</i> block (from <code>PRODUCT-BADGE:START</code> to <code>PRODUCT-BADGE:END</code>), paste, and click{' '}
            <b>Save</b>.
          </li>
          <li>
            Open the <b>Customizer</b> (Online Store → Customize) and click <b>Publish</b>, so the live store picks up the new code.
          </li>
          <li>Refresh your storefront: the badges show on the product cards.</li>
        </ol>
        <p className="text-[11px] text-slate-500">
          The code holds the badges as they are now. After changing badges or the style, publish again and paste the new code.
        </p>
        <textarea
          ref={textRef}
          readOnly
          value={code}
          onFocus={(e) => e.currentTarget.select()}
          className="h-56 w-full resize-none rounded-md border border-slate-300 bg-slate-50 p-2 font-mono text-[10px] leading-snug text-slate-700"
          aria-label="Storefront code"
        />
        {copied === 'select' && <p className="text-[11px] text-amber-700">Copying is blocked here. The code is selected: press Ctrl+C (Cmd+C on Mac).</p>}
      </div>

      <footer className="flex gap-2 border-t border-slate-200 px-4 py-3">
        <button type="button" onClick={onClose} className="flex-1 rounded-md border border-slate-300 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50">
          Close
        </button>
        <button type="button" onClick={copy} className="flex-1 rounded-md bg-indigo-600 py-2 text-xs font-semibold text-white hover:bg-indigo-700">
          {copied === 'done' ? 'Copied ✓' : 'Copy code'}
        </button>
      </footer>
    </div>
  )
}
