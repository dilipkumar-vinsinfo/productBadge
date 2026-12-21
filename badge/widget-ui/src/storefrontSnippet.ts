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
 * Builds the code the admin pastes into Settings → Online Store → Code → Header Code.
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
  setup: SnippetSetup = { customTags: [], defaultTags: [] },
  /** productId → its variant ids: some themes show variant pictures (".../variant-images/<variant id>-...") */
  variants: Record<string, string[]> = {}
): string {
  // Only products that have badges; "<" escaped so a badge name can't close the <script> tag
  const map: BadgeMap = {}
  for (const [id, list] of Object.entries(badges)) if (list.length) map[id] = list.slice(0, MAX_BADGES_PER_PRODUCT)
  const data = JSON.stringify(map).replace(/</g, '\\u003c')
  // Variant id → product id, for the badged products only
  const variantMap: Record<string, string> = {}
  for (const id of Object.keys(map)) for (const v of variants[id] || []) if (v && v !== id) variantMap[v] = id
  const variantData = JSON.stringify(variantMap)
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

  return `${SNIPPET_START} BadgeCraft extension: storefront badges (generated ${stamp} UTC). Managed by the extension: publish from the widget instead of editing. To remove the badges, delete everything from this line down to PRODUCT-BADGE:END. -->
${fontLink}<style>
  /* Font: ${font.label}, ${FONT_WEIGHTS.find((w) => w.value === style.weight)?.label} (${style.weight}), ${style.size}px. Spacing is in em so it scales with the size. */
  .pb-host { position: relative !important; }
  [data-zc-theme-product-card] picture.pb-host {
    display: block !important;
    width: 100% !important;
    height: 100% !important;
  }
  /* Corner: ${style.position} */
  .pb-badges { position: absolute; ${v}: 8px; ${h}: 8px; ${otherV}: auto; ${otherH}: auto; z-index: 20; display: flex; flex-direction: column; align-items: ${align}; gap: ${gap}px; pointer-events: none; font-size: ${style.size}px !important; }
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
  var VARIANTS = ${variantData};
  var FONT_URL = ${JSON.stringify(fontUrl)};
  var VERTICAL = ${JSON.stringify(v)};
  var HORIZONTAL = ${JSON.stringify(h)};
  var GAP = ${gap};

  // Loads the chosen Google font from here too, in case the store drops the <link> tag above
  if (FONT_URL && !document.querySelector('link[data-pb-font]')) {
    var link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = FONT_URL;
    link.setAttribute('data-pb-font', '');
    document.head.appendChild(link);
  }

  // ---------- Finding product images (any theme) ----------
  // Works from the product images themselves instead of a theme's class names: every Zoho product picture
  // address contains the product id (".../product-images/<product id>-name-w320.webp"). So the same code finds
  // listing cards (PLP, home page sections, related products), the product page gallery (PDP) and Quick View,
  // whatever theme is active. Elements carrying a product id attribute are used when an address has no id.
  var ID_IN_URL = new RegExp('/(product|variant)-images/([0-9]{6,})-');
  var ID_ATTRS = '[data-zs-product-id], [data-zc-product-id], [data-product-id]';
  var MODALS = 'dialog, [role="dialog"], [aria-modal="true"], product-quick-view, [data-zc-theme-modal], [data-zc-theme-quick-view], .modal, .quick-view, .quickview';
  var MIN_SIDE = 70; // smaller pictures are thumbnails, cart and search rows: no badges there

  function sourcesOf(img) {
    var list = [img.currentSrc, img.getAttribute('src'), img.getAttribute('data-src'), img.getAttribute('srcset'), img.getAttribute('data-srcset')];
    var picture = img.parentElement && img.parentElement.tagName === 'PICTURE' ? img.parentElement : null;
    if (picture) picture.querySelectorAll('source').forEach(function (s) { list.push(s.getAttribute('srcset'), s.getAttribute('data-srcset')); });
    return list;
  }

  function idOf(img) {
    var list = sourcesOf(img);
    for (var i = 0; i < list.length; i++) {
      var m = String(list[i] || '').match(ID_IN_URL);
      if (m) return m[1] === 'variant' ? VARIANTS[m[2]] || m[2] : m[2];
    }
    var owner = img.closest(ID_ATTRS);
    if (owner) return owner.getAttribute('data-zs-product-id') || owner.getAttribute('data-zc-product-id') || owner.getAttribute('data-product-id') || '';
    return '';
  }

  // Shown on screen at all (it may still be scrolled out of a carousel: those slides get badges too)
  function rendered(el) {
    if (!el.getClientRects().length) return false;
    for (var n = el; n && n !== document.documentElement; n = n.parentElement) {
      var cs = getComputedStyle(n);
      if (cs.display === 'none' || cs.visibility === 'hidden') return false;
    }
    return true;
  }

  // The box the picture fills: climbs while the parent is the same size as the picture, so the badges sit in
  // the image frame (above hover images and overlays inside it) and not in a wider card or gallery.
  function frameOf(img, stop) {
    var r = img.getBoundingClientRect();
    var frame = img.parentElement;
    for (var n = img.parentElement; n && n !== stop && n !== document.body; n = n.parentElement) {
      var p = n.getBoundingClientRect();
      var same = Math.abs(p.left - r.left) < 3 && Math.abs(p.top - r.top) < 3 && Math.abs(p.right - r.right) < 3 && Math.abs(p.bottom - r.bottom) < 3;
      if (!same) break;
      frame = n;
    }
    // Inline or "contents" boxes can't hold positioned badges: use the nearest block around them
    while (frame && frame !== document.body) {
      var d = getComputedStyle(frame).display;
      if (d !== 'inline' && d !== 'contents') break;
      frame = frame.parentElement;
    }
    return frame || img.parentElement;
  }

  // Area of the picture not cut off by a scrolling or clipping box around it (carousel slides out of view: 0)
  function shownArea(img, r) {
    var L = r.left, T = r.top, R = r.right, B = r.bottom;
    for (var n = img.parentElement; n && n !== document.body && R > L && B > T; n = n.parentElement) {
      var cs = getComputedStyle(n);
      if (cs.overflowX === 'visible' && cs.overflowY === 'visible') continue;
      var p = n.getBoundingClientRect();
      L = Math.max(L, p.left); T = Math.max(T, p.top); R = Math.min(R, p.right); B = Math.min(B, p.bottom);
    }
    return R > L && B > T ? (R - L) * (B - T) : 0;
  }

  // True when two pictures sit close together in the page structure (same gallery or card)
  function near(a, b) {
    var up = a;
    for (var i = 0; i < 9 && up; i++, up = up.parentElement) if (up.contains(b)) return true;
    return false;
  }

  function overlap(a, b) {
    var w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
    var h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
    return w > 0 && h > 0 ? w * h : 0;
  }

  // Every place a badged product's picture is shown: one entry per frame
  function findTargets() {
    var groups = new Map(); // "modal|id" -> pictures
    document.querySelectorAll('img').forEach(function (img) {
      if (img.closest('.pb-badges')) return;
      var id = idOf(img);
      if (!id || !Array.isArray(BADGES[id])) return;
      var r = img.getBoundingClientRect();
      if (r.width < MIN_SIDE || r.height < MIN_SIDE || !rendered(img)) return;
      var modal = img.closest(MODALS);
      var key = id + '|' + (modal ? modal.__pbKey || (modal.__pbKey = Math.random().toString(36).slice(2)) : 'page');
      if (!groups.has(key)) groups.set(key, { id: id, modal: modal, items: [] });
      groups.get(key).items.push({ img: img, r: r, area: r.width * r.height, shown: shownArea(img, r) });
    });
    var targets = [];
    groups.forEach(function (g) {
      // Most visible first (the current carousel slide, the main picture before thumbnails); ties keep page order,
      // so in a grid gallery the first picture wins
      g.items.sort(function (a, b) { return b.shown - a.shown || b.area - a.area; });
      var chosen = [];
      g.items.forEach(function (it) {
        for (var i = 0; i < chosen.length; i++) {
          var c = chosen[i];
          // Same spot (hover picture stacked on the main one)
          if (overlap(c.r, it.r) > 0.5 * Math.min(c.area, it.area)) return;
          // Another picture of the same product in the same gallery or card: thumbnails, other slides
          if (near(c.img, it.img)) return;
        }
        var frame = frameOf(it.img, g.modal);
        if (chosen.some(function (c) { return c.frame === frame; })) return;
        chosen.push({ img: it.img, r: it.r, area: it.area, frame: frame });
      });
      chosen.forEach(function (c) { targets.push({ id: g.id, frame: c.frame, img: c.img }); });
    });
    return targets;
  }

  function removeBox(box) {
    (box.__pbMoved || []).forEach(function (el) { el.style.translate = ''; });
    box.remove();
  }

  function draw(host, id, list, img) {
    if (getComputedStyle(host).position === 'static') host.classList.add('pb-host');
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
      // Keep focus (and any scroll the browser would do to it) away from the card
      more.addEventListener('mousedown', function (e) { e.preventDefault(); e.stopPropagation(); });
      // Touch: themes zoom the image on hover, and phones spend the first tap on that hover; handle the tap
      // itself (a swipe across the chip is ignored)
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
      more.addEventListener('click', toggle);
      box.appendChild(more);
    }
    // The card around the frame, where the theme's own labels (Sale etc.) are looked for
    var card = host;
    for (var k = 0; k < 3 && card.parentElement && card.parentElement !== document.body; k++) card = card.parentElement;
    box.__pbCard = card;
    box.__pbImg = img;
    box.__pbId = id;
    box.setAttribute('data-pb-id', id);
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

  // The theme's small buttons and icons over the picture (wishlist heart, compare, quick view) in our corner
  function themeIcons(box, area, card) {
    var b = box.getBoundingClientRect();
    var found = [];
    card.querySelectorAll('button, a, [role="button"], svg').forEach(function (el) {
      if (box.contains(el)) return;
      var target = el.tagName.toLowerCase() === 'svg' ? (el.closest('button, a, [role="button"]') || el) : el;
      if (target.contains(box)) return;
      var r = target.getBoundingClientRect();
      if (!r.width || !r.height) return;
      // Small things only: links or overlays covering the whole picture are not in the way
      if (r.width > area.width * 0.5 || r.height > area.height * 0.4) return;
      if (r.bottom <= area.top || r.top >= area.bottom || r.right <= area.left || r.left >= area.right) return;
      if (r.right <= b.left || r.left >= b.right || r.bottom <= b.top || r.top >= b.bottom) return;
      var cs = getComputedStyle(target);
      if (cs.display === 'none' || cs.visibility === 'hidden') return;
      found.push(r);
    });
    return found;
  }

  // Keeps our badges on top and the theme's label (Sale etc.) just below them, in the same corner.
  // Uses the CSS translate property, so the theme's own top/left/transform values stay untouched.
  // Where the picture's pixels really are: with object-fit contain the picture is letterboxed inside its box
  function pictureRect(img) {
    var r = img.getBoundingClientRect();
    var fit = getComputedStyle(img).objectFit;
    if ((fit === 'contain' || fit === 'scale-down') && img.naturalWidth && img.naturalHeight) {
      var k = Math.min(r.width / img.naturalWidth, r.height / img.naturalHeight);
      if (fit === 'scale-down') k = Math.min(k, 1);
      var w = img.naturalWidth * k, h = img.naturalHeight * k;
      return { left: r.left + (r.width - w) / 2, top: r.top + (r.height - h) / 2, right: r.left + (r.width + w) / 2, bottom: r.top + (r.height + h) / 2 };
    }
    return r;
  }

  // Puts the badges in the chosen corner of the visible picture (not of a wider frame around it)
  function placeBox(box, host) {
    var img = box.__pbImg;
    box.style[VERTICAL] = '';
    box.style[HORIZONTAL] = '';
    if (!img || !img.isConnected || !host.contains(img)) return;
    var hr = host.getBoundingClientRect(), p = pictureRect(img);
    var edge = window.innerWidth < 768 ? 6 : 8;
    var dv = VERTICAL === 'top' ? Math.max(p.top, hr.top) - hr.top - host.clientTop : hr.bottom - Math.min(p.bottom, hr.bottom) - (host.offsetHeight - host.clientHeight - host.clientTop);
    var dh = HORIZONTAL === 'left' ? Math.max(p.left, hr.left) - hr.left - host.clientLeft : hr.right - Math.min(p.right, hr.right) - (host.offsetWidth - host.clientWidth - host.clientLeft);
    if (dv > 1) box.style[VERTICAL] = Math.round(dv + edge) + 'px';
    if (dh > 1) box.style[HORIZONTAL] = Math.round(dh + edge) + 'px';
  }

  function makeRoom(box) {
    var host = box.parentElement, card = box.__pbCard;
    if (!host || !card) return;
    placeBox(box, host);
    // Measure from the original places
    box.style.translate = '';
    (box.__pbMoved || []).forEach(function (el) { el.style.translate = ''; });
    box.__pbMoved = [];
    var b = box.getBoundingClientRect();
    if (!b.width) return;
    // Step past the theme's icons in this corner (below them in a top corner, above them in a bottom one)
    var icons = themeIcons(box, host.getBoundingClientRect(), card);
    if (icons.length) {
      var shift = VERTICAL === 'top'
        ? Math.ceil(Math.max.apply(null, icons.map(function (r) { return r.bottom; })) + GAP - b.top)
        : -Math.ceil(b.bottom - (Math.min.apply(null, icons.map(function (r) { return r.top; })) - GAP));
      if (shift && Math.abs(shift) < host.getBoundingClientRect().height / 2) {
        box.style.translate = '0 ' + shift + 'px';
        b = box.getBoundingClientRect();
      }
    }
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
      var before = parseFloat(String(box.style.translate || '0 0').split(' ')[1]) || 0;
      if (up > 0) box.style.translate = '0 ' + (before - up) + 'px';
    }
  }

  var observer, busy = false;
  function process() {
    busy = true;
    try {
      var targets = findTargets();
      var wanted = new Map();
      targets.forEach(function (t) { wanted.set(t.frame, t.id); });
      // Remove badges whose frame is gone, shows another product now, or lost its badges
      document.querySelectorAll('.pb-badges[data-pb-id]').forEach(function (box) {
        if (!box.isConnected || wanted.get(box.parentElement) !== box.__pbId) removeBox(box);
      });
      targets.forEach(function (t) {
        var existing = t.frame.querySelector(':scope > .pb-badges');
        if (existing) { existing.__pbImg = t.img; return; } // already drawn
        draw(t.frame, t.id, BADGES[t.id], t.img);
      });
      document.querySelectorAll('.pb-badges').forEach(makeRoom);
    } finally {
      // Our own changes (badges added, pb-host class) must not start another round
      if (observer) observer.takeRecords();
      busy = false;
    }
  }

  var timer = null;
  function soon() {
    if (timer) return;
    timer = setTimeout(function () { timer = null; process(); }, 80);
  }

  function start() {
    document.documentElement.setAttribute('data-badgecraft-build', 'any-theme-1');
    process();
    // Grids, galleries and Quick View load or change after the page (filters, infinite scroll, carousels,
    // swapping the picture to another product)
    observer = new MutationObserver(function (changes) {
      if (busy) return;
      for (var i = 0; i < changes.length; i++) {
        var el = changes[i].target;
        if (el.nodeType === 1 && el.closest('.pb-badges')) continue;
        soon();
        return;
      }
    });
    observer.observe(document.body, { childList: true, subtree: true, attributes: true,
      attributeFilter: ['src', 'srcset', 'data-src', 'class', 'hidden', 'aria-hidden', 'open', 'data-zs-product-id', 'data-zc-product-id', 'data-product-id'] });
    // Pictures get their size once loaded (lazy loading)
    document.addEventListener('load', function (e) { if (e.target && e.target.tagName === 'IMG') soon(); }, true);
    var resizeTimer;
    window.addEventListener('resize', function () { clearTimeout(resizeTimer); resizeTimer = setTimeout(process, 200); });
    window.addEventListener('load', process);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(process);
    // Some themes open Quick View or switch gallery slides without any change the observer sees
    setInterval(process, 2000);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
</script>
${SNIPPET_END}`
}
