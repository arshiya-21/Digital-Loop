/*! SandMan Digital Loop Studio — 27zs-inline-drawings.js
 *  Moving drawings drawn into the page instead of shown as pictures.
 *
 *  Why: a library drawing used to be an <image href="data:image/svg+xml,…">. A picture with CSS animation inside is
 *  a separate document that Chrome animates on its own 60 Hz clock, outside the page's frames: each tick restyles and
 *  lays out that picture and repaints the page under it. Twenty-odd moving machines kept the main thread 90 %+ busy;
 *  the publish view drew one frame a second and Chrome offered "Page unresponsive". Drawn into the page, the same
 *  motion runs on the page's own animation clock, once per frame for all machines together.
 *
 *  How:
 *   · smlibDraw (07b) gives the running / fault variants as an empty <svg class="smi smi-run|smi-fault">; the still
 *     picture stays an <image> (it does not move, so it costs nothing per frame).
 *   · smlibSet hands such an element its picture's address (smiWant); the existing CSS decides which variant shows.
 *   · Once per frame after any change (smiPass) the variant that shows is filled with the drawing and the hidden ones
 *     are emptied: a machine carries one moving copy, not three, and a hidden copy has nothing to restyle.
 *   · The drawing's <style> goes into one shared stylesheet per distinct CSS, its selectors and keyframes renamed to
 *     the drawing (apScopeCss, 27m), and its ids renamed per picture, so two colourings of one machine never clash.
 *     Level steps and speed changes alter only attributes in the markup — they reuse the stylesheet. */

const SMI_PIC = new Map(); // picture address → { vb, html, ck }
const SMI_CSS = new Map(); // css text → css key (its <style data-smi-css> is in <head>)
const SMI_PIC_KEEP = 160; // level steps make a new address each; keep the recent ones
let SMI_N = 0;

function smiHash(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
}
/* selectors written for the drawing's root <svg> (svg.x, svg[…]) apply to the <g> that stands in for it */
function smiRootCss(css) {
  return css.replace(/(^|[,{}]\s*)svg(?=[.[:#])/g, '$1.smi-root');
}
function smiParse(u) {
  const hit = SMI_PIC.get(u);
  if (hit) return hit;
  const s = decodeURIComponent(u.slice(u.indexOf(',') + 1));
  const open = (s.match(/<svg\b[^>]*>/) || [''])[0];
  let inner = s.slice(s.indexOf(open) + open.length, s.lastIndexOf('</svg>'));
  const attrs = {};
  open.replace(/\s([\w:-]+)="([^"]*)"/g, (m, n, v) => (attrs[n] = v));
  const n = 'p' + (++SMI_N).toString(36);
  /* ids: unique to this picture (gradients, clip paths, filters, masks) */
  const ids = new Set();
  inner.replace(/\sid="([^"]+)"/g, (m, id) => ids.add(id));
  if (ids.size)
    inner = inner
      .replace(/(\sid=")([^"]+)"/g, (m, a, id) => `${a}${id}_${n}"`)
      .replace(/url\(\s*(['"]?)#([^)'"\s]+)\1\s*\)/g, (m, q, id) => (ids.has(id) ? `url(#${id}_${n})` : m))
      .replace(/((?:xlink:)?href=")#([^"]+)"/g, (m, a, id) => (ids.has(id) ? `${a}#${id}_${n}"` : m));
  /* the stylesheet: shared by every picture with the same CSS (a level step or a speed does not change it) */
  let css = '';
  inner = inner.replace(/<style[^>]*>([\s\S]*?)<\/style>/gi, (m, t) => ((css += t.replace(/<!\[CDATA\[|\]\]>/g, '') + '\n'), ''));
  css = smiRootCss(css);
  // css that points at an id must use this picture's ids: then it is this picture's own
  const own = /url\(\s*['"]?#/.test(css);
  const ck = own ? 's' + n : 's' + smiHash(css);
  if (css.trim() && !document.querySelector(`style[data-smi-css="${ck}"]`)) {
    const st = document.createElement('style');
    st.setAttribute('data-smi-css', ck);
    st.textContent = apScopeCss(css, ck);
    document.head.appendChild(st);
  }
  if (css.trim()) SMI_CSS.set(ck, (SMI_CSS.get(ck) || 0) + 1);
  /* inline style="animation: name …" in the markup: the same renamed keyframes */
  const names = new Set();
  css.replace(/@(?:-webkit-)?keyframes\s+([\w-]+)/g, (m, k) => names.add(k));
  if (names.size)
    inner = inner.replace(/(style="[^"]*?animation(?:-name)?\s*:)([^";]*)/gi, (m, a, b) => a + b.replace(/[\w-]+/g, w => (names.has(w) ? w + '_' + ck : w)));
  /* the root <svg>'s classes, data-state and style (colour variables, --sm-speed) on a <g> inside */
  const keep = Object.entries(attrs)
    .filter(([k]) => !/^(xmlns(:.*)?|viewBox|width|height|x|y|id|role|aria-.*|preserveAspectRatio|version)$/.test(k))
    .map(([k, v]) => (k === 'class' ? ['class', 'smi-root ' + v] : k === 'style' ? ['style', v.replace(/(animation(?:-name)?\s*:)([^;]*)/gi, (m, a, b) => a + b.replace(/[\w-]+/g, w => (names.has(w) ? w + '_' + ck : w)))] : [k, v]));
  if (!keep.some(([k]) => k === 'class')) keep.push(['class', 'smi-root']);
  const vb = attrs.viewBox || (attrs.width && attrs.height ? `0 0 ${parseFloat(attrs.width)} ${parseFloat(attrs.height)}` : '');
  const [vx, vy, vw, vh] = vb ? vb.split(/[\s,]+/).map(Number) : [0, 0, 0, 0];
  /* one rectangle takes the pointer for the whole drawing (as the picture did); the drawing's own shapes do not */
  const hitRect = vb ? `<rect class="smi-hit" x="${vx}" y="${vy}" width="${vw}" height="${vh}"/>` : '';
  const P = { vb, ck, html: `${hitRect}<g ${keep.map(([k, v]) => `${k}="${v}"`).join(' ')}>${inner}</g>` };
  SMI_PIC.set(u, P);
  if (SMI_PIC.size > SMI_PIC_KEEP) {
    const [old, o] = SMI_PIC.entries().next().value;
    SMI_PIC.delete(old);
    const left = (SMI_CSS.get(o.ck) || 1) - 1;
    SMI_CSS.set(o.ck, left);
    // a stylesheet nobody can draw with any more — unless a drawing on screen still uses it
    if (left <= 0 && !document.querySelector(`svg.smi[data-cust="${o.ck}"]`)) {
      SMI_CSS.delete(o.ck);
      document.querySelector(`style[data-smi-css="${o.ck}"]`)?.remove();
    }
  }
  return P;
}

/* the address a moving variant should show; drawn at the next frame if it is the one showing */
function smiWant(el, u) {
  if (el._smiU === u) return;
  el._smiU = u;
  smiSchedule();
}
let smiQ = 0;
function smiSchedule() {
  if (!smiQ) smiQ = requestAnimationFrame(smiPass);
}
function smiFill(el, u) {
  const P = smiParse(u);
  if (P.vb && el.getAttribute('viewBox') !== P.vb) el.setAttribute('viewBox', P.vb);
  el.setAttribute('data-cust', P.ck);
  el.innerHTML = P.html;
  el._smiOn = u;
}
/* Which variant shows, from the same classes the stylesheet reads (sandman-flowsheet.css "smi-run / smi-fault",
   zz-live-monitor.css "data-mst"). Asking the browser instead (checkVisibility) brought the whole page's style and
   layout up to date on every pass — 130 ms each. */
function smiShown(el, live) {
  if (!live || !el._smiU) return false;
  const w = el.parentNode,
    blk = w && w.closest && w.closest('.blk');
  if (!blk || blk.hasAttribute('data-mst')) return false;
  const fault = blk.classList.contains('ph-FAULT') && w.classList.contains('has-fault');
  if (el.classList.contains('smi-fault')) return fault;
  return !fault && blk.classList.contains('run') && w.classList.contains('has-run') && !w.classList.contains('noanim');
}
function smiPass() {
  smiQ = 0;
  const cv = document.getElementById('cv');
  const live = !!(cv && cv.classList.contains('live'));
  /* Digital Loop: filled a few at a time, about 12 ms of work a frame. Filling every moving machine in one frame (a
     big plant starting to move) froze the page for over a second; until its turn a machine shows its still picture
     (sandman-flowsheet.css, ".smi-run:empty"). Emptying hidden copies is cheap and is never put off. */
  const t0 = performance.now();
  let more = false;
  for (const el of cv ? cv.querySelectorAll('svg.smi[data-smi]') : []) {
    if (smiShown(el, live)) {
      if (el._smiOn !== el._smiU) {
        if (performance.now() - t0 > 12) { more = true; continue; }
        smiFill(el, el._smiU);
      }
    } else if (el._smiOn) {
      el.replaceChildren();
      el._smiOn = null;
    }
  }
  if (more && !smiQ) smiQ = requestAnimationFrame(smiPass);
}
/* which variant shows is decided by classes on the canvas and its blocks (run, ph-FAULT, noanim, live, data-mst) */
{
  const cv = document.getElementById('cv');
  if (cv)
    new MutationObserver(ms => {
      for (const m of ms) if (!(m.target.closest && m.target.closest('svg.smi'))) return smiSchedule();
    }).observe(cv, { attributes: true, attributeFilter: ['class', 'data-mst'], subtree: true });
}
document.head.insertAdjacentHTML(
  'beforeend',
  `<style id="smiInlineCss">
svg.smi{overflow:hidden}
svg.smi *{pointer-events:none}
svg.smi rect.smi-hit{fill:transparent;stroke:none;pointer-events:all}
</style>`,
);
