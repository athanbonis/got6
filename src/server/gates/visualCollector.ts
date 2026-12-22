// The only code that runs inside the page: it reports facts (PageFacts in shared/visualRules.ts) and decides nothing.
// A string, so the driver can hand it to the browser as it is.
export const COLLECT_SCRIPT = `(() => {
const sel = (el) => { let s = el.tagName.toLowerCase(); if (el.id) s += '#' + el.id; else if (el.classList.length) s += '.' + [...el.classList].slice(0, 2).join('.'); return s; };
const visible = (el) => { const cs = getComputedStyle(el); if (cs.display === 'none' || cs.visibility === 'hidden' || +cs.opacity === 0) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
const SKIP = ['SCRIPT', 'STYLE', 'NOSCRIPT', 'SVG', 'PATH'];
const within = (root) => [...root.querySelectorAll('*')].filter((e) => !SKIP.includes(e.tagName.toUpperCase()) && !(e instanceof SVGElement && e.tagName !== 'svg'));
const opaque = (c) => /^rgb\\(/.test(c) || /,\\s*1\\)$/.test(c);
const chain = (el) => { const out = []; let image = false; for (let e = el; e; e = e.parentElement) { const cs = getComputedStyle(e); if (cs.backgroundImage !== 'none') { image = true; break; } const c = cs.backgroundColor; if (c && c !== 'rgba(0, 0, 0, 0)' && c !== 'transparent') { out.push(c); if (opaque(c)) break; } } return { out, image }; };
function scope(root, width, rightLimit, scrollWidth) {
  const all = within(root).filter(visible);
  const textEls = all.filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()));
  const texts = textEls.slice(0, 1500).map((e) => { const cs = getComputedStyle(e); const b = chain(e); return { at: sel(e), text: e.textContent.trim().slice(0, 60), fg: cs.color, bg: b.out, bgImage: b.image, size: parseFloat(cs.fontSize), weight: +cs.fontWeight || 400 }; });
  const edges = [];
  for (const e of all) { const r = e.getBoundingClientRect(); if (r.right > rightLimit + 1 && !e.closest('pre,table')) { let clipped = false; for (let p = e.parentElement; p && p !== root.parentElement && p !== document.body; p = p.parentElement) { if (getComputedStyle(p).overflowX !== 'visible') { clipped = true; break; } } if (!clipped && edges.length < 8) edges.push({ at: sel(e), right: r.right }); } }
  const clippedEls = [];
  for (const e of textEls) { const cs = getComputedStyle(e); if (cs.overflowX === 'hidden' && cs.textOverflow !== 'ellipsis' && e.scrollWidth > e.clientWidth + 1 && clippedEls.length < 8) clippedEls.push({ at: sel(e), scroll: e.scrollWidth, client: e.clientWidth }); }
  // An inline element that wraps has one box per line; its bounding box would cover the words beside it.
  const boxes = textEls.filter((e) => ![...e.children].some((c) => visible(c) && c.textContent.trim())).slice(0, 400).flatMap((e) => { const rs = getComputedStyle(e).display === 'inline' ? [...e.getClientRects()] : [e.getBoundingClientRect()]; return rs.filter((r) => r.width > 0 && r.height > 0).map((r) => ({ at: sel(e), l: r.left, t: r.top, r: r.right, b: r.bottom })); });
  const taps = all.filter((e) => e.matches('a[href],button,input:not([type=hidden]),select,textarea,[role=button],[onclick]')).slice(0, 400).map((e) => { const r = e.getBoundingClientRect(); const p = e.parentElement; const parentText = !!p && [...p.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()); const href = e.tagName === 'A' ? e.getAttribute('href') || '' : ''; return { at: sel(e), tag: e.tagName.toLowerCase(), display: getComputedStyle(e).display, w: r.width, h: r.height, label: (e.textContent || e.getAttribute('aria-label') || e.type || '').trim().slice(0, 40), parentText, jump: href.length > 1 && href[0] === '#' && !e.hasAttribute('onclick') }; });
  const images = [...root.querySelectorAll('img')].slice(0, 100).map((im) => ({ src: im.getAttribute('src') || '', sized: !!(im.getAttribute('width') && im.getAttribute('height')) || /aspect-ratio|height/.test(im.getAttribute('style') || ''), alt: im.hasAttribute('alt') }));
  const gaps = [], spacing = [];
  for (const e of all.slice(0, 3000)) { const cs = getComputedStyle(e); for (const p of ['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'rowGap', 'columnGap']) { const v = parseFloat(cs[p]); if (v > 0) { gaps.push(v); spacing.push(v); } } for (const p of ['marginTop', 'marginBottom']) { const v = parseFloat(cs[p]); if (v > 0) spacing.push(v); } }
  return { width, scrollWidth, texts, edges, clipped: clippedEls, boxes, taps, images, gaps, spacing };
}
const vw = innerWidth, vh = innerHeight, de = document.documentElement;
const board = !!document.querySelector('meta[name="got6-board"][content="mockup"]');
const frames = board ? [...document.querySelectorAll('[data-frame-width]')].slice(0, 12).map((f) => { const width = parseFloat(f.getAttribute('data-frame-width')) || f.getBoundingClientRect().width; const r = f.getBoundingClientRect(); return { at: sel(f), width, scope: scope(f, width, r.left + width, f.scrollWidth) }; }) : [];
const all = within(document.body).filter(visible);
const text = document.body.innerText || '';
const lists = [...document.querySelectorAll('ul,ol')].filter(visible);
const sib = all.map((e) => { const k = [...e.children].filter(visible); return k.length && k[0].classList.length ? k.filter((c) => c.tagName === k[0].tagName && c.className === k[0].className).length : 0; });
let depth = 0; for (const e of all) { let d = 0; for (let p = e; p && p !== document.body; p = p.parentElement) d++; if (d > depth) depth = d; }
let nest = 0; for (const l of lists) { let d = 0; for (let p = l; p; p = p.parentElement) if (/^(UL|OL)$/.test(p.tagName)) d++; if (d > nest) nest = d; }
const colours = []; for (const e of all) { const cs = getComputedStyle(e); if ([...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) colours.push(cs.color); const b = cs.backgroundColor; if (b && b !== 'rgba(0, 0, 0, 0)') colours.push(b); }
const longest = all.filter((e) => /^(P|DIV|LI)$/.test(e.tagName) && ![...e.children].some((c) => /^(P|DIV|UL|OL|LI)$/.test(c.tagName))).map((e) => (e.innerText.match(/\\S+/g) || []).length).reduce((a, b) => Math.max(a, b), 0);
return { vw, vh, scrollWidth: de.scrollWidth, scrollHeight: de.scrollHeight, board, scope: scope(document.body, vw, vw, de.scrollWidth), frames, text, listSizes: lists.map((l) => [...l.children].filter((c) => c.tagName === 'LI').length), siblingMax: Math.max(0, ...sib), domDepth: depth, listNesting: nest, colours: colours.slice(0, 3000), headings: document.querySelectorAll('h1,h2,h3,h4,h5,h6').length, longestBlock: longest };
})()`
