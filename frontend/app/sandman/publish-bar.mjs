import { toggleFull, toggleHeader } from './orbix-shell.mjs'

/**
 * The publish view's bottom bar, as ORBIX v59 draws it.
 *
 * Two white floating islands:
 *
 *   left   [ Main screen · Fit view · Areas · Traceability ]  Fault alarm (n)
 *          QR cards · Maintenance · Tickets · Parameters · Reports …
 *   right  ● state  date clock   [Administration · line · Back]   ⛶  ▭  Exit
 *
 * This is ORBIX's own bar script (BAR_JS in its index.html), brought into the
 * page: the buttons are moved into the islands, each gets a line icon and
 * ORBIX's short label, and counts become small pills. The right island also
 * carries Digital Loop's line strip (Administration, the line, the way back),
 * which index.mjs places there in the publish view.
 *
 * Everything that addresses these buttons does it as `#pbar #id`, not
 * `#pbar > #id`, so moving them into the islands loses nothing: hide and
 * alias (publish-view.mjs), SandMan's per-user access, and sandman.css.
 *
 * The studio and its modules rewrite some buttons on every tick (the Fault
 * alarm count, Maintenance, Tickets) and add some later; a MutationObserver
 * re-decorates what they rewrote and moves late arrivals into the left
 * island, standing down while it writes so it never feeds itself.
 */

const P = '<svg class="ox-i" viewBox="0 0 24 24" aria-hidden="true">'
const E = '</svg>'
const ICON = {
  home: '<path d="M3 11l9-7 9 7v9a1 1 0 01-1 1h-5v-6H9v6H4a1 1 0 01-1-1z"/>',
  fit: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
  trace: '<circle cx="6" cy="6" r="2.5"/><circle cx="18" cy="18" r="2.5"/><path d="M8.5 6H14a4 4 0 014 4v5.5"/>',
  bell: '<path d="M6 16V11a6 6 0 0112 0v5l2 2H4z"/><path d="M10 21h4"/>',
  qr: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3M21 14v7h-7"/>',
  wr: '<path d="M14.7 6.3a4 4 0 005 5L21 13l-8 8-3-3 8-8M14.7 6.3L13 4.6a4 4 0 00-5.6 5.6L3 14.6 6.4 18"/>',
  tk: '<path d="M3 8a2 2 0 002-2h14a2 2 0 002 2v8a2 2 0 00-2 2H5a2 2 0 00-2-2z"/><path d="M13 6v12" stroke-dasharray="2 2"/>',
  par: '<path d="M3 12h4l3-7 4 14 3-7h4"/>',
  rep: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  exit: '<path d="M15 4h4a1 1 0 011 1v14a1 1 0 01-1 1h-4M10 17l-5-5 5-5M5 12h11"/>',
  fs: '<path d="M8 3H3v5M16 3h5v5M8 21H3v-5M16 21h5v-5"/>',
  hd: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/>',
  area: '<rect x="3" y="3" width="8" height="8" rx="1"/><rect x="13" y="3" width="8" height="8" rx="1"/><rect x="3" y="13" width="8" height="8" rx="1"/><rect x="13" y="13" width="8" height="8" rx="1"/>',
  shi: '<path d="M12 21s-7-4.4-7-10a4 4 0 017-2.6A4 4 0 0119 11c0 5.6-7 10-7 10z"/>',
}

/** id → [icon, ORBIX label, carries a count]. Buttons not listed keep their own look. */
const BUTTONS = {
  pMain: ['home', 'Main screen'],
  pFit: ['fit', 'Fit view'],
  pAreas: ['area', 'Areas'],
  pTrace: ['trace', 'Traceability'],
  pAlarm: ['bell', 'Fault alarm', true],
  pMon: ['bell', 'Fault alarm', true],
  pQR: ['qr', 'QR cards'],
  pMnt: ['wr', 'Maintenance'],
  pTk: ['tk', 'Tickets'],
  pLoop: ['par', 'Parameters'],
  pRpt: ['rep', 'Reports'],
  pExit: ['exit', 'Exit'],
}
/** A publish-bar button's own name ("Fault alarm"), without its count; null if this file has none. */
export const buttonLabel = id => (BUTTONS[id] ? BUTTONS[id][1] : null)

/** The navigation segment at the head of the left island, as ORBIX groups it. */
const SEGMENT = ['pMain', 'pFit', 'pAreas', 'pTrace', 'pPlcLog']

let busy = false
let observer = null

/** One button: icon in front, ORBIX's label (or the alias somebody set), count as a pill. */
function decorate(button) {
  const spec = BUTTONS[button.id]
  if (!spec) return
  const [icon, label, counted] = spec
  const loose = [...button.childNodes].filter(n => n.nodeType === 3 && /\S/.test(n.textContent))
  const hasIcon = button.firstElementChild?.classList.contains('ox-i')
  if (hasIcon && !loose.length) return

  const raw = loose.map(n => n.textContent).join(' ')
  const count = counted ? /\((\d+)\)/.exec(raw)?.[1] ?? null : null

  for (const node of [...button.childNodes]) {
    if (node.nodeType === 3 || node.nodeName.toLowerCase() === 'svg') node.remove()
  }
  // The module's own label element (.p10t) stays and is given the short name;
  // otherwise ORBIX's label is written in. An alias from View › Publish view is
  // painted over it a moment later by publish-view.mjs, into the same element.
  const own = button.querySelector('.p10t, .ox-l')
  if (own) {
    if (!own.classList.contains('ox-l')) own.textContent = label
  } else {
    const span = document.createElement('span')
    span.className = 'ox-l'
    span.textContent = label
    button.prepend(span)
  }
  if (count != null) {
    let pill = button.querySelector('.ox-c')
    if (!pill) {
      pill = document.createElement('i')
      pill.className = 'ox-c'
      button.append(pill)
    }
    pill.textContent = count
  }
  if (!button.title) button.title = label
  button.insertAdjacentHTML('afterbegin', P + ICON[icon] + E)
}

/** The islands, made once; later buttons are moved into them as they arrive. */
function build(bar) {
  let left = bar.querySelector(':scope > .ox-left')
  if (!left) {
    left = document.createElement('div')
    left.className = 'ox-isl ox-left'
    const seg = document.createElement('div')
    seg.className = 'ox-seg'
    left.append(seg)
    const right = document.createElement('div')
    right.className = 'ox-isl ox-right'
    bar.append(left, right)
    right.insertAdjacentHTML('beforeend',
      `<button type="button" class="ox-ib" id="oxFs" title="Full screen">${P + ICON.fs + E}</button>` +
      `<button type="button" class="ox-ib" id="oxHd" title="Show side bar" aria-label="Show side bar">${P + ICON.hd + E}</button>`)
    /*
     * Back to SandMan, just before Exit — where ORBIX has its own way out.
     * The same address as the studio's Back (set up from the session in
     * index.mjs) and, inside SandMan's frame, it leaves the frame. A link, not
     * one of the studio's buttons, so per-user access never hides it: every
     * operator needs a way out.
     */
    const studioBack = document.getElementById('dlBack')
    const back = document.createElement('a')
    back.id = 'oxBarBack'
    back.className = 'ox-bk'
    back.href = studioBack?.href || '/'
    if (studioBack?.target) back.target = studioBack.target
    back.title = 'Leave Digital Loop and go back to SandMan'
    back.innerHTML = `${P}<path d="M15 18l-6-6 6-6"/>${E}<span class="ox-l">Back</span>`
    right.append(back)
    right.querySelector('#oxFs').onclick = toggleFull
    right.querySelector('#oxHd').onclick = () => {
      toggleHeader()
      right.querySelector('#oxHd').classList.toggle('on', document.body.classList.contains('ox-hb-open'))
    }
  }
  const seg = left.querySelector('.ox-seg')
  const right = bar.querySelector(':scope > .ox-right')

  for (const child of [...bar.children]) {
    if (child === left || child === right) continue
    if (child.classList.contains('pinfo')) { right.prepend(child); continue }
    if (child.id === 'pExit') { right.append(child); continue }
    // Our line strip belongs in the right island, before the screen buttons
    // (index.mjs puts it there once the islands exist; this catches it if it
    // arrived first). The preview note stays where it put itself.
    if (child.id === 'dlLineBar') { right.insertBefore(child, right.querySelector('#oxFs')); continue }
    if (child.id === 'dlPreview') continue
    if (child.matches('button[id]')) {
      if (SEGMENT.includes(child.id)) seg.append(child)
      else left.append(child)
    }
  }
  // Exit stays last on the right, after the screen buttons.
  const exit = right.querySelector('#pExit')
  if (exit && right.lastElementChild !== exit) right.append(exit)
}

function refresh(bar) {
  busy = true
  observer?.disconnect()
  try {
    build(bar)
    bar.querySelectorAll('button[id]').forEach(decorate)
  } catch (error) {
    console.error('Publish bar:', error)
  }
  observer?.observe(bar, { subtree: true, childList: true, characterData: true })
  busy = false
}

/** Start: build the islands, and keep them built as the studio rewrites the bar. */
export function installPublishBar() {
  const bar = document.getElementById('pbar')
  if (!bar) return
  document.body.classList.add('dl-orbix-bar')
  observer = new MutationObserver(() => { if (!busy) refresh(bar) })
  refresh(bar)
}
