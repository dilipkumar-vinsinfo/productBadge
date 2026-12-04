import {
  BADGE_COLORS,
  CUSTOM_BADGE_COLOR,
  DEFAULT_STYLE,
  FONT_WEIGHTS,
  MAX_BADGES_PER_PRODUCT,
  fontOption,
  letterSpacingFor,
  normalizeColors,
  normalizeStyle,
  textColorFor
} from './badges'
import type { BadgeMap, BadgeStyle, CustomColors } from './types'

// Fixed markers around the whole block, so the extension's uninstall function can find it in the
// store's Header Code and remove exactly this block (and nothing the merchant added). Don't change
// them without updating deluge/uninstall_cleanup.dg.
export const SNIPPET_START = '<!-- PRODUCT-BADGE:START'
export const SNIPPET_END = '<!-- PRODUCT-BADGE:END -->'

/** Badges shown before the "+N" chip (phones and desktop); clicking the chip shows the rest */
const VISIBLE_BADGES = 1

/**
 * Builds the code the admin pastes into Settings → Online Store → Code → Footer Code.
 * The badge map is embedded, so the storefront needs no API or custom field: every product card
 * (any element with data-zs-product-id) gets its badges drawn in the chosen corner of its image,
 * above the theme's own Sale label if that sits in the same corner.
 * Later this string can be pushed with the tp-headercode API instead of pasted by hand.
 */
/** Custom badge lists that only the widget needs; carried in the setup block so every admin gets them */
export interface SnippetSetup {
  customTags: string[]
  defaultTags: string[]
}


export function buildStorefrontSnippet(
  badges: BadgeMap,
  badgeStyle: BadgeStyle = DEFAULT_STYLE,
  customColors: CustomColors = {},
  setup: SnippetSetup = { customTags: [], defaultTags: [] }
): string {
  // Only products that have badges; "<" escaped so a badge name can't close the <script> tag
  const map: BadgeMap = {}
  for (const [id, list] of Object.entries(badges)) if (list.length) map[id] = list.slice(0, MAX_BADGES_PER_PRODUCT)
  const data = JSON.stringify(map).replace(/</g, '\\u003c')
  // Colours of the custom badges in use, each with a readable text colour
  const usedLabels = new Set(Object.values(map).flat().map((b) => b.toLowerCase()))
  const colorMap: Record<string, { bg: string; fg: string }> = {}
  for (const [key, hex] of Object.entries(normalizeColors(customColors))) {
    if (usedLabels.has(key) && !(key in BADGE_COLORS)) colorMap[key] = { bg: hex, fg: textColorFor(hex) }
  }
  const colorData = JSON.stringify(colorMap).replace(/</g, '\\u003c')
  const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ')
  const style = normalizeStyle(badgeStyle)
  // Whole pixels for line height, padding and gaps: fractional sizes (e.g. 24.35px badges with 4.9px gaps)
  // round differently for each badge, so the gaps between stacked badges looked uneven
  const px = (ratio: number) => Math.max(1, Math.round(style.size * ratio))
  const lineHeight = px(1.2)
  const padY = px(0.27)
  const padX = px(0.64)
  const gap = px(0.35)
  const font = fontOption(style.font)
  // Only a chosen Google font is loaded; the store font needs nothing (it inherits the theme's font)
  const fontUrl = font.google ? `https://fonts.googleapis.com/css2?family=${font.google}&display=swap` : ''
  const fontLink = fontUrl ? `<link rel="stylesheet" href="${fontUrl}" data-pb-font>\n` : ''
  // Corner: v is the edge the badges hang from (top/bottom), h the side (left/right)
  const [v, h] = style.position.split('-') as ['top' | 'bottom', 'left' | 'right']
  const otherV = v === 'top' ? 'bottom' : 'top'
  const otherH = h === 'right' ? 'left' : 'right'
  const align = h === 'right' ? 'flex-end' : 'flex-start'
  const gridAlign = h === 'right' ? 'end' : 'start'
  const colorRules = Object.entries(BADGE_COLORS)
    .map(([name, color]) => `  .pb-badges .pb-badge[data-badge="${name}"] { background: ${color}; }`)
    .join('\n')

  return `${SNIPPET_START} Product Badge extension: storefront badges (generated ${stamp} UTC). Managed by the extension: publish from the widget instead of editing. To remove the badges, delete everything from this line down to PRODUCT-BADGE:END. -->
${fontLink}<style>
  /* Font: ${font.label}, ${FONT_WEIGHTS.find((w) => w.value === style.weight)?.label} (${style.weight}), ${style.size}px. Spacing is in em so it scales with the size. */
  .pb-host { position: relative !important; }
  /* Corner: ${style.position} */
  .pb-badges { position: absolute; ${v}: 8px; ${h}: 8px; ${otherV}: auto; ${otherH}: auto; z-index: 5; display: flex; flex-direction: column; align-items: ${align}; gap: ${gap}px; pointer-events: none; font-size: ${style.size}px !important; }
  /* !important and the doubled class so the theme's own span/font rules can't override the chosen style */
  .pb-badges .pb-badge.pb-badge { font-family: ${font.family} !important; font-size: 1em !important; font-weight: ${style.weight} !important; font-style: normal !important; text-transform: none !important; line-height: ${lineHeight}px !important; height: ${lineHeight + padY * 2}px !important; box-sizing: border-box !important; margin: 0 !important; letter-spacing: ${letterSpacingFor(style.weight)} !important; color: #fff; background: ${CUSTOM_BADGE_COLOR}; padding: ${padY}px ${padX}px !important; border-radius: .36em; box-shadow: 0 1px 2px rgba(0,0,0,.2); white-space: nowrap; max-width: 13em; overflow: hidden; text-overflow: ellipsis; }
${colorRules}
  /* Show ${VISIBLE_BADGES} badge and a "+N" chip, so the badges don't cover the product image; clicking it shows the rest */
  .pb-badges .pb-badge.pb-more.pb-more { display: inline-block; pointer-events: auto; cursor: pointer; margin: 0; border: 0; min-width: 0; min-height: 0; background: rgba(17,24,39,.85); color: #fff; -webkit-appearance: none; appearance: none; }
  .pb-badges:not(.pb-open) > span.pb-badge:nth-of-type(n+${VISIBLE_BADGES + 1}) { display: none !important; }
  /* Same on phones and desktop: the first badge and the chip side by side, the other badges open in a column below */
  .pb-badges.pb-has-more { display: grid; grid-template-columns: auto auto; justify-content: ${gridAlign}; justify-items: ${gridAlign}; align-items: center; gap: ${gap}px; }
  .pb-badges.pb-has-more > span.pb-badge:nth-of-type(n+${VISIBLE_BADGES + 1}) { grid-column: 1 / -1; }
  /* The first badge, then the "+n" chip after it (every corner) */
  .pb-badges.pb-has-more > .pb-more { order: 1; }
  /* The other badges open ${v === 'top' ? 'below the first one (top corner)' : 'above the first one, so they stay on the image (bottom corner)'} */
  .pb-badges.pb-has-more > span.pb-badge:nth-of-type(n+${VISIBLE_BADGES + 1}) { order: ${v === 'top' ? 2 : -1}; }
  @media (max-width: 767px) {
    /* Phones: the same layout, a little closer to the edge and narrower so it fits small cards */
    .pb-badges { ${v}: 6px; ${h}: 6px; }
    .pb-badges .pb-badge.pb-badge { max-width: 9em; }
  }
</style>
<script>
(function () {
  var BADGES = ${data};
  var COLORS = ${colorData};
  var FONT_URL = ${JSON.stringify(fontUrl)};
  var VERTICAL = ${JSON.stringify(v)};
  var GAP = ${gap};

  // Loads the chosen Google font from here too, in case the store drops the <link> tag above
  if (FONT_URL && !document.querySelector('link[data-pb-font]')) {
    var link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = FONT_URL;
    link.setAttribute('data-pb-font', '');
    document.head.appendChild(link);
  }

  // Climbs from an element marked with data-zs-product-id to the card that holds its image
  function cardFor(el) {
    var node = el;
    for (var i = 0; i < 6 && node && node !== document.body; i++) {
      if (node.querySelector && node.querySelector('img')) return node;
      node = node.parentElement;
    }
    return null;
  }

  function draw(card, list) {
    var img = card.querySelector('img');
    if (!img) return;
    var host = img.parentElement;
    if (host.querySelector(':scope > .pb-badges')) return;
    host.classList.add('pb-host');
    var box = document.createElement('div');
    box.className = 'pb-badges';
    var shown = list.slice(0, ${MAX_BADGES_PER_PRODUCT});
    shown.forEach(function (b) {
      var span = document.createElement('span');
      span.className = 'pb-badge';
      var key = String(b).toLowerCase();
      span.setAttribute('data-badge', key);
      // Custom badge colours (presets are styled by the CSS rules above)
      if (COLORS[key]) { span.style.background = COLORS[key].bg; span.style.color = COLORS[key].fg; }
      span.textContent = b;
      box.appendChild(span);
    });
    // "+N" chip after the first badge; the CSS above places it and hides the rest until it's clicked
    var extra = shown.length - ${VISIBLE_BADGES};
    if (extra > 0) {
      box.classList.add('pb-has-more');
      var more = document.createElement('button');
      more.type = 'button';
      more.className = 'pb-badge pb-more';
      var label = '+' + extra;
      more.textContent = label;
      more.setAttribute('aria-expanded', 'false');
      more.setAttribute('aria-label', 'Show ' + extra + ' more badge' + (extra > 1 ? 's' : ''));
      function toggle(e) {
        // The card is usually a link to the product: don't open it
        e.preventDefault();
        e.stopPropagation();
        var open = box.classList.toggle('pb-open');
        more.textContent = open ? '\\u2212' : label;
        more.setAttribute('aria-expanded', String(open));
        more.setAttribute('aria-label', open ? 'Show fewer badges' : 'Show ' + extra + ' more badge' + (extra > 1 ? 's' : ''));
        // The box got taller or shorter: move the theme's Sale label to match
        makeRoom(box);
      }
      // Pressing the mouse would focus the button, and the browser can then scroll the card's
      // snap strip or image box to it, moving the card before the click lands: keep focus away
      more.addEventListener('mousedown', function (e) { e.preventDefault(); e.stopPropagation(); });
      // Touch: themes zoom the image on hover, and phones spend the first tap on that hover
      // (no click), so the chip needed two taps. Handle the tap itself; preventDefault on touchend
      // also cancels the hover and the click that would follow. A swipe across the chip is ignored.
      var touchX = 0, touchY = 0;
      more.addEventListener('touchstart', function (e) {
        var t = e.touches[0];
        touchX = t.clientX; touchY = t.clientY;
        e.stopPropagation();
      }, { passive: true });
      more.addEventListener('touchend', function (e) {
        var t = e.changedTouches[0];
        if (Math.abs(t.clientX - touchX) > 10 || Math.abs(t.clientY - touchY) > 10) return;
        toggle(e);
      });
      // Mouse and keyboard (Enter / Space)
      more.addEventListener('click', toggle);
      box.appendChild(more);
    }
    box.__pbCard = card;
    host.appendChild(box);
    makeRoom(box);
  }

  // The theme's own labels on the image (e.g. Zoho's Sale label): small positioned elements with
  // short text, no buttons or links, in the same half of the image as our badges and overlapping
  // them sideways. Rather than relying on the theme's class names (they differ per theme), they are
  // found by position, so this works for any theme.
  function themeLabels(box, host, card) {
    var b = box.getBoundingClientRect();
    var area = host.getBoundingClientRect();
    var mid = (area.top + area.bottom) / 2;
    var found = [];
    card.querySelectorAll('*').forEach(function (el) {
      if (el === box || box.contains(el) || el.contains(box)) return;
      var cs = getComputedStyle(el);
      if (cs.position !== 'absolute') return;
      if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) return;
      var text = (el.textContent || '').trim();
      if (!text || text.length > 40 || el.querySelector('button, a, input, select, textarea, img')) return;
      if (el.matches('button, a')) return;
      var r = el.getBoundingClientRect();
      if (!r.width || !r.height || r.bottom <= area.top || r.top >= area.bottom) return;
      // Skip overlays and bars that span the image
      if (r.width > area.width * 0.7 || r.height > area.height * 0.35) return;
      if ((VERTICAL === 'top') !== ((r.top + r.bottom) / 2 < mid)) return;
      if (r.right <= b.left || r.left >= b.right) return;
      found.push({ el: el, r: r });
    });
    // A label nested inside another found label moves with it
    return found.filter(function (f) {
      return !found.some(function (g) { return g !== f && g.el.contains(f.el); });
    });
  }

  // Keeps our badges on top and the theme's label (Sale etc.) just below them, in the same corner.
  // Uses the CSS translate property, so the theme's own top/left/transform values stay untouched.
  function makeRoom(box) {
    var host = box.parentElement, card = box.__pbCard;
    if (!host || !card) return;
    // Measure from the original places
    box.style.translate = '';
    (box.__pbMoved || []).forEach(function (el) { el.style.translate = ''; });
    box.__pbMoved = [];
    var b = box.getBoundingClientRect();
    if (!b.width) return;
    var labels = themeLabels(box, host, card);
    if (!labels.length) return;
    var top = Math.min.apply(null, labels.map(function (f) { return f.r.top; }));
    if (VERTICAL === 'top') {
      // Badges stay in the corner; the labels move down below them
      var down = Math.ceil(b.bottom + GAP - top);
      if (down > 0) labels.forEach(function (f) {
        f.el.style.translate = '0 ' + down + 'px';
        box.__pbMoved.push(f.el);
      });
    } else {
      // Bottom corners: the labels keep their place at the edge; the badges rise above them
      var up = Math.ceil(b.bottom - (top - GAP));
      if (up > 0) box.style.translate = '0 -' + up + 'px';
    }
  }

  function process() {
    document.querySelectorAll('[data-zs-product-id]').forEach(function (el) {
      var list = BADGES[el.getAttribute('data-zs-product-id')];
      var card = list && cardFor(el);
      if (card) draw(card, list);
    });
    // Labels can appear or move after our badges (theme scripts, filters, resize)
    document.querySelectorAll('.pb-badges').forEach(makeRoom);
  }

  function start() {
    process();
    // Product grids can load or re-render after the page (filters, infinite scroll)
    var timer;
    new MutationObserver(function () { clearTimeout(timer); timer = setTimeout(process, 300); })
      .observe(document.body, { childList: true, subtree: true });
    // Sizes change when the layout switches (phone/desktop), the chosen font arrives, or images load
    var resizeTimer;
    window.addEventListener('resize', function () { clearTimeout(resizeTimer); resizeTimer = setTimeout(process, 200); });
    window.addEventListener('load', process);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(process);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
</script>
${SNIPPET_END}`
}
