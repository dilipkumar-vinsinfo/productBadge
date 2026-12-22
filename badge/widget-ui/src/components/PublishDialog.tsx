import { useMemo, useRef, useState } from 'react'
import { buildStorefrontSnippet, type SnippetSetup } from '../storefrontSnippet'
import type { BadgeMap, BadgeStyle, CustomColors } from '../types'
import { Dialog } from './Dialog'
import { CloseIcon } from './icons'

interface Props {
  badges: BadgeMap
  colors: CustomColors
  style: BadgeStyle
  setup: SnippetSetup
  /** productId → variant ids (themes that show variant pictures) */
  variants: Record<string, string[]>
  /** When this exact code was copied (ISO time); undefined when it wasn't, or the badges changed since */
  copiedAt?: string
  /** When the admin last confirmed a publish (ISO time) */
  publishedAt?: string
  /** The published code is the same as this one */
  upToDate: boolean
  /** The code really reached the clipboard. This alone doesn't count as published */
  onCopied: () => void
  /** The admin confirms the copied code is pasted and live */
  onPublished: () => void
  onClose: () => void
}

function when(iso?: string) {
  return iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : ''
}

// Zoho's header-code API isn't available to extensions yet, so the admin pastes the generated code by hand.
// The widget can't see that happen: "Published" is recorded only when the admin confirms it here.
export function PublishDialog({ badges, colors, style, setup, variants, copiedAt, publishedAt, upToDate, onCopied, onPublished, onClose }: Props) {
  const code = useMemo(() => buildStorefrontSnippet(badges, style, colors, setup, variants), [badges, style, colors, setup, variants])
  const count = Object.values(badges).filter((l) => l.length).length
  const textRef = useRef<HTMLTextAreaElement>(null)
  /** 'manual': the browser blocked copying, so the code is selected for Ctrl+C */
  const [result, setResult] = useState<'' | 'copied' | 'manual'>('')

  function succeeded() {
    setResult('copied')
    onCopied()
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(code)
      succeeded()
      return
    } catch {
      // The Clipboard API is often blocked inside Zoho's frame: select the text instead
    }
    const el = textRef.current
    if (!el) return
    el.focus()
    el.select()
    let copied = false
    try {
      copied = document.execCommand('copy')
    } catch {
      /* blocked too */
    }
    // When it works, the textarea's own copy event (onCopy) has recorded it
    if (!copied) setResult('manual')
  }

  return (
    <Dialog label="Publish to storefront" onClose={onClose}>
      <header className="flex items-start gap-2 border-b border-slate-200 px-4 py-3">
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold text-slate-900">Publish to storefront</h2>
          <p className="text-xs text-slate-500">
            {count} {count === 1 ? 'product has' : 'products have'} badges · code size {(code.length / 1024).toFixed(1)} KB
          </p>
        </div>
        <button type="button" onClick={onClose} className="rounded p-2 text-slate-500 hover:bg-slate-100" aria-label="Close">
          <CloseIcon />
        </button>
      </header>

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-4">
        <dl className="grid grid-cols-2 gap-2 text-[11px]">
          <div className="rounded-md bg-slate-50 px-2 py-1.5">
            <dt className="text-slate-500">This code</dt>
            <dd className="font-semibold text-slate-800">{copiedAt ? `Copied ${when(copiedAt)}` : 'Not copied yet'}</dd>
          </div>
          <div className="rounded-md bg-slate-50 px-2 py-1.5">
            <dt className="text-slate-500">Storefront</dt>
            <dd className="font-semibold text-slate-800">
              {publishedAt ? `${upToDate ? 'Published' : 'Older code published'} ${when(publishedAt)}` : 'Not published yet'}
            </dd>
          </div>
        </dl>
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
          <li>
            Refresh your storefront to see the badges, then come back and click <b>Mark as published</b>.
          </li>
        </ol>
        <p className="text-[11px] text-slate-500">
          The code holds the badges as they are now. After changing badges or the style, publish again and paste the new code.
        </p>
        <textarea
          ref={textRef}
          readOnly
          value={code}
          onFocus={(e) => e.currentTarget.select()}
          onCopy={(e) => {
            // Only a copy of the whole code counts
            const el = e.currentTarget
            if (el.selectionEnd - el.selectionStart >= el.value.length) succeeded()
          }}
          className="h-56 w-full resize-none rounded-md border border-slate-300 bg-slate-50 p-2 font-mono text-[10px] leading-snug text-slate-700"
          aria-label="Storefront code"
        />
        <p role="status" className={`text-[11px] ${result === 'manual' ? 'text-amber-700' : 'text-slate-600'}`}>
          {result === 'manual' && "The browser blocked copying, so nothing was copied. The code is selected: press Ctrl+C (Cmd+C on Mac)."}
          {result === 'copied' && 'Copied. Paste it in Header Code and publish your store.'}
        </p>
      </div>

      <footer className="flex flex-wrap gap-2 border-t border-slate-200 px-4 py-3">
        <button type="button" onClick={copy} className="min-w-28 flex-1 rounded-md bg-indigo-600 px-2 py-2 text-xs font-semibold text-white hover:bg-indigo-700">
          {result === 'copied' ? 'Copy again' : 'Copy code'}
        </button>
        <button
          type="button"
          onClick={onPublished}
          disabled={!copiedAt || upToDate}
          title={upToDate ? 'This code is already marked as published' : copiedAt ? undefined : 'Copy the code first'}
          className="min-w-28 flex-1 rounded-md border border-indigo-600 px-2 py-2 text-xs font-semibold text-indigo-700 hover:bg-indigo-50 disabled:cursor-not-allowed disabled:border-slate-300 disabled:bg-slate-100 disabled:text-slate-500"
        >
          {upToDate ? 'Published' : 'Mark as published'}
        </button>
      </footer>
    </Dialog>
  )
}
