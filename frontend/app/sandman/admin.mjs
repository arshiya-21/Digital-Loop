import { canAdminister, canAdminCard, session } from './session.mjs'
import * as designs from './designs.mjs'
import * as studio from './studio.mjs'
import * as kpi from './kpi.mjs'
import { api } from './api.mjs'
import * as maint from './maint.mjs'

/**
 * Administration — one page for teams, alerts and tickets (ORBIX v59 layout).
 *
 * ORBIX puts Administration beside the Digital Twin at the top of the app
 * rather than in a ribbon tab only an editor can reach. Digital Loop does the
 * same, minus ORBIX's Data Management, which is not part of this product:
 *
 *   1 Teams    Teams & emails · Who gets emails · Sent emails · Alert history
 *   2 Library  KPI library (ORBIX kpi.js — see kpi.mjs)
 *   3 Alerts   Tag alerts · Equipment KPI alerts · Component spec limits
 *   4 Tickets  Tickets
 *   5 ORBIX Engine  Component traceability (sandman/orbix/trace.html — see
 *              trace.mjs) · Shift configuration (ORBIX's oxShiftForm)
 *
 * The Library, Equipment KPI alerts and Component spec limits are pages of
 * ORBIX's KPI module, shown inside this page (`.ox-view` sections beside the
 * home one); they carry their own "‹ Administration". Equipment KPIs replace
 * the studio's calculated-field alerts, which are not offered any more.
 *
 * Who sees it: an administrator, and a viewer whose SandMan › User access ›
 * Digital Loop has "Administration" ticked (`administration` in the launch).
 * Everyone else never sees the button.
 *
 * Each card opens the studio's own screen for it (asOpen, rtOpen, tkwRules …)
 * full page, under a bar that leads back here. Those screens change the loop
 * in memory; this module sends just the settings that changed to the server
 * (`/loops/:id/settings`), which lays them over the stored loop and puts them
 * live at once. A viewer cannot save the drawing, and this never sends it.
 */

const $ = selector => document.querySelector(selector)

const ICON = {
  teams: '<circle cx="9" cy="8" r="3.2"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6M16 5.5a3 3 0 010 5.8M18 14.3c1.8.8 3 2.6 3 4.7"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>',
  sent: '<path d="M22 2L11 13M22 2l-7 20-4-9-9-4z"/>',
  tag: '<path d="M20.6 13.4l-7.2 7.2a2 2 0 01-2.8 0L3 13V3h10l7.6 7.6a2 2 0 010 2.8z"/><circle cx="7.5" cy="7.5" r="1.3"/>',
  rules: '<path d="M3 9a2 2 0 002-2h14a2 2 0 002 2v6a2 2 0 00-2 2H5a2 2 0 00-2-2z"/><path d="M13 7v10" stroke-dasharray="2 2"/>',
  clock: '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l3 2M9 2h6"/>',
  list: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-2.9 1.2V21a2 2 0 11-4 0v-.1A1.7 1.7 0 004.6 19.4l-.1.1a2 2 0 11-2.8-2.8l.1-.1A1.7 1.7 0 003 13a2 2 0 110-4h.1A1.7 1.7 0 004.6 4.6l-.1-.1a2 2 0 112.8-2.8l.1.1A1.7 1.7 0 0011 3a2 2 0 114 0v.1a1.7 1.7 0 002.9 1.2l.1-.1a2 2 0 112.8 2.8l-.1.1A1.7 1.7 0 0021 11h.1a2 2 0 110 4z"/>',
  book: '<path d="M4 19.5V5a2 2 0 012-2h13v16H6a2 2 0 00-2 2.5z"/><path d="M9 8h6M9 12h4"/>',
  pulse: '<path d="M3 12h4l3-7 4 14 3-7h4"/>',
  spec: '<path d="M3 6h18M3 12h18M3 18h18"/><path d="M8 3v18M16 9l2 2 3-4"/>',
  trace: '<circle cx="5" cy="12" r="2"/><circle cx="12" cy="6" r="2"/><circle cx="19" cy="12" r="2"/><path d="M7 11l3.5-3.5M14 7.5l3.5 3.5M5 14v5h14v-5"/>',
  shift: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5h4"/>',
  sound: '<path d="M11 5L6 9H3v6h3l5 4z"/><path d="M15.5 8.5a5 5 0 010 7M18.5 5.5a9 9 0 010 13"/>',
  bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 8 3 8H3s3-1 3-8"/><path d="M10.3 20a2 2 0 0 0 3.4 0"/>',
  lines: '<path d="M9 6h12M9 12h12M9 18h12"/><circle cx="4" cy="6" r="1"/><circle cx="4" cy="12" r="1"/><circle cx="4" cy="18" r="1"/>',
  cockpit: '<circle cx="12" cy="12" r="9"/><path d="M12 12l5-3M12 3v2M21 12h-2M5 12H3"/>',
}
const svg = (name, size = 22) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[name]}</svg>`

/**
 * The cards: exactly what the studio's own Administration tab offers in this
 * build — Ticket rules, Deadlines & people and Routing rules are switched off
 * by its v10.4 clean-up (27zi-alert-cleanup.js), so they are not offered here
 * either. `run` names the studio function and its argument; nothing here
 * re-implements those screens.
 */
const GROUPS = [
  {
    title: 'Teams',
    note: 'Create teams and keep their email addresses.',
    cards: [
      { id: 'teams', access: 'teams', icon: 'teams', title: 'Teams & emails', text: 'Teams, people and their email addresses', run: ['asOpen', 1] },
      { id: 'who', access: 'who_gets_emails', icon: 'mail', title: 'Who gets emails', text: 'Choose which team is told for each process zone', run: ['asOpen', 2] },
      { id: 'log', access: 'sent_emails', icon: 'sent', title: 'Sent emails', text: 'Everything queued and sent, with time and status', run: ['rtOpen', 'log'] },
      // Not in ORBIX: one test email, to prove the mail account works (asked for; same access as Sent emails).
      { id: 'mtest', access: 'sent_emails', icon: 'mail', title: 'Test email', text: 'Send one test email to check that email goes out', test: true },
    ],
  },
  {
    title: 'Library',
    note: 'Equations that turn tags into KPIs.',
    cards: [
      { id: 'kplib', access: 'kpi_library', icon: 'book', title: 'KPI library', text: 'Built-in formulas and your own: upload an equation picture or paste it, reuse everywhere', kpi: 'library' },
    ],
  },
  {
    title: 'Alerts',
    note: 'Decide what raises an alert.',
    cards: [
      { id: 'tag', access: 'tag_alerts', icon: 'tag', title: 'Tag alerts', text: 'Limits, email and ticket for every parameter', run: ['asOpen', 3] },
      // The Maintenance module's own pages (ORBIX's legacy.html), for whoever may open Maintenance.
      { id: 'mevents', icon: 'bell', title: 'Maintenance email alerts', text: 'Which work-order events send an email, and to whom', maint: 'events' },
      { id: 'mlog', icon: 'lines', title: 'Alert email log', text: 'Every alert email MyOrbix has sent', maint: 'mlog' },
      { id: 'kpadm', access: 'kpi_alerts', icon: 'pulse', title: 'Equipment KPI alerts', text: 'Equation-based KPIs on every equipment: limits, messages and who is told', kpi: 'admin' },
      { id: 'cspec', access: 'spec_limits', icon: 'spec', title: 'Component spec limits', text: 'Min and Max per component for each process or machine, from the Component Master', kpi: 'cspec' },
    ],
  },
  {
    title: 'Tickets',
    note: 'Turn repeated alerts into tickets and chase them.',
    cards: [
      { id: 'tkrules', access: 'tickets', icon: 'rules', title: 'Ticket rules', text: 'When an alert becomes a ticket and who owns it', run: ['tkwRules'] },
      { id: 'tkset', access: 'tickets', icon: 'clock', title: 'Deadlines & people', text: 'Response and fix deadlines, people and PINs', run: ['tkwSettings'] },
      { id: 'tickets', access: 'tickets', icon: 'list', title: 'Tickets', text: 'Open, in progress and closed tickets', tickets: true },
    ],
  },
  {
    title: 'MyOrbix Engine',
    note: "Follow each component's sand from moulding to the muller.",
    cards: [
      { id: 'trace', access: 'component_trace', icon: 'trace', title: 'Component traceability', text: 'Which component is at the moulding line, the pouring line and the muller, from Production Booking', trace: true },
      { id: 'shift', access: 'shift_config', icon: 'shift', title: 'Shift configuration', text: "The plant's shifts; the production day starts with the first", run: ['oxShiftForm'] },
    ],
  },
]

const esc = s => String(s ?? '').replace(/[&<>"']/g,
  c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))

/* --------------------------------------------------------------- settings ---*/

/** The settings as they stand in the open loop, in the shape the server takes. */
function collect() {
  const DOC = studio.peek('DOC')
  const REG = studio.peek('REG') || {}
  if (!DOC) return null
  const tk = DOC.tk || {}
  const eng = DOC.eng || {}
  const limits = {}
  for (const [id, tag] of Object.entries(REG)) {
    if (!tag || typeof tag !== 'object') continue
    limits[id] = { ll: num(tag.ll), lo: num(tag.lo), hi: num(tag.hi), hh: num(tag.hh) }
  }
  // A copy, not the live objects: the screens edit those in place, and a
  // baseline that is the same object as the edit never differs from it.
  return structuredClone({
    route: DOC.route ?? null,
    eng: { teams: eng.teams ?? null, rules: eng.rules ?? null },
    tk: { set: tk.set ?? null, rules: tk.rules ?? null, eqDays: tk.eqDays ?? null, people: tk.people ?? null },
    limits,
    // Shift configuration: saved once somebody saved shifts (DOC.shiftCfg).
    shifts: DOC.shiftCfg && Array.isArray(DOC.reports?.shifts) ? DOC.reports.shifts.map(x => ({ name: x.name, from: x.from, to: x.to })) : null,
    // Fault alarm sound: on unless somebody turned it off.
    sound: DOC.alarmSound !== false,
  })
}
const num = value => (typeof value === 'number' && Number.isFinite(value) ? value : null)
const sig = value => JSON.stringify(value ?? null)

/** What was there when Administration opened, or after the last save. */
let baseline = null

/** Only what differs from the baseline — so one person's save never rewrites the rest. */
function changes() {
  const now = collect()
  if (!now || !baseline) return null
  const out = {}
  if (sig(now.route) !== sig(baseline.route) && now.route) out.route = now.route

  const eng = {}
  for (const key of ['teams', 'rules']) {
    if (sig(now.eng[key]) !== sig(baseline.eng[key]) && Array.isArray(now.eng[key])) eng[key] = now.eng[key]
  }
  if (Object.keys(eng).length) out.eng = eng

  const tk = {}
  for (const key of ['set', 'rules', 'eqDays', 'people']) {
    const value = now.tk[key]
    if (sig(value) !== sig(baseline.tk[key]) && value && typeof value === 'object') tk[key] = value
  }
  if (Object.keys(tk).length) out.tk = tk

  const limits = {}
  for (const [id, value] of Object.entries(now.limits)) {
    if (sig(value) !== sig(baseline.limits[id])) limits[id] = value
  }
  if (Object.keys(limits).length) out.limits = limits

  if (now.shifts && sig(now.shifts) !== sig(baseline.shifts)) out.shifts = { list: now.shifts }
  if (now.sound !== baseline.sound) out.sound = { on: now.sound }

  return Object.keys(out).length ? { settings: out, snapshot: now } : null
}

let saving = null
let saveTimer = 0

/** Send what changed. Quiet when nothing did. */
async function flush() {
  clearTimeout(saveTimer)
  if (saving) await saving.catch(() => {})
  const diff = changes()
  if (!diff || !designs.current) return
  saving = (async () => {
    try {
      await designs.saveSettings(diff.settings)
      baseline = diff.snapshot
      studio.toast(designs.current.status === 'published'
        ? 'Administration saved — the plant uses these settings now.'
        : 'Administration saved on this loop. Publish the loop to put it live.')
      afterSave()
    } catch (error) {
      studio.toast(`Administration not saved: ${error.message}`)
    }
  })()
  await saving
  saving = null
}

/** A change made on an Administration screen is saved shortly after, not only on close. */
function soon() {
  if (!document.body.classList.contains('dl-adm-on')) return
  clearTimeout(saveTimer)
  saveTimer = setTimeout(flush, 1500)
}

/* ------------------------------------------------------------------- page ---
 *
 * ORBIX v59's Administration "control centre": a strip of the numbers that say
 * whether the plant is set up (teams with email, parameters with limits, open
 * tickets, emails today), then the cards — each with a status pill (what is
 * missing, or that it is complete), a count line and "Open →".
 *
 * The numbers are read from the open loop, the same data the screens behind
 * the cards edit, and refreshed every two seconds while the page is open, so
 * a change made on a card shows here on the way back.
 */

const ARROW = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>'
const pill = (kind, text) => `<span class="cc-p ${kind}">${esc(text)}</span>`

/** What the strip and the cards say, from the loop that is open. */
function stats() {
  const call = name => { const f = studio.peek(name); return typeof f === 'function' ? f() : null }
  const E = call('engDoc') || {}
  const teams = E.teams || []
  const REG = studio.peek('REG') || {}
  const DOC = studio.peek('DOC') || {}
  const T = call('tkDoc') || { list: [], set: {} }
  const out = E.outbox || []
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const ids = Object.keys(REG)
  const now = Date.now()
  const list = T.list || []
  const set = T.set || {}
  return {
    active: Object.values(studio.peek('ALERTS') || {}).filter(x => x && x.active).length,
    unacked: Object.values(studio.peek('ALERTS') || {}).filter(x => x && x.active && !x.acked).length,
    ...kpi.stats(),
    teams: teams.length,
    teamsMail: teams.filter(t => String(t.email || '').trim() || (t.recips || []).some(r => String(r.email || '').trim())).length,
    params: ids.length,
    lim: ids.filter(id => { const t = REG[id] || {}; return t.lo != null || t.hi != null || t.ll != null || t.hh != null }).length,
    zones: (DOC.blocks || []).filter(b => b.type === 'areaBox').length,
    mailToday: out.filter(x => x.t >= +today && x.ch === 'email').length,
    mailWeek: out.filter(x => x.t >= now - 7 * 864e5 && x.ch === 'email').length,
    // Emails waiting to go. A phone notice also says "queued", but nothing sends phone notices here: it is not counted.
    queued: out.filter(x => x.ch === 'email' && /queued/.test(x.status || '')).length,
    open: list.filter(t => !/closed|cancelled/.test(t.status)).length,
    late: list.filter(t => !/closed|cancelled|resolved/.test(t.status) && t.fixDue && now > t.fixDue).length,
    tkDays: set.days || 3,
    ackH: (set.ackH || {}).High || 1,
    fixH: (set.fixH || {}).High || 24,
    people: (call('tkwPeople') || []).length,
  }
}

function paintStats() {
  const page = $('#dlAdmPage')
  if (!page || !isOpen()) return
  let o
  try {
    o = stats()
  } catch {
    return
  }

  const strip = [
    ['Teams with email', `${o.teamsMail} / ${o.teams}`, o.teamsMail < o.teams ? 'warn' : ''],
    ['Parameters with limits', `${o.lim} / ${o.params}`, o.lim < o.params ? 'warn' : ''],
    ['KPIs monitoring', `${o.kpiOn} / ${o.kpis}`, ''],
    ['Open tickets', String(o.open), o.late ? 'bad' : ''],
    ['Emails today', String(o.mailToday), ''],
  ].map(([label, value, kind]) => `<div><span>${esc(label)}</span><b class="${kind}">${esc(value)}</b></div>`).join('')
  const k = page.querySelector('.cc-k')
  if (k && k.innerHTML !== strip) k.innerHTML = strip

  const C = {
    teams: [o.teamsMail < o.teams ? pill('warn', `${o.teams - o.teamsMail} without email`) : pill('ok', 'Complete'), `${o.teams} teams`],
    who: [pill('ok', 'Routed'), `${o.zones} zones`],
    log: [o.queued ? pill('info', `${o.queued} queued`) : pill('ok', 'Up to date'), `${o.mailWeek} sent this week`],
    mtest: mailStat(),
    tickets: [o.late ? pill('bad', `${o.late} overdue`) : pill('ok', 'On time'), `${o.open} open${o.late ? ` · ${o.late} late` : ''}`],
    hist: [o.unacked ? pill('bad', `${o.unacked} not acknowledged`) : pill('ok', 'All acknowledged'), `${o.active} active now`],
    kpadm: [o.kpis ? pill('ok', `${o.kpiOn} monitoring`) : pill('warn', 'None yet'), `${o.kpis} KPIs · ${o.kpis - o.kpiOn} ${o.kpis - o.kpiOn === 1 ? 'draft' : 'drafts'}`],
    cspec: [pill('warn', 'Not checking yet'), `${o.groups} component groups`],
    trace: traceStat(),
    shift: shiftStat(),
    kplib: [pill('ok', 'Ready'), `${o.builtin} built-in · ${o.ownFormulas} own formulas`],
    tkrules: [pill('ok', 'Active'), `After ${o.tkDays} days in a row`],
    tkset: [o.people ? pill('ok', `${o.people} people`) : pill('warn', 'No people yet'), `High ${o.ackH} h / ${o.fixH} h`],
    mevents: ['', 'Which work-order events send an email, and to whom'],
    mlog: ['', 'Every alert email MyOrbix has sent'],
    tag: [o.lim < o.params ? pill('warn', `${o.params - o.lim} without limits`) : pill('ok', 'Complete'), `${o.lim} of ${o.params} parameters have limits`],
  }
  paintSwitches()
  page.querySelectorAll('[data-adm]').forEach(card => {
    const d = C[card.dataset.adm]
    if (!d) return
    const ps = card.querySelector('.cc-ps')
    if (ps.innerHTML !== d[0]) ps.innerHTML = d[0]
    const line = card.querySelector('.cc-line')
    if (line.textContent !== d[1]) line.textContent = d[1]
  })
}

let statsTimer = 0

/** The traceability card: whether the open loop's Production Booking is connected (asked once a minute). */
let traceSeen = { loop: null, at: 0, text: null }
function traceStat() {
  const id = designs.current?.id
  if (id && (traceSeen.loop !== id || Date.now() - traceSeen.at > 60000)) {
    traceSeen = { loop: id, at: Date.now(), text: traceSeen.loop === id ? traceSeen.text : null }
    api.get(`/trace/${encodeURIComponent(id)}/health`)
      .then(h => { traceSeen.text = h.error ? ['warn', 'Not connected', h.error.slice(0, 80)] : ['ok', 'Connected', `${h.rows} booking runs read`] })
      .catch(() => { traceSeen.text = ['warn', 'Not connected', 'Production Booking'] })
  }
  const t = traceSeen.text || ['info', 'Checking', 'Production Booking']
  return [pill(t[0], t[1]), t[2]]
}

/** The Fault alarm sound switch at the top of the page, kept in step with the loop. */
function paintSwitches() {
  const on = (studio.peek('DOC') || {}).alarmSound !== false
  const sw = $('#dlAdmSound')
  if (!sw) return
  if (sw.getAttribute('aria-checked') !== String(on)) sw.setAttribute('aria-checked', String(on))
  const state = sw.querySelector('.adm-snd-s')
  const text = on ? 'On' : 'Off'
  if (state.textContent !== text) state.textContent = text
  sw.title = on
    ? 'Fault alarm sound is on: the plant beeps while a critical alarm is not acknowledged. Click to turn it off.'
    : 'Fault alarm sound is off: alarms still show on screen, without the beep. Click to turn it on.'
}

/**
 * Turn the fault alarm sound on or off for the plant, and save it straight away.
 * If the server does not take it, the switch goes back to what is stored, so it
 * never shows Off while the plant still beeps (the toast says why).
 */
async function toggleSound() {
  const DOC = studio.peek('DOC')
  if (!DOC) return
  const was = DOC.alarmSound
  const on = DOC.alarmSound === false
  if (on) DOC.alarmSound = true
  else DOC.alarmSound = false
  paintStats()
  await flush()
  if (changes()?.settings?.sound) {
    if (was === undefined) delete DOC.alarmSound
    else DOC.alarmSound = was
    paintStats()
  }
}

function shiftStat() {
  const DOC = studio.peek('DOC') || {}
  const list = DOC.shiftCfg && Array.isArray(DOC.reports?.shifts) ? DOC.reports.shifts : null
  return list
    ? [pill('ok', `${list.length} shifts`), `Production day starts ${list[0]?.from || '—'}`]
    : [pill('warn', 'Not saved yet'), 'Using 08:00 · 8-hour shifts']
}

/**
 * The groups and cards this user may open: SandMan › User access › Digital
 * Loop has one tick box per card (see adminCards in middleware/auth.js). A
 * group with none of its cards ticked is left out, and the rest renumber.
 */
const mayCard = card => (card.maint ? maint.mayOpen() : canAdminCard(card.access))

function visibleGroups() {
  return GROUPS
    .map(group => ({ ...group, cards: group.cards.filter(mayCard) }))
    .filter(group => group.cards.length)
}

function buildPage() {
  const page = document.createElement('section')
  page.id = 'dlAdmPage'
  page.className = 'dl-adm'
  page.setAttribute('aria-label', 'Administration')
  page.innerHTML = `
    <div class="dl-adm-in cc ox-view on" id="dlAdmHome">
      <div class="adh">
        <div>
          <h2>Plant &amp; Configuration</h2>
          <p>Teams, alerts, tickets and the MyOrbix Engine in one place. Set them up in this order, top to bottom.</p>
        </div>
        ${canAdminCard('tag_alerts') ? `
        <button type="button" class="adm-snd" id="dlAdmSound" role="switch" aria-checked="true" aria-label="Fault alarm sound">
          ${svg('sound', 18)}<span class="adm-snd-t">Fault alarm sound</span>
          <span class="adm-snd-k"><span></span></span><span class="adm-snd-s">On</span>
        </button>` : ''}
      </div>
      ${visibleGroups().map((group, index) => `
        <div class="adg">
          <div class="adgh"><em>${index + 1}</em><div><h3>${esc(group.title)}</h3><p>${esc(group.note)}</p></div></div>
          <div class="cc-cards">
            ${group.cards.map(card => `
              <div class="cc-card" data-adm="${card.id}" tabindex="0" role="button" title="${esc(card.text)}">
                <i>${svg(card.icon, 18)}</i>
                <b>${esc(card.title)}</b>
                <span class="cc-ps"></span>
                <span class="cc-line"></span>
                <span class="cc-go">Open ${ARROW}</span>
              </div>`).join('')}
          </div>
        </div>`).join('')}
    </div>`
  document.body.append(page)

  const bar = document.createElement('div')
  bar.id = 'dlAdmBar'
  bar.className = 'dl-adm-bar'
  bar.innerHTML = `
    <button type="button" id="dlAdmBack">‹ Administration</button>
    <span class="sep">/</span><b id="dlAdmTitle"></b>
    <button type="button" id="dlAdmX" aria-label="Close" title="Close">✕</button>`
  document.body.append(bar)

  const cards = GROUPS.flatMap(group => group.cards)
  page.querySelectorAll('[data-adm]').forEach(element => {
    const card = cards.find(c => c.id === element.dataset.adm)
    element.onclick = () => openCard(card)
    element.onkeydown = event => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault()
        openCard(card)
      }
    }
  })
  const sound = $('#dlAdmSound')
  if (sound) sound.onclick = () => toggleSound()
  $('#dlAdmBack').onclick = () => closeCard()
  $('#dlAdmX').onclick = () => closeCard()
}

/**
 * The studio's settings getters (tkDoc, rtDoc, engDoc) fill in their
 * defaults the first time they are read — and this page reads them for its
 * numbers. Done after the baseline, that filling looked like somebody's change
 * and was saved as a new version of the loop just for opening Administration.
 * So they are read first, and the baseline includes the defaults.
 */
function fillDefaults() {
  for (const name of ['tkDoc', 'rtDoc', 'engDoc']) {
    try {
      studio.peek(name)?.()
    } catch {}
  }
}

/** Open the Administration page. */
export function open() {
  if (!canAdminister()) return
  if (!designs.current || document.body.classList.contains('dl-demo')) {
    studio.toast(document.body.classList.contains('dl-demo')
      ? 'This is the demo loop, which is not saved — Administration belongs to a saved loop.'
      : 'Open a loop first — Administration belongs to a loop.')
    return
  }
  if (!$('#dlAdmPage')) buildPage()
  showHome()
  // Leave whatever the loop was showing (the Tickets page, a dialog).
  studio.peek('tkPageClose')?.()
  fillDefaults()
  baseline = collect()
  document.body.classList.add('dl-adm-on')
  document.body.classList.remove('dl-adm-card')
  syncButton()
  paintStats()
  clearInterval(statsTimer)
  statsTimer = setInterval(paintStats, 2000)
}

/** Back to the loop (the header's Digital Twin). Anything not yet saved is saved on the way out. */
export async function close() {
  clearInterval(statsTimer)
  closeDialogQuietly()
  document.body.classList.remove('dl-adm-on', 'dl-adm-card')
  syncButton()
  await flush()
}

export const isOpen = () => document.body.classList.contains('dl-adm-on')

/** The control centre, rather than one of the KPI module's pages. */
export function showHome() {
  document.querySelectorAll('#dlAdmPage .ox-view').forEach(view => view.classList.toggle('on', view.id === 'dlAdmHome'))
  paintStats()
}

/** Build the page now (hidden) — the KPI module puts its pages beside it as it loads. */
export function ensurePage() {
  // For everyone: it is only ever shown to whoever may open it (open() checks).
  if (!$('#dlAdmPage')) buildPage()
  return !!$('#dlAdmPage')
}

/* ------------------------------------------------------- a card, full page ---*/

let watcher = null

function openCard(card) {
  if (!card || !mayCard(card)) return
  if (card.maint) {
    // The Maintenance page, on that tab, under a bar back to here (maint.mjs).
    maint.open(card.maint)
    return
  }
  if (card.kpi) {
    if (!kpi.openPage(card.kpi)) studio.toast(`${card.title} is still loading — try again in a moment.`)
    return
  }
  if (card.trace) {
    openTrace(card)
    return
  }
  if (card.test) {
    openMailTest(card)
    return
  }
  if (card.tickets) {
    // The Tickets page is part of the publish view; go there and open it.
    close().then(() => {
      studio.setMode('monitor')
      studio.setPresent(true)
      studio.peek('tkPageOpen')?.()
    })
    return
  }
  const [name, arg] = card.run
  const run = studio.peek(name)
  if (typeof run !== 'function') {
    studio.toast(`${card.title} is not available in this studio.`)
    return
  }
  $('#dlAdmTitle').textContent = card.title
  document.body.classList.add('dl-adm-card')
  // Opening a screen fills in its defaults (an empty team list, the standard
  // deadlines); that is not somebody's change, so the baseline is taken after
  // it — unless an earlier change is still waiting to be saved.
  const pending = changes()
  try {
    arg === undefined ? run() : run(arg)
  } catch (error) {
    console.error(error)
  }
  if (!pending) baseline = collect()
  hideDone()

  // Closing the studio's dialog (Esc, ✕, a click outside) is "back to Administration".
  const modal = $('#modal')
  watcher?.disconnect()
  watcher = new MutationObserver(() => {
    hideDone()
    if (!modal.classList.contains('on')) backToPage()
  })
  watcher.observe(modal, { attributes: true, attributeFilter: ['class'] })
  watcher.observe($('#mbox'), { childList: true, subtree: true })
}

/**
 * Component traceability: ORBIX's page (sandman/orbix/trace.html) in a frame,
 * full page under its own bar. It saves through /api/v1/trace itself; a fresh
 * frame each time, so it always shows the loop that is open now.
 */
function openTrace(card) {
  const page = $('#dlAdmPage')
  let view = $('#dlTraceView')
  if (!view) {
    view = document.createElement('section')
    view.id = 'dlTraceView'
    view.className = 'ox-view dl-trace-view'
    view.innerHTML = `
      <div class="dl-trace-bar"><button type="button" data-tr-back>‹ Administration</button><span class="sep">/</span><b>MyOrbix Engine · ${esc(card.title)}</b><button type="button" data-tr-back aria-label="Close" title="Close">✕</button></div>
      <iframe title="${esc(card.title)}"></iframe>`
    view.querySelectorAll('[data-tr-back]').forEach(button => { button.onclick = () => showHome() })
    page.append(view)
  }
  view.querySelector('iframe').src = `sandman/orbix/trace.html?loop=${encodeURIComponent(designs.current?.id || 'demo')}&t=${Date.now()}`
  page.querySelectorAll('.ox-view').forEach(v => v.classList.toggle('on', v === view))
}

/* ------------------------------------------------------------ test email ---
 *
 * Not in ORBIX: one fixed test email to any one address, so whoever sets up a
 * plant can see that email goes out before an alert depends on it. The server
 * writes the text (POST /alerts/email/test) and answers what happened, with
 * the mail server's own reason when it refused.
 */

/** The card's status: how email leaves now (asked once a minute). */
let mailSeen = { at: 0, text: null }
function mailStat() {
  if (Date.now() - mailSeen.at > 60000) {
    mailSeen.at = Date.now()
    api.get('/alerts/email/status')
      .then(s => { mailSeen.text = s.via === 'Digital Loop' ? ['ok', 'Digital Loop', `From ${s.from}`] : ['info', 'Through SandMan', 'SandMan\'s mail server'] })
      .catch(() => { mailSeen.text = ['warn', 'Unknown', 'Could not ask the server'] })
  }
  const t = mailSeen.text || ['info', 'Checking', 'How email is sent']
  return [pill(t[0], t[1]), t[2]]
}

/** Test email: a popup over Administration, not a page of its own. */
function openMailTest(card) {
  $('#dlMailTestPop')?.remove()
  const pop = document.createElement('div')
  pop.id = 'dlMailTestPop'
  pop.className = 'dl-mtest-pop'
  pop.innerHTML = `
    <div class="dl-mtest" role="dialog" aria-modal="true" aria-labelledby="dlMtTitle">
      <div class="dl-mtest-hd"><h2 id="dlMtTitle">${esc(card.title)}</h2><button type="button" class="dl-mtest-x" data-mt-close aria-label="Close" title="Close">✕</button></div>
      <label for="dlMtTo">Send a test email to</label>
      <div class="dl-mtest-row">
        <input id="dlMtTo" type="email" autocomplete="email" placeholder="name@company.com">
        <button type="button" class="dl-mtest-send" data-mt-send>Send test email</button>
      </div>
      <p class="dl-mtest-note">Checks that alert, ticket and maintenance emails can be delivered. Sends one short email to any address.</p>
      <div class="dl-mtest-out" data-mt-out aria-live="polite"></div>
    </div>`
  const close = () => { pop.remove(); document.removeEventListener('keydown', onKey) }
  const onKey = event => { if (event.key === 'Escape') close() }
  document.addEventListener('keydown', onKey)
  pop.addEventListener('mousedown', event => { if (event.target === pop) close() })
  pop.querySelector('[data-mt-close]').onclick = close
  const input = pop.querySelector('#dlMtTo')
  const out = pop.querySelector('[data-mt-out]')
  const send = pop.querySelector('[data-mt-send]')
  const go = async () => {
    const to = input.value.trim()
    if (!to) { input.focus(); return }
    send.disabled = true
    out.className = 'dl-mtest-out'
    out.textContent = `Sending to ${to}…`
    try {
      const r = await api.post('/alerts/email/test', { to, line: designs.current ? designs.lineIdOf(designs.current) : undefined })
      const why = Object.entries(r.refused || {})
      if (r.sent && r.sent.length) {
        out.className = 'dl-mtest-out ok'
        out.textContent = `Sent to ${r.sent.join(', ')}. Check the inbox (and spam) for "Digital Loop test email".`
      } else {
        out.className = 'dl-mtest-out bad'
        out.textContent = `Not sent: ${why.map(([address, reason]) => `${address} — ${reason}`).join('; ') || 'no reason given'}`
      }
    } catch (error) {
      out.className = 'dl-mtest-out bad'
      out.textContent = `Not sent: ${error.message}`
    } finally {
      send.disabled = false
    }
  }
  send.onclick = go
  input.onkeydown = event => { if (event.key === 'Enter') go() }
  input.value = session.user?.email || ''
  document.body.append(pop)
  input.focus()
  input.select()
}

/** The dialogs' own "Done" closes the dialog; here the bar's ‹ does that. */
function hideDone() {
  document.querySelectorAll('#mbox .mact button').forEach(button => {
    if (button.textContent.trim() === 'Done') button.style.display = 'none'
  })
}

function backToPage() {
  watcher?.disconnect()
  watcher = null
  document.body.classList.remove('dl-adm-card')
  flush()
}

function closeCard() {
  const close = studio.peek('closeModal')
  if (typeof close === 'function') close()
  backToPage()
}

function closeDialogQuietly() {
  watcher?.disconnect()
  watcher = null
  if ($('#modal')?.classList.contains('on')) studio.peek('closeModal')?.()
}

/* ----------------------------------------------------------- the button ---*/

/**
 * "Administration" sits in the line strip, which is in the header while
 * designing and in the publish view's bar otherwise — so it is reachable from
 * both, by exactly the people allowed it.
 */
function addButton() {
  const strip = $('#dlLineBar')
  if (!strip || $('#dlAdm')) return !!strip
  const button = document.createElement('button')
  button.type = 'button'
  button.id = 'dlAdm'
  button.className = 'dl-adm-btn'
  button.title = 'Teams, alert emails, tag alerts and tickets'
  button.innerHTML = `${svg('gear', 16)}<span>Administration</span>`
  button.onclick = () => (isOpen() ? close() : open())
  strip.prepend(button)
  return true
}

function syncButton() {
  const button = $('#dlAdm')
  if (!button) return
  button.hidden = !canAdminister()
  button.setAttribute('aria-pressed', isOpen() ? 'true' : 'false')
}

let afterSave = () => {}

/**
 * Wire it up once the studio and the line strip exist.
 * `onSaved` lets the integration refresh the publish pill and version numbers.
 */
export function install({ onSaved } = {}) {
  if (typeof onSaved === 'function') afterSave = onSaved
  document.body.classList.toggle('dl-can-admin', canAdminister())
  if (!addButton()) setTimeout(() => addButton() && syncButton(), 300)
  syncButton()
  // The studio's screens call save() on every change; that is captured into this event.
  document.addEventListener('dl:docsaved', soon)
  // "Data › Data sources" on the traceability page: back to the studio, its list open.
  document.addEventListener('dl:open-sources', async () => {
    await close()
    studio.peek('sourcesForm')?.()
  })
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && isOpen() && !document.body.classList.contains('dl-adm-card')) close()
  })
}

/** Leaving the loop (another line, another loop) closes Administration first. */
export async function beforeLoopChange() {
  if (isOpen()) await close()
}
