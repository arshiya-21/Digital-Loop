import { session, canAdminister } from './session.mjs'
import * as admin from './admin.mjs'

/**
 * The ORBIX v59 application header, around the Digital Loop studio.
 *
 * ORBIX wraps its plant screen in a white header: the ORBIX logo, the modules
 * (Live Cockpit · Data Management · Administration), and on the right Full
 * screen, the plant, a LIVE clock, Sign out and the user's initials. In ORBIX
 * the studio runs in an iframe under it; here the studio is this page, so the
 * header is put above it and the studio is given the rest of the height.
 *
 * Digital Loop's own version of it:
 *   - no Data Management (not part of Digital Loop);
 *   - Administration only for whoever may use it (admin, or ticked in
 *     SandMan user access) and it opens the Administration page (admin.mjs);
 *   - the plant is the foundry from the session, and the line strip (every
 *     line of the cockpit, the publish pill) lives in this header in every view;
 *   - the signed-in user (name and role) is shown by the avatar;
 *   - "Back to SandMan" takes the place of ORBIX's Sign out.
 *
 * In the publish view the header slides away, as it does in ORBIX: an
 * operator sees the plant and the bar under it.
 */

const $ = selector => document.querySelector(selector)

const ICON = {
  cockpit: '<circle cx="12" cy="12" r="9"/><path d="M12 12l5-3M12 3v2M21 12h-2M5 12H3"/>',
  admin: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-2.9 1.2V21a2 2 0 11-4 0v-.1A1.7 1.7 0 004.6 19.4l-.1.1a2 2 0 11-2.8-2.8l.1-.1A1.7 1.7 0 003 13a2 2 0 110-4h.1A1.7 1.7 0 004.6 4.6l-.1-.1a2 2 0 112.8-2.8l.1.1A1.7 1.7 0 0011 3a2 2 0 114 0v.1a1.7 1.7 0 002.9 1.2l.1-.1a2 2 0 112.8 2.8l-.1.1A1.7 1.7 0 0021 11h.1a2 2 0 110 4z"/>',
}
const svg = name =>
  `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">${ICON[name]}</svg>`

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
  if (sub && sub.textContent !== 'Live Cockpit') sub.textContent = 'Live Cockpit'
  const crumb = $('.docA .bc')
  if (crumb && crumb.textContent !== 'ORBIX ›') crumb.textContent = 'ORBIX ›'
  if (document.title !== 'ORBIX — Live Cockpit') document.title = 'ORBIX — Live Cockpit'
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

  const header = document.createElement('header')
  header.id = 'oxHeader'
  header.className = 'ox-hb'
  header.innerHTML = `
    <span class="oxlk l ox-logo" aria-label="MPM Infosoft ORBIX — Live plant intelligence">
      <span class="co">MPM INFOSOFT</span>
      <img src="sandman/orbix/ox-lockup-light.png" alt="ORBIX">
      <span class="tg">LIVE PLANT INTELLIGENCE</span>
    </span>
    <nav class="ox-tabs" aria-label="Modules">
      <button type="button" class="ox-mod on" data-ox="cockpit">${svg('cockpit')}<span class="ox-lb">Live Cockpit</span></button>
      <button type="button" class="ox-mod" data-ox="admin" hidden>${svg('admin')}<span class="ox-lb">Administration</span></button>
    </nav>
    <div class="ox-r">
      <button type="button" class="ox-chip ox-fs" id="oxFsBtn" title="Use the whole screen">⛶ Full screen</button>
      <span class="ox-place" id="oxPlace">
        <small id="oxFoundry"></small>
        <span class="ox-lines" id="oxLineSlot" aria-label="Production line"></span>
        <b class="ox-oneline" id="oxOneLine" hidden></b>
      </span>
      <span class="ox-pub" id="oxPubSlot"></span>
      <span class="ox-live"><span class="dot"></span>LIVE · <span id="oxClk"></span></span>
      <span class="ox-user" id="oxUser">
        <span class="ox-av" id="oxAv"></span>
      </span>
      <a class="ox-chip ox-back" id="oxBack" href="/" title="Leave Digital Loop and go back to SandMan">‹ Back to SandMan</a>
    </div>`
  document.body.prepend(header)
  document.body.classList.add('ox-shell')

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
  // Initials only, as ORBIX shows them; who it is, and the role, on hover.
  const role = session.user?.role === 'admin' ? 'Administrator' : 'Operator'
  $('#oxUser').title = `${name} · ${role}`

  // The way back: the same address the studio's own Back uses, out of SandMan's frame.
  const back = $('#dlBack')
  $('#oxBack').href = back?.href || session.sandmanUrl || '/'
  if (back?.target) $('#oxBack').target = back.target

  // Every line of this cockpit, in the header: the line strip lives here now.
  const strip = $('#dlLineBar')
  if (strip) {
    strip.classList.remove('dl-in-publish')
    $('#oxLineSlot').append(strip)
    // The publish pill (administrators) sits beside the place, not under it.
    const pill = $('#dlPublish')
    if (pill) $('#oxPubSlot').append(pill)
  }

  const adminTab = header.querySelector('[data-ox="admin"]')
  adminTab.hidden = !canAdminister()
  header.querySelector('[data-ox="cockpit"]').onclick = () => admin.isOpen() && admin.close()
  adminTab.onclick = () => (admin.isOpen() ? null : admin.open())

  $('#oxFsBtn').onclick = toggleFull
  document.addEventListener('fullscreenchange', () => {
    $('#oxFsBtn').textContent = document.fullscreenElement ? '⛶ Exit full screen' : '⛶ Full screen'
  })

  const tick = () => { $('#oxClk').textContent = new Date().toLocaleTimeString('en-GB') }
  tick()
  setInterval(tick, 1000)

  // The tabs follow the Administration page, however it was opened or closed.
  new MutationObserver(syncTabs).observe(document.body, { attributes: true, attributeFilter: ['class'] })
  syncTabs()

  /*
   * In the publish view the header is shown only while somebody has asked for
   * it ("Show header" in the bar), and goes away again at the next thing they
   * do: a press anywhere outside the header — the loop, a bar button, a dialog
   * — or a change of view (Design and back, the Administration page closing).
   */
  document.addEventListener('pointerdown', event => {
    if (!document.body.classList.contains('ox-hb-open')) return
    if (event.target.closest?.('#oxHeader, #oxHd')) return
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
}

/** Put the header away (publish view) and let the bar's header button say so. */
function hideHeader() {
  document.body.classList.remove('ox-hb-open')
  document.getElementById('oxHd')?.classList.remove('on')
}

function syncTabs() {
  const on = document.body.classList.contains('dl-adm-on')
  document.querySelectorAll('.ox-mod').forEach(button =>
    button.classList.toggle('on', (button.dataset.ox === 'admin') === on))
}

/** The publish bar's header button: show or hide this header over the plant (ORBIX "▾ Show header"). */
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
 * Put the ORBIX header on the page. Called once the session is known and the
 * line strip exists, so the plant and the way back can be read from it.
 */
export function installShell() {
  if ($('#oxHeader')) return
  build()
}
