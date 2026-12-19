import { session, canAdminister } from './session.mjs'
import * as admin from './admin.mjs'
import * as maint from './maint.mjs'
import * as nav from './orbix-nav.mjs'
import * as linePick from './orbix-line.mjs'

/**
 * The ORBIX application frame, around the Digital Loop studio.
 *
 * ORBIX's side panel (its 17 Dec release) on the left: the logo and ☰, the
 * plant and line, the modules in groups (orbix-nav.mjs), the publish pill,
 * the language and the LIVE clock, and at the foot who is signed in with a ⋮
 * menu (Full screen, a new tab, Back to SandMan). There is no top bar over
 * the studio. The panel starts open with its names, as in ORBIX; ☰ folds it
 * to icons and the choice is remembered (folded anyway at 1180px or less).
 * It stays as it was left while moving between modules. In ORBIX the studio runs in an iframe beside
 * it; here the studio is this page, so the page is moved right by the panel's
 * width (the studio's own .rail is its tool strip, hence ox-rail here).
 *
 * Digital Loop's own version of it:
 *   - the Maintenance, Data Management and some Administration entries are
 *     pages of ORBIX's Maintenance module (maint.mjs), whose own menu is hidden;
 *   - Plant & Configuration is the Administration page (admin.mjs), for
 *     whoever may use it (admin, or ticked in SandMan user access);
 *   - the plant is the foundry from the session, with the line picker under it;
 *   - "Back to SandMan" takes the place of ORBIX's Sign out.
 *
 * In the publish view the panel stays beside the plant, as in ORBIX. The
 * bar's side-panel button puts it away for the plant edge to edge, and back.
 */

const $ = selector => document.querySelector(selector)

const initials = name =>
  String(name || '?').split(/[\s.@_-]+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('') || '?'

/**
 * ORBIX's brand on the studio: "ORBIX / LIVE COCKPIT" and "ORBIX ›".
 *
 * ORBIX's own brand script also rewrites every "Disa 1" on the page to
 * "Moulding-1". That is left out: here those words are the plant's real line
 * and machine names (Disa 230C), and renaming them on screen would show a
 * line nobody can find in SandMan.
 */
function brand() {
  const wm = $('.brandA .wm')
  if (wm && wm.textContent !== 'ORBIX') wm.textContent = 'ORBIX'
  const sub = $('.brandA .bsub')
  if (sub && sub.textContent !== 'Digital Twin') sub.textContent = 'Digital Twin'
  const crumb = $('.docA .bc')
  if (crumb && crumb.textContent !== 'ORBIX ›') crumb.textContent = 'ORBIX ›'
  if (document.title !== 'ORBIX — Digital Twin') document.title = 'ORBIX — Digital Twin'
}

function build() {
  if (!document.getElementById('oxLogoCss')) {
    const link = document.createElement('link')
    link.id = 'oxLogoCss'
    link.rel = 'stylesheet'
    link.href = 'sandman/orbix/orbix-logo.css'
    document.head.append(link)
  }
  /*
   * ORBIX's tab icon: the dark rounded square with the green ring, exactly as
   * its index.html draws it. Shown when Digital Loop is open in a tab of its
   * own; inside SandMan's page the tab belongs to SandMan, so it shows
   * SandMan's icon and title there.
   */
  document.querySelectorAll('link[rel~="icon"]').forEach(link => link.remove())
  const icon = document.createElement('link')
  icon.rel = 'icon'
  icon.href = "data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 viewBox=%270 0 32 32%27%3E%3Crect width=%2732%27 height=%2732%27 rx=%277%27 fill=%27%230B0B0C%27/%3E%3Ccircle cx=%2716%27 cy=%2716%27 r=%279%27 fill=%27none%27 stroke=%27%239CC22F%27 stroke-width=%274.5%27 stroke-dasharray=%2742 15%27 transform=%27rotate(30 16 16)%27/%3E%3C/svg%3E"
  document.head.append(icon)

  // ORBIX's green "orbix-theme" layer is switched off by its own shell, so the
  // studio keeps its blue colours here too.
  brand()
  // The studio rewrites its header from time to time; keep the brand on it.
  setInterval(brand, 2000)

  /*
   * ORBIX's side bar (10 Dec, "SandMan pattern, dark"): the logo, who is signed
   * in and the plant, the modules, and at the foot the LIVE clock and Full
   * screen. Narrow (icons only) on the Digital Twin, which gets the
   * width; wide on Administration. `ox-rail`, not ORBIX's `rail`: the studio
   * already has a `.rail` of its own (its tool strip) on this page.
   */
  const rail = document.createElement('aside')
  rail.id = 'oxRail'
  rail.className = 'ox-rail'
  rail.setAttribute('aria-label', 'ORBIX modules')
  rail.innerHTML = `
    <div class="ox-rtop">
      <span class="ox-rmk" aria-label="ORBIX by MPM Infosoft"><img src="sandman/orbix/ox-mark.png" alt=""><span><b>ORBIX</b><small>BY MPM INFOSOFT</small></span></span>
      <button type="button" class="ox-rcol" id="oxRailBtn">${nav.icon('menu')}</button>
    </div>
    <div class="ox-place" id="oxPlace" title="">
      ${nav.icon('factory', 'ox-fi')}
      <span class="ox-v">
        <small>Plant</small><span class="ox-pv" id="oxFoundry"></span>
        <span class="ox-lines" id="oxLineSlot" aria-label="Production line"></span>
        <b class="ox-oneline" id="oxOneLine" hidden></b>
      </span>
    </div>
    <nav class="on-nav" id="oxNav" aria-label="ORBIX modules"></nav>
    <div class="ox-rx">
      <span class="ox-pub" id="oxPubSlot"></span>
      <span class="ox-lang" id="oxLangSlot"></span>
      <a class="ox-rback" id="oxBack" href="/" title="Leave Digital Loop and go back to SandMan">${nav.icon('back')}<span class="ox-lb">Back to SandMan</span></a>
      <span class="ox-live" title="Live"><span class="dot"></span>LIVE · <span id="oxClk"></span></span>
    </div>
    <div class="ox-me" id="oxUser">
      <span class="ox-av" id="oxAv"></span>
      <span class="ox-tx"><b id="oxName"></b><small id="oxRole"></small></span>
      <button type="button" class="ox-keb" id="oxKeb" aria-label="More" aria-haspopup="menu" title="More"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="5" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="12" cy="19" r="1.8"/></svg></button>
    </div>`

  document.body.prepend(rail)
  document.body.classList.add('ox-shell', 'ox-rc')

  // Where ORBIX says "Plant 1 ▾": the foundry on top, the line under it —
  // a dropdown of every line of the cockpit, or just its name when there is one.
  const foundry = session.foundry?.name || ''
  $('#oxFoundry').textContent = foundry
  $('#oxPlace').title = foundry
  const lines = session.lines || []
  if (lines.length <= 1) {
    $('#oxPlace').classList.add('single')
    $('#oxOneLine').hidden = false
    $('#oxOneLine').textContent = lines[0]?.name || ''
  }
  const name = session.user?.name || session.user?.sandmanUserId || ''
  $('#oxAv').textContent = initials(name)
  // Who is signed in and their role, as ORBIX's side bar shows them (initials only when it is narrow).
  const role = session.user?.role === 'admin' ? 'Administrator' : 'Operator'
  $('#oxName').textContent = name
  $('#oxRole').textContent = role
  $('#oxUser').title = `${name} · ${role}`

  // The way back: the same address the studio's own Back uses, out of SandMan's frame.
  const back = $('#dlBack')
  $('#oxBack').href = back?.href || session.sandmanUrl || '/'
  if (back?.target) $('#oxBack').target = back.target

  // Every line of this cockpit, in the side bar under the plant: the line strip lives here now.
  const strip = $('#dlLineBar')
  if (strip) {
    strip.classList.remove('dl-in-publish')
    $('#oxLineSlot').append(strip)
    // The line itself is picked from rows drawn like the panel's (the select stays, hidden, as the source).
    linePick.install($('#oxLineSlot'))
    // The publish pill (administrators) sits above the LIVE clock.
    const pill = $('#dlPublish')
    if (pill) $('#oxPubSlot').append(pill)
  }

  nav.install({
    toCockpit: () => { if (admin.isOpen()) admin.close(); maint.close() },
    toAdmin: () => { maint.close(); if (!admin.isOpen()) admin.open() },
    toMaint: page => maint.open(page),
    mayAdmin: canAdminister(),
    mayMaint: maint.mayOpen(),
    loopKey: maint.loopKey,
    screens: maint.screens,
    name,
    fullScreen: toggleFull,
  })

  /*
   * The plant opens with the whole screen: the side panel is put away on every
   * load (nothing is remembered). The bar's side-panel button opens it, with
   * the names (folded with ☰, or on a screen 1180px wide or less); the same
   * button, or any other button of the bar, puts it away again, and so does
   * going to a page from it. Maintenance and Administration keep it beside them.
   */
  $('#oxRailBtn').onclick = () => setRail(!document.body.classList.contains('ox-rc'))
  const tablet = matchMedia('(max-width: 1180px)')
  const startRail = () => setRail(tablet.matches)
  tablet.addEventListener?.('change', startRail)
  startRail()
  document.body.classList.add('ox-hb-hide')
  try { localStorage.removeItem('oxRail'); localStorage.removeItem('oxRailHidden') } catch { /* private mode */ }
  document.addEventListener('click', event => {
    if (document.body.classList.contains('ox-hb-hide')) return
    const hit = event.target.closest?.('#pbar button, #pbar a, #oxNav .oni')
    if (hit && hit.id !== 'oxHd') hidePanel()
  }, true)

  const tick = () => { $('#oxClk').textContent = new Date().toLocaleTimeString('en-GB') }
  tick()
  setInterval(tick, 1000)

  // The panel follows the page that is open (Digital Twin, a Maintenance page, Administration), however it was opened.
  new MutationObserver(nav.sync).observe(document.body, { attributes: true, attributeFilter: ['class'] })
  setInterval(() => { nav.sync(); linePick.sync() }, 700)
  nav.sync()

  // In the publish view the panel stays beside the plant, as in ORBIX (where the twin is a frame beside it).
  syncHeaderButton()

  languages()
}

/**
 * ORBIX's language switch (English / 中文 / 日本語 / Deutsch — sandman/orbix/i18n.js,
 * ported by frontend/studio/port-i18n.mjs): in the side bar, above the LIVE
 * clock. The language is the person's own, kept in their browser.
 * Pages in frames (Component traceability, the KPI pages) follow it too.
 */
function languages() {
  const load = src => new Promise((done, fail) => {
    const script = document.createElement('script')
    script.src = src
    script.onload = done
    script.onerror = fail
    document.head.appendChild(script)
  })
  load('sandman/orbix/i18n-dict.js')
    .then(() => load('sandman/orbix/i18n.js'))
    .then(() => {
      const I = window.ORBIX_I18N
      if (!I) return
      I.mount($('#oxLangSlot'))
      // In English nothing is watched (the Digital Twin changes its text many times a second).
      const watchFrame = frame => { try { if (I.lang() !== 'en' && frame.contentDocument?.body) I.watch(frame.contentDocument) } catch { /* another site's frame */ } }
      document.querySelectorAll('iframe').forEach(watchFrame)
      // A frame's load event does not bubble, but it does pass the document while capturing.
      document.addEventListener('load', event => { if (event.target?.tagName === 'IFRAME') watchFrame(event.target) }, true)
      // A language picked while a frame is open: that frame follows at once (the switch has set it by now).
      document.addEventListener('click', event => {
        if (event.target.closest?.('.oxl-m [data-l]')) document.querySelectorAll('iframe').forEach(watchFrame)
      })
    })
    .catch(() => { /* no switch: the page stays in English */ })
}

/** The publish bar's side-panel button says what it will do. */
function syncHeaderButton() {
  const hidden = document.body.classList.contains('ox-hb-hide')
  const button = document.getElementById('oxHd')
  if (!button) return
  const label = hidden ? 'Show the side panel' : 'Hide the side panel'
  button.title = label
  button.setAttribute('aria-label', label)
  button.classList.toggle('on', !hidden)
}

/** Narrow (icons only) or wide side bar. The plant drawing beside it is told its room changed. */
function setRail(narrow) {
  const was = document.body.classList.contains('ox-rc')
  document.body.classList.toggle('ox-rc', narrow)
  const button = document.getElementById('oxRailBtn')
  if (button) {
    button.title = narrow ? 'Expand the side panel' : 'Collapse the side panel'
    button.setAttribute('aria-label', button.title)
    button.setAttribute('aria-expanded', String(!narrow))
  }
  // The drawing beside it changed width: it is told, so it fits the room it has now.
  nav.closePopups()
  if (was !== narrow) requestAnimationFrame(() => window.dispatchEvent(new Event('resize')))
}

/**
 * The publish bar's side-panel button: bring the panel out, and put it away
 * again for the plant edge to edge (it starts put away on every load).
 */
export function toggleHeader() {
  document.body.classList.toggle('ox-hb-hide')
  syncHeaderButton()
  requestAnimationFrame(() => window.dispatchEvent(new Event('resize')))
}

function hidePanel() {
  if (document.body.classList.contains('ox-hb-hide')) return
  document.body.classList.add('ox-hb-hide')
  nav.closePopups()
  syncHeaderButton()
  requestAnimationFrame(() => window.dispatchEvent(new Event('resize')))
}

/**
 * Full screen — and when the page around us refuses it, say so.
 *
 * Digital Loop runs inside SandMan's page, and a frame may go full screen only
 * if that page allows it (`<iframe allow="fullscreen">`). Where it does not,
 * the browser refuses and the button used to do nothing at all, which reads
 * as broken. F11 is the browser's own full screen and always works.
 */
export function toggleFull() {
  const refused = () => {
    const say = typeof window.toast === 'function' ? window.toast : alert
    say('Full screen is blocked by the page Digital Loop is opened in — press F11 for the browser\'s full screen.')
  }
  try {
    if (document.fullscreenElement) {
      document.exitFullscreen()
      return
    }
    const root = document.documentElement
    if (!document.fullscreenEnabled || !root.requestFullscreen) return refused()
    const asked = root.requestFullscreen()
    if (asked?.catch) asked.catch(refused)
  } catch {
    refused()
  }
}

/**
 * Put the ORBIX side bar on the page. Called once the session is known and the
 * line strip exists, so the plant and the way back can be read from it.
 */
export function installShell() {
  if ($('#oxRail')) return
  build()
}
