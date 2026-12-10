import { session, canAdminister } from './session.mjs'
import * as admin from './admin.mjs'

/**
 * The ORBIX application frame, around the Digital Loop studio.
 *
 * ORBIX puts its modules in a dark side bar on the left: logo, the signed-in
 * user, the plant and line, the modules, then the publish pill, the language
 * and the way back, and a LIVE clock with Full screen at the foot. There is no
 * top bar. The side bar folds to icons and starts narrow, so the drawing has
 * the room; only its own button widens it, and it stays as it was left while
 * moving between modules (a reload starts it narrow again). In ORBIX the studio runs
 * in an iframe beside it; here the studio is this page, so the page is moved
 * right by the side bar's width (the studio's own .rail is its tool strip,
 * hence ox-rail here).
 *
 * Digital Loop's own version of it:
 *   - no Maintenance or Data Management (not part of this drop);
 *   - Administration only for whoever may use it (admin, or ticked in
 *     SandMan user access) and it opens the Administration page (admin.mjs);
 *   - the plant is the foundry from the session, with the line picker under it;
 *   - "Back to SandMan" takes the place of ORBIX's Sign out.
 *
 * In the publish view the side bar slides away, as in ORBIX: an operator sees
 * the plant and the bar under it, whose side-bar button brings it back.
 */

const $ = selector => document.querySelector(selector)

const ICON = {
  cockpit: '<circle cx="12" cy="12" r="9"/><path d="M12 12l5-3M12 3v2M21 12h-2M5 12H3"/>',
  admin: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-2.9 1.2V21a2 2 0 11-4 0v-.1A1.7 1.7 0 004.6 19.4l-.1.1a2 2 0 11-2.8-2.8l.1-.1A1.7 1.7 0 003 13a2 2 0 110-4h.1A1.7 1.7 0 004.6 4.6l-.1-.1a2 2 0 112.8-2.8l.1.1A1.7 1.7 0 0011 3a2 2 0 114 0v.1a1.7 1.7 0 002.9 1.2l.1-.1a2 2 0 112.8 2.8l-.1.1A1.7 1.7 0 0021 11h.1a2 2 0 110 4z"/>',
}
const svg = name =>
  `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">${ICON[name]}</svg>`
/** A line icon from one path, as ORBIX's side bar draws them. */
const line = (d, cls = '') =>
  `<svg viewBox="0 0 24 24" class="${cls}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`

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
  rail.setAttribute('aria-label', 'Modules')
  rail.innerHTML = `
    <div class="ox-rtop">
      <span class="ox-rmk" aria-label="ORBIX by MPM Infosoft"><img src="sandman/orbix/ox-mark.png" alt=""><span><b>ORBIX</b><small>MPM INFOSOFT</small></span></span>
      <button type="button" class="ox-rcol" id="oxRailBtn">${line('M15 6l-6 6 6 6')}</button>
    </div>
    <div class="ox-rus">
      <div class="ox-me" id="oxUser"><span class="ox-av" id="oxAv"></span><span class="ox-tx"><b id="oxName"></b><span id="oxRole"></span></span></div>
      <div class="ox-place" id="oxPlace">
        ${line('M3 21V10l6 4V10l6 4V4h6v17z M7 17h2M12 17h2M17 17h1', 'ox-fi')}
        <span class="ox-v">
          <small>Plant</small><span class="ox-pv" id="oxFoundry"></span>
          <span class="ox-lines" id="oxLineSlot" aria-label="Production line"></span>
          <b class="ox-oneline" id="oxOneLine" hidden></b>
        </span>
      </div>
    </div>
    <nav class="ox-tabs" aria-label="Modules">
      <button type="button" class="ox-mod on" data-ox="cockpit" title="Digital Twin">${svg('cockpit')}<span class="ox-lb">Digital Twin</span></button>
      <button type="button" class="ox-mod" data-ox="admin" title="Administration" hidden>${svg('admin')}<span class="ox-lb">Administration</span></button>
    </nav>
    <div class="ox-rx">
      <span class="ox-pub" id="oxPubSlot"></span>
      <span class="ox-lang" id="oxLangSlot"></span>
      <a class="ox-rback" id="oxBack" href="/" title="Leave Digital Loop and go back to SandMan">${line('M15 18l-6-6 6-6')}<span class="ox-lb">Back to SandMan</span></a>
    </div>
    <div class="ox-rbot">
      <span class="ox-live"><span class="dot"></span>LIVE · <span id="oxClk"></span></span>
      <span class="ox-ric">
        <button type="button" id="oxFsBtn" title="Full screen" aria-label="Full screen">${line('M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5')}</button>
      </span>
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
    // The publish pill (administrators) sits above the LIVE clock.
    const pill = $('#dlPublish')
    if (pill) $('#oxPubSlot').append(pill)
  }

  const adminTab = rail.querySelector('[data-ox="admin"]')
  adminTab.hidden = !canAdminister()
  rail.querySelector('[data-ox="cockpit"]').onclick = () => admin.isOpen() && admin.close()
  adminTab.onclick = () => (admin.isOpen() ? null : admin.open())

  $('#oxFsBtn').onclick = toggleFull
  document.addEventListener('fullscreenchange', () => {
    const label = document.fullscreenElement ? 'Exit full screen' : 'Full screen'
    $('#oxFsBtn').title = label
    $('#oxFsBtn').setAttribute('aria-label', label)
  })
  $('#oxRailBtn').onclick = () => setRail(!document.body.classList.contains('ox-rc'))
  // Narrow on every load; not remembered, so a reload is back to the default.
  setRail(true)

  const tick = () => { $('#oxClk').textContent = new Date().toLocaleTimeString('en-GB') }
  tick()
  setInterval(tick, 1000)

  // The tabs follow the Administration page, however it was opened or closed.
  new MutationObserver(syncTabs).observe(document.body, { attributes: true, attributeFilter: ['class'] })
  syncTabs()

  /*
   * In the publish view the side bar is shown only while somebody has asked
   * for it (the side-bar button in the bar), and goes away again at the next
   * thing they do: a press anywhere outside it — the loop, a bar button, a
   * dialog — or a change of view (Design and back, the Administration page
   * closing).
   */
  document.addEventListener('pointerdown', event => {
    if (!document.body.classList.contains('ox-hb-open')) return
    if (event.target.closest?.('#oxRail, #oxHd')) return
    hideHeader()
  }, true)
  let wasPresent = document.body.classList.contains('present')
  new MutationObserver(() => {
    const present = document.body.classList.contains('present')
    if (present !== wasPresent) {
      wasPresent = present
      hideHeader()
    }
  }).observe(document.body, { attributes: true, attributeFilter: ['class'] })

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

/** Put the side bar away (publish view) and let the bar's side-bar button say so. */
function hideHeader() {
  document.body.classList.remove('ox-hb-open')
  document.getElementById('oxHd')?.classList.remove('on')
}

/** The tab that is on follows the Administration page. The side bar's width is left as it is. */
function syncTabs() {
  const on = document.body.classList.contains('dl-adm-on')
  document.querySelectorAll('.ox-mod').forEach(button =>
    button.classList.toggle('on', (button.dataset.ox === 'admin') === on))
}

/** Narrow (icons only) or wide side bar. The plant drawing beside it is told its room changed. */
function setRail(narrow) {
  const was = document.body.classList.contains('ox-rc')
  document.body.classList.toggle('ox-rc', narrow)
  const button = document.getElementById('oxRailBtn')
  if (button) {
    button.title = narrow ? 'Expand the side bar' : 'Collapse the side bar'
    button.setAttribute('aria-label', button.title)
    button.setAttribute('aria-expanded', String(!narrow))
  }
  // The drawing beside it changed width — except in the publish view, where the side bar
  // lies over the plant and nothing under it moved, so a refit there would be wasted work.
  if (was !== narrow && !document.body.classList.contains('present')) {
    requestAnimationFrame(() => window.dispatchEvent(new Event('resize')))
  }
}

/** The publish bar's side-bar button: show or hide the side bar over the plant. */
export function toggleHeader() {
  const open = document.body.classList.toggle('ox-hb-open')
  document.getElementById('oxHd')?.classList.toggle('on', open)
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
