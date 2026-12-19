/**
 * ORBIX's side panel (its 17 Dec release, "nav-17dec" in ORBIX's index.html),
 * as Digital Loop has it — orbix-shell.mjs puts it in the side bar.
 *
 * Modules in groups that open in place: Digital Twin, Asset Performance ›
 * Maintenance (a dark nested header with a dotted tree of its pages), Data
 * Management and Administration. Folded (72px) it shows each group's icon,
 * and its pages in a fly-out. The entry of the page that is open is
 * highlighted, and its group's name is the title of the Maintenance page's top
 * bar, with "Good morning, <name>" on the right. The footer's ⋮ menu has Full
 * screen, a new tab and the way back to SandMan.
 *
 * Digital Loop's own version of it:
 *   - Digital Twin is the studio (Process View); Digital Loop has no factory view;
 *   - the Maintenance, Data Management and Administration entries that are
 *     pages of ORBIX's Maintenance module open it on that page (maint.mjs),
 *     and its own side bar is hidden (mnt-extra.js), so there is one menu;
 *   - Plant & Configuration is Digital Loop's Administration page (admin.mjs);
 *   - the Maintenance screens are listed only for a role that opens them
 *     (the module's own rule: Planner, Store, Technician … in Users and roles);
 *   - ORBIX's planned entries ("coming soon") are left out, as ORBIX leaves
 *     them out by default (its SHOW_PLANNED = false).
 */

const $ = selector => document.querySelector(selector)

const P = {
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  cube: '<path d="M12 2.5l8.5 4.75v9.5L12 21.5l-8.5-4.75v-9.5z"/><path d="M3.5 7.25 12 12l8.5-4.75M12 12v9.5"/>',
  proc: '<circle cx="6" cy="6" r="2.5"/><circle cx="18" cy="18" r="2.5"/><path d="M8.5 6H14a4 4 0 0 1 0 8h-4a4 4 0 0 0 0 8"/>',
  layers: '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 12.5l9 5 9-5"/><path d="M3 17l9 5 9-5"/>',
  wrench: '<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.4-.6-.6-2.4z"/>',
  db: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5"/><path d="M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>',
  link: '<path d="M10 14a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1"/><path d="M14 10a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="m10.8 12.2 9.2-9.2M17 6l3 3M15 8l2 2"/>',
  factory: '<path d="M2 21V10l6 4V10l6 4V6l8 5v10z"/><path d="M6 17h2M11 17h2M16 17h2"/>',
  list: '<path d="M9 6h12M9 12h12M9 18h12"/><circle cx="4" cy="6" r="1"/><circle cx="4" cy="12" r="1"/><circle cx="4" cy="18" r="1"/>',
  cog: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  expand: '<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>',
  tab: '<path d="M14 4h6v6M20 4l-9 9"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
  back: '<path d="M15 18l-6-6 6-6"/>',
  chev: '<path d="m9 6 6 6-6 6"/>',
}

/** One of the panel's line icons. */
export const icon = (name, cls = '') =>
  `<svg viewBox="0 0 24 24" class="${cls}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[name] || P.grid}</svg>`

const esc = value => String(value).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])

let opts = null
let NAV = []
const ALL = {}

/** The entries, for what this person may open. `page` is a page of the Maintenance module. */
function entries() {
  const { mayAdmin, mayMaint } = opts
  return [
    { k: 'dt', t: 'Digital Twin', ic: 'cube', items: [
      { k: 'dt-process', t: 'Process View', ic: 'proc', go: () => opts.toCockpit() },
    ] },
    { k: 'ap', t: 'Asset Performance', ic: 'layers', items: !mayMaint ? [] : [
      { k: 'ap-mnt', t: 'Maintenance', ic: 'wrench', sub: [
        { k: 'ap-eq', t: 'Equipment', page: 'eq', mod: 'eq' },
        { k: 'ap-cc', t: 'Command Centre', page: 'dash', mod: 'dash' },
        { k: 'ap-wo', t: 'Work Orders', page: 'wos', mod: 'wos' },
        { k: 'ap-plan', t: 'Maintenance Plan', page: 'plans', mod: 'plans' },
        { k: 'ap-inv', t: 'Inventory', page: 'stock', mod: 'stock' },
      ] },
    ] },
    { k: 'dm', t: 'Data Management', ic: 'db', items: !mayMaint ? [] : [
      { k: 'dm-int', t: 'Data Integration', ic: 'link', page: 'io', mod: 'io' },
      { k: 'dm-master', t: 'Master Data', ic: 'grid', page: 'masters', mod: 'stock' },
    ] },
    { k: 'ad', t: 'Administration', ic: 'cog', items: [
      ...(mayMaint ? [{ k: 'ad-roles', t: 'Role & Access', ic: 'key', page: 'users', mod: 'users' }] : []),
      ...(mayAdmin ? [{ k: 'ad-plant', t: 'Plant & Configuration', ic: 'factory', go: () => opts.toAdmin() }] : []),
      ...(mayMaint ? [
        { k: 'ad-audit', t: 'Audit Log', ic: 'list', page: 'audit', mod: 'users' },
      ] : []),
    ] },
  ]
    // Only the Maintenance screens this person's role opens (the page's own rule); all while it is not known.
    .map(g => ({ ...g, items: g.items.map(i => i.sub ? { ...i, sub: i.sub.filter(shown) } : i).filter(i => i.sub ? i.sub.length : shown(i)) }))
    .filter(g => g.items.length)
}
const shown = i => !i.mod || !mods || mods.includes(i.mod)

/** The Maintenance screens this person opens in the loop that is open (null: not known, all shown). */
let mods = null
let modsFor = null
let modsAt = 0
let asking = false
const RECHECK_MS = 60 * 1000
async function refreshScreens() {
  const key = opts.loopKey?.() || ''
  // Again for another loop, and once a minute (someone may have been given another role).
  if (asking || (key === modsFor && Date.now() - modsAt < RECHECK_MS)) return
  asking = true
  modsFor = key
  modsAt = Date.now()
  let got = null
  try { got = key ? await opts.screens?.() : null } finally { asking = false }
  if (modsFor !== key) return
  const was = JSON.stringify(mods)
  mods = got
  if (JSON.stringify(mods) !== was) build()
}

/* ------------------------------------------------------------- the menu --*/

/**
 * One group open at a time: the one holding the page that is open (and, in it,
 * the sub-menu holding that page). Opening another group by hand closes the
 * others; going to a page elsewhere opens its group instead.
 */
function accordion(gk, sk) {
  document.querySelectorAll('#oxNav .ong').forEach(g => g.querySelector('.ong-h')?.setAttribute('aria-expanded', String(g.dataset.g === gk)))
  document.querySelectorAll('#oxNav .onsub-h').forEach(s => s.setAttribute('aria-expanded', String(!!sk && s.dataset.s === sk)))
}
try { localStorage.removeItem('oxNavOpen') } catch { /* private mode */ }

const itemHtml = i => `<li><button type="button" class="oni" data-i="${i.k}">${i.parent ? '' : icon(i.ic)}<span>${esc(i.t)}</span></button></li>`

function render() {
  const nav = $('#oxNav')
  if (!nav) return
  nav.innerHTML = NAV.map(g => `
    <div class="ong" data-g="${g.k}">
      <button type="button" class="ong-h" aria-expanded="false" title="${esc(g.t)}">${icon(g.ic)}<span>${esc(g.t)}</span>${icon('chev', 'chev')}</button>
      <ul class="ong-l">${g.items.map(i => !i.sub ? itemHtml(i) : `
        <li class="onsub"><button type="button" class="onsub-h" aria-expanded="false" data-s="${i.k}">${icon(i.ic)}<span>${esc(i.t)}</span>${icon('chev', 'chev')}</button>
          <ul class="onsub-l">${i.sub.map(itemHtml).join('')}</ul></li>`).join('')}</ul>
    </div>`).join('')
  current = null
  sync()
}

/** Open an entry. */
function go(i) {
  if (!i) return
  closePopups()
  if (i.page) opts.toMaint(i.page)
  else i.go?.()
  sync()
}

/* folded panel: a group's pages in a fly-out beside it */
let fly = null
let menu = null
export function closePopups() {
  fly?.remove(); fly = null
  menu?.remove(); menu = null
}

function openFly(g, button) {
  closePopups()
  fly = document.createElement('div')
  fly.className = 'ox-fly'
  fly.dataset.g = g.k
  fly.setAttribute('role', 'menu')
  fly.innerHTML = `<h4>${esc(g.t)}</h4>` + g.items.map(i => i.sub
    ? `<h5>${esc(i.t)}</h5>` + i.sub.map(s => `<button type="button" class="oni" role="menuitem" data-i="${s.k}"><span>${esc(s.t)}</span></button>`).join('')
    : `<button type="button" class="oni" role="menuitem" data-i="${i.k}">${icon(i.ic)}<span>${esc(i.t)}</span></button>`).join('')
  document.body.append(fly)
  const r = button.getBoundingClientRect()
  fly.style.left = `${r.right + 8}px`
  fly.style.top = `${Math.max(8, Math.min(r.top, innerHeight - fly.offsetHeight - 8))}px`
  fly.querySelector('.oni')?.focus()
  sync()
}

/* the footer's ⋮ menu */
function openMenu(button) {
  closePopups()
  menu = document.createElement('div')
  menu.className = 'ox-menu'
  menu.setAttribute('role', 'menu')
  const full = document.fullscreenElement ? 'Exit full screen' : 'Full screen'
  menu.innerHTML = `
    <button type="button" role="menuitem" data-m="fs">${icon('expand')}${full}</button>
    <button type="button" role="menuitem" data-m="tab">${icon('tab')}Open ORBIX in a new tab</button>
    <hr>
    <button type="button" role="menuitem" data-m="back">${icon('back')}Back to SandMan</button>`
  document.body.append(menu)
  const r = button.getBoundingClientRect()
  const narrow = document.body.classList.contains('ox-rc')
  menu.style.left = `${narrow ? r.right + 8 : Math.max(8, r.right - menu.offsetWidth)}px`
  menu.style.bottom = `${narrow ? Math.max(8, innerHeight - r.bottom) : innerHeight - r.top + 6}px`
  menu.querySelector('button').focus()
  menu.addEventListener('click', event => {
    const m = event.target.closest('[data-m]')?.dataset.m
    if (!m) return
    closePopups()
    if (m === 'fs') opts.fullScreen()
    else if (m === 'tab') window.open(location.href, '_blank', 'noopener')
    else if (m === 'back') $('#oxBack')?.click()
  })
}

/* ------------------------------------------------- where the person is --*/

/** A Maintenance page (the module's own route) → the entry it belongs to. */
const HK = {
  dash: 'ap-cc', overview: 'ap-cc',
  eq: 'ap-eq', eqd: 'ap-eq', eqf: 'ap-eq', eqlib: 'ap-eq',
  wos: 'ap-wo', wo: 'ap-wo', cwo: 'ap-wo', my: 'ap-wo', short: 'ap-wo', load: 'ap-wo', cal: 'ap-wo', sch: 'ap-wo', wol: 'ap-wo',
  plans: 'ap-plan', pf: 'ap-plan', pm: 'ap-plan', reg: 'ap-plan',
  stock: 'ap-inv', inv: 'ap-inv',
  io: 'dm-int', masters: 'dm-master', setup: 'dm-master',
  users: 'ad-roles', audit: 'ad-audit', system: 'ad-roles',
}

function where() {
  const body = document.body.classList
  if (body.contains('dl-adm-on')) return 'ad-plant'
  if (body.contains('dl-mnt-on')) {
    try {
      const hash = decodeURIComponent($('#dlMntPage iframe')?.contentWindow?.location.hash.slice(1) || '')
      return HK[hash.split(/[?&/]/)[0]] || 'ap-cc'
    } catch { return 'ap-cc' }
  }
  return 'dt-process'
}

/** "Good morning, Asha" and the group's name over the Maintenance page. */
function topBar(i) {
  const page = $('#dlMntPage')
  if (!page) return
  let bar = $('#dlMntHd')
  if (!bar) {
    page.insertAdjacentHTML('afterbegin', '<header class="dl-mnt-hd" id="dlMntHd"><h1></h1><span class="hb-greet"></span></header>')
    bar = $('#dlMntHd')
  }
  const title = i?.g?.t || 'Asset Performance'
  if (bar.firstChild.textContent !== title) bar.firstChild.textContent = title
  const parts = String(opts.name || '').split(/\s+/).filter(w => w.replace(/\./g, '').length > 2 && !w.includes('.'))
  const first = parts[0] || opts.name || ''
  const h = new Date().getHours()
  const text = (h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening') + (first ? `, ${first}` : '')
  const greet = bar.querySelector('.hb-greet')
  if (greet.textContent !== text) greet.textContent = text
}

let current = null
/** Highlight the entry of the page that is open and open its group. */
export function sync() {
  if (!opts) return
  refreshScreens()
  const k = where()
  const i = ALL[k]
  if (k !== current) {
    current = k
    document.querySelectorAll('#oxNav .oni, .ox-fly .oni').forEach(b => {
      const on = b.dataset.i === k
      b.classList.toggle('on', on)
      if (on) b.setAttribute('aria-current', 'page')
      else b.removeAttribute('aria-current')
    })
    document.querySelectorAll('#oxNav .ong').forEach(g => g.classList.toggle('cur', !!i && i.g.k === g.dataset.g))
    if (i) accordion(i.g.k, i.parent?.k)
  }
  if (document.body.classList.contains('dl-mnt-on')) topBar(i)
  counts()
}

/**
 * ORBIX's counts beside the Maintenance entries (ORBIX_MNT_COUNTS, the
 * module's): open work orders, plans waiting for approval, parts on hold; red
 * when one is late or short. Read from whichever Maintenance page is loaded for
 * this loop (the module, or the overview over the plant); none before that.
 */
const COUNT_OF = { 'ap-wo': 'wos', 'ap-plan': 'plans', 'ap-inv': 'stock' }
let counted = false
function counts() {
  let c = null
  for (const f of [document.getElementById('dlMntPage')?.querySelector('iframe'), document.getElementById('dlMdOv')?.querySelector('iframe')]) {
    if (!f) continue
    try { c = f.contentWindow?.ORBIX_MNT_COUNTS?.() || null } catch { c = null }
    if (c) break
  }
  // Nothing to show and nothing shown: no work (this runs every 0.7 s beside a drawing of thousands of elements).
  if (!c && !counted) return
  counted = !!c
  const rows = [...(document.getElementById('oxNav')?.querySelectorAll('.oni') || []), ...(fly?.querySelectorAll('.oni') || [])]
  rows.forEach(b => {
    const k = COUNT_OF[b.dataset.i]
    if (!k) return
    const v = c ? c[k] : ''
    let el = b.querySelector('.ox-cnt')
    if (!v) { el?.remove(); return }
    if (!el) { el = document.createElement('b'); el.className = 'ox-cnt'; b.append(el) }
    el.textContent = String(v)
    el.classList.toggle('al', !!c.alert?.[k])
  })
}

/**
 * Put the panel in the side bar. `opts`: toCockpit(), toAdmin(), toMaint(page),
 * mayAdmin, mayMaint, name (the person signed in), fullScreen(), loopKey() and
 * screens() (maint.mjs: the loop open now, and the Maintenance screens the
 * person's role opens there).
 */
function build() {
  NAV = entries()
  for (const k in ALL) delete ALL[k]
  NAV.forEach(g => g.items.forEach(i => {
    i.g = g; ALL[i.k] = i
    ;(i.sub || []).forEach(s => { s.g = g; s.parent = i; ALL[s.k] = s })
  }))
  closePopups()
  render()
}

export function install(options) {
  opts = options
  build()

  $('#oxNav').addEventListener('click', event => {
    const item = event.target.closest('.oni')
    if (item) return go(ALL[item.dataset.i])
    const sub = event.target.closest('.onsub-h')
    if (sub) {
      sub.setAttribute('aria-expanded', String(sub.getAttribute('aria-expanded') !== 'true'))
      return
    }
    const head = event.target.closest('.ong-h')
    if (!head) return
    const g = NAV.find(x => x.k === head.parentNode.dataset.g)
    if (document.body.classList.contains('ox-rc') || innerWidth <= 900) {
      if (fly?.dataset.g === g.k) closePopups()
      else openFly(g, head)
      return
    }
    if (head.getAttribute('aria-expanded') === 'true') return head.setAttribute('aria-expanded', 'false')
    // Opening a group closes the others. Its sub-menu (Maintenance) opens with it: the one holding the open page, or else its first.
    const i = ALL[current]
    accordion(g.k, i && i.g.k === g.k ? i.parent?.k : g.items.find(x => x.sub)?.k)
  })
  $('#oxKeb').addEventListener('click', event => {
    event.stopPropagation()
    if (menu) closePopups()
    else openMenu(event.currentTarget)
  })
  document.addEventListener('click', event => {
    const item = event.target.closest?.('.ox-fly .oni')
    if (item) return go(ALL[item.dataset.i])
    if (fly && !fly.contains(event.target) && !event.target.closest?.('#oxNav')) closePopups()
    if (menu && !menu.contains(event.target) && !event.target.closest?.('#oxKeb')) { menu.remove(); menu = null }
  })
  document.addEventListener('keydown', event => { if (event.key === 'Escape' && (fly || menu)) closePopups() })
}
