import { session, isAdmin } from './session.mjs'
import * as designs from './designs.mjs'
import * as admin from './admin.mjs'

/**
 * Maintenance — ORBIX's Maintenance module (sandman/orbix/mnt.html, ported by
 * frontend/studio/port-mnt.mjs), opened from the ORBIX side bar.
 *
 * The module is its own page, so it runs in a frame over the studio, beside
 * the side bar, the way the Administration page does. It asks this module
 * (`window.__dlMnt`) which loop it is for:
 *
 *   - a saved loop: equipment, PM plans, work orders, stock and the module's
 *     roles are the loop's, on the server (/api/v1/maint/<loop>, the maint_*
 *     tables). Its equipment list fills from the machines on the drawing;
 *   - the demo loop: ORBIX's sample plant, in memory, never saved.
 *
 * Who sees it: an administrator, and anyone with "Maintenance" in SandMan ›
 * User access › Digital Loop (a SandMan that sends no list allows it). Inside,
 * what each person may do is the module's own roles (Planner, Store,
 * Maintenance Manager, Technician); a Digital Loop administrator starts as its
 * Maintenance Manager and hands the roles out under Administration › Users and
 * roles.
 */

const $ = selector => document.querySelector(selector)
const isDemo = () => document.body.classList.contains('dl-demo') || !designs.current
const keyNow = () => (isDemo() ? 'demo' : designs.current.id)

/** Whether this person may open Maintenance at all. */
export const mayOpen = () => {
  if (isAdmin()) return true
  const buttons = session.user?.buttons
  return !Array.isArray(buttons) || buttons.includes('maintenance')
}

export const isOpen = () => document.body.classList.contains('dl-mnt-on')

/** Which loop Maintenance belongs to now ('demo' for the demo loop). */
export const loopKey = () => (mayOpen() ? keyNow() : '')

/** Master Data people of the loop that is open, as the server last said (Tickets signs people in from them). */
let team = { key: null, people: [] }

/**
 * The module's screens this person's role opens in the loop that is open
 * (dash, eq, plans, wos, stock, io, users), from the server; null in the demo
 * or when the server could not say (then nothing is hidden). The side panel
 * asks again when the loop changes and once a minute; the answer also brings
 * the loop's Master Data people, for Tickets.
 */
export async function screens() {
  const ctx = context()
  const key = keyNow()
  if (ctx.demo) { team = { key, people: [] }; return null }
  try {
    const reply = await fetch(`${ctx.api}/me`, { credentials: 'same-origin', headers: { 'x-requested-with': 'digital-loop' } })
    if (!reply.ok) return null
    const me = await reply.json()
    if (keyNow() === key) team = { key, people: Array.isArray(me.people) ? me.people : [] }
    return Array.isArray(me.mods) ? me.mods : null
  } catch {
    return null
  }
}

/**
 * Tickets (the studio's 27p/27q) takes its people from the Maintenance team
 * (`mntDoc().team`, with a PIN each). That team is now the loop's Master Data
 * people. Digital Loop knows who is signed in (SandMan), so there is no PIN:
 * a listed person is themselves, matched by name; someone not listed is not
 * signed in to Tickets. With nobody listed, Tickets keeps its one "Plant user".
 */
function ticketsPeople() {
  const list = team.key === keyNow() ? team.people : []
  return list.map(p => ({
    id: `mp:${p.name}`,
    name: p.name,
    role: p.label || p.role,
    // Tickets' own words: "incharge" leads (acts on every ticket), "store" has no team.
    rk: p.lead ? 'incharge' : p.store ? 'store' : 'tech',
  }))
}

function tickets() {
  window.mntDoc = () => ({ team: ticketsPeople() })
  const me0 = window.tkwMe
  if (typeof me0 !== 'function' || window.tkwMe.dl) return
  window.tkwMe = Object.assign(() => {
    const people = ticketsPeople()
    if (!people.length) return me0()
    const name = String(session.user?.name || '').trim().toLowerCase()
    return people.find(p => p.name.toLowerCase() === name) || null
  }, { dl: true })
  window.tkwSignIn = () => {
    const say = typeof window.toast === 'function' ? window.toast : alert
    say(ticketsPeople().length
      ? 'Tickets signs you in with your SandMan name. To act on tickets, ask a Maintenance Manager to list you under Master Data › People and email alerts.'
      : 'Nobody is listed in Maintenance Master Data yet: everyone works as the plant user.')
  }
}

/** What the module's page reads when it starts (sandman/orbix/mnt-store.js). */
function context() {
  const demo = isDemo()
  return {
    demo,
    api: demo ? '' : new URL(`api/v1/maint/${encodeURIComponent(designs.current.id)}`, document.baseURI).href,
    plant: session.foundry?.name || 'Plant 1',
    // Whose copy the page keeps in this browser (mnt-store.js): one person never sees another's.
    user: session.user?.sandmanUserId || '',
  }
}

let frameKey = null

function build() {
  const page = document.createElement('section')
  page.id = 'dlMntPage'
  page.className = 'dl-mnt'
  page.setAttribute('aria-label', 'Maintenance')
  document.body.append(page)
  return page
}

/** The frame for the loop that is open now: the one already there, or a new one. */
function frame(route, extra) {
  const page = $('#dlMntPage') || build()
  let el = page.querySelector('iframe')
  if (el && frameKey === keyNow()) {
    if (route) {
      try { el.contentWindow.go?.(route, extra) } catch { /* not loaded yet: the hash below does it */ }
    }
    return el
  }
  el?.remove()
  frameKey = keyNow()
  el = document.createElement('iframe')
  el.title = 'Maintenance'
  el.src = `sandman/orbix/mnt.html${route ? `#${encodeURIComponent(route)}` : ''}`
  // ORBIX's page starts on its Command Centre whatever the address says: once it is there, go to the page asked for.
  if (route) el.addEventListener('load', () => { try { el.contentWindow.go?.(route, extra) } catch { /* the page could not load */ } }, { once: true })
  page.append(el)
  return el
}

/** Open Maintenance (on a page of it: dash, eq, plans, wos, stock, io, users …). */
export function open(route, extra) {
  if (!mayOpen()) return
  // One full page at a time: leave Administration.
  if (admin.isOpen()) admin.close()
  overview(false)
  frame(route, extra)
  document.body.classList.add('dl-mnt-on')
}

export function close() {
  document.body.classList.remove('dl-mnt-on')
}

/**
 * Another loop is about to open: the module belongs to the one that is open,
 * so its page is closed and dropped (it starts again for the next loop).
 */
export function beforeLoopChange() {
  close()
  $('#dlMntPage iframe')?.remove()
  frameKey = null
  overview(false)
  $('#dlMdOv .dl-mdb')?.replaceChildren()
  overKey = null
  SUMMARY.clear()
}

/* ------------------------------------------------ one machine, in the studio --*/

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))

/** Open Maintenance on one machine: its page ('eq') or a new work order for it ('wo'); or one work order ({ wo }). */
export function openMachine(eqId, what = 'eq') {
  open()
  const el = $('#dlMntPage iframe')
  let n = 0
  const now = () => {
    const w = el?.contentWindow
    if (w?.DL_MACHINE && w.document.readyState === 'complete') return w.DL_MACHINE(eqId, what)
    if (++n < 75) setTimeout(now, 200)
  }
  now()
}

/** One machine's maintenance from the server, kept 20 s (the machine panel redraws with its live values). */
const SUMMARY = new Map()
function summary(blk, tag, fresh, eqId) {
  const ctx = context()
  const key = `${keyNow()}|${eqId ? `eq:${eqId}` : blk}`
  const had = SUMMARY.get(key)
  if (had && !fresh && Date.now() - had.at < 20000) return had.ask
  const q = eqId ? `?eq=${encodeURIComponent(eqId)}` : tag ? `?tag=${encodeURIComponent(tag)}` : ''
  const ask = fetch(`${ctx.api}/machine/${encodeURIComponent(blk || '-')}${q}`, {
    credentials: 'same-origin', headers: { 'x-requested-with': 'digital-loop' },
  }).then(async reply => {
    const body = await reply.json().catch(() => ({}))
    if (!reply.ok) throw new Error(body?.error?.message || body?.message || `The server said ${reply.status}.`)
    return body
  })
  SUMMARY.set(key, { at: Date.now(), ask })
  ask.catch(() => SUMMARY.delete(key))
  return ask
}

const day = iso => { if (!iso) return ''; const d = new Date(`${iso}T00:00:00`); return Number.isNaN(+d) ? esc(iso) : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) }
const PRIO = { Critical: 'crit', High: 'high', Medium: 'med', Low: 'low' }

const rupee = n => `₹${Math.round(Number(n) || 0).toLocaleString('en-IN')}`
const hrs = n => (n == null ? '—' : `${Number(n).toLocaleString('en-GB')} h`)
const ago = iso => { if (!iso) return null; const d = Math.round((Date.now() - new Date(`${iso}T00:00:00`)) / 864e5); return Number.isFinite(d) ? d : null }

/** The machine on the drawing (for its QR and SOP), from the studio. */
const blockOf = id => { try { return (typeof DOC !== 'undefined' && DOC.blocks || []).find(x => x.id === id) || null } catch { return null } }

/** Machine QR: what a phone opens when it scans the sticker. */
function qrHtml(b) {
  if (!b || typeof mcUrl !== 'function' || typeof mcQr !== 'function') return ''
  let url = ''
  try { url = mcUrl(b) } catch { return '' }
  return `<div class="dlm-card dlm-qr"><div class="dlm-qr-c">${mcQr(url, 3)}</div><div class="dlm-qr-t"><b>Machine QR — ${esc(b.name)}</b>
    <p>Scan on the shop floor: live readings, alarms, maintenance due, open work orders, last work and SOP.</p>
    <div class="dlm-mono">${esc(url)}</div>
    <div class="dlm-row"><button type="button" class="dlm-b sm" data-dlm-qr="print">Print sticker</button><button type="button" class="dlm-b sm" data-dlm-qr="open">Open card</button></div></div></div>`
}

/** The SOP of the machine's process area: its steps and the documents linked to the machine. */
function sopHtml(b) {
  if (!b || typeof mcArea !== 'function') return ''
  const p = mcArea(b)
  if (!p) return ''
  const sop = p.sop || {}
  const steps = sop.steps || []
  let docs = []
  try { docs = typeof sfDocsOfBlock === 'function' ? sfDocsOfBlock(p, b) : [] } catch { docs = [] }
  if (!steps.length && !docs.length) return ''
  const more = steps.length - 12
  const files = docs.map(d => { let c = {}; try { c = sfCur(d) } catch {} return `<div class="dlm-doc"><span><b>${esc(d.title)}</b><small>v${esc(c.n ?? '')}${c.at ? ` · ${esc(new Date(c.at).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }))}` : ''}</small></span><button type="button" class="dlm-b sm" data-dlm-docv="${esc(d.id)}">View</button><button type="button" class="dlm-b sm" data-dlm-docd="${esc(d.id)}" title="Download">⬇</button></div>` }).join('')
  return `<div class="dlm-card dlm-sop" data-dlm-proc="${esc(p.id)}"><div class="dlm-sub">SOP · ${esc(sop.no || '')} ${esc(p.name || '')}</div>
    ${steps.length ? `<ol class="dlm-ol">${steps.slice(0, 12).map(x => `<li>${esc(x.t)}${x.key ? ` <span>${esc(x.key)}</span>` : ''}</li>`).join('')}</ol>${more > 0 ? `<p class="dlm-e">+ ${more} more step${more === 1 ? '' : 's'} in the full SOP</p>` : ''}` : ''}
    ${files ? `<div class="dlm-docs">${files}</div>` : ''}${steps.length ? '<button type="button" class="dlm-b sm" data-dlm-sop="1">Open full SOP</button>' : ''}</div>`
}

/** The machine's PM plans, laid out like the SOP: one numbered line each, with when it is due. */
function plansHtml(d, may) {
  const plans = d?.plans || []
  const when = p => p.status && p.status !== 'active' ? `<span class="mute">${esc(p.status[0].toUpperCase() + p.status.slice(1))}</span>`
    : p.late ? `<span class="late">${p.daysLate ? `${p.daysLate} day${p.daysLate === 1 ? '' : 's'} overdue` : p.nextAt ? `Due now · ${Number(p.nextAt).toLocaleString('en-GB')} h` : 'Overdue'}</span>`
    : p.nextDue ? `<span>Next ${day(p.nextDue)}</span>` : p.nextAt ? `<span>Next at ${Number(p.nextAt).toLocaleString('en-GB')} h</span>` : ''
  return `<div class="dlm-card dlm-sop dlm-pms"><div class="dlm-sub">PM plans · ${plans.length}</div>
    ${plans.length ? `<ol class="dlm-ol">${plans.map(p => `<li${p.id && may('plans') ? ` class="go" tabindex="0" role="button" data-dlm-plan="${esc(p.id)}" title="Open this PM plan in Maintenance"` : ''}><b>${esc(p.task)}</b>${p.type ? ` <i class="dlm-c">${esc(p.type)}</i>` : ''}
      <div class="dlm-pm-m">${[esc(p.every), p.lastDone ? `last done ${day(p.lastDone)}` : '', p.duration ? `${p.duration} h${p.shutdown ? ' · machine stopped' : ''}` : ''].filter(Boolean).join(' · ')} ${when(p)}</div>
      ${p.steps.length ? `<div class="dlm-pm-s">${p.steps.map(esc).join(' · ')}</div>` : ''}</li>`).join('')}</ol>`
      : '<p class="dlm-e">No PM plan for this machine yet.</p>'}
    ${may('plans') ? '<button type="button" class="dlm-b sm" data-dlm="plan">+ Register PM plan</button>' : ''}</div>`
}

/** Life and health, from the machine's own work orders. */
function lifeHtml(m, d) {
  const H = d?.health
  if (!H) return ''
  const tone = H.score >= 80 ? 'ok' : H.score >= 60 ? 'warn' : 'bad'
  const why = [H.overduePm && `${H.overduePm} PM task${H.overduePm === 1 ? '' : 's'} overdue`, H.lateWo && `${H.lateWo} work order${H.lateWo === 1 ? '' : 's'} overdue`, H.breakdowns90 && `${H.breakdowns90} breakdown${H.breakdowns90 === 1 ? '' : 's'} in 90 days`].filter(Boolean)
  const row = (k, v) => `<div><span>${k}</span><b>${v}</b></div>`
  const spec = [d.spec.make, d.spec.model, d.spec.serial && `S/N ${esc(d.spec.serial)}`].filter(Boolean).map(esc).join(' · ')
  return `<div class="dlm-card dlm-life"><div class="dlm-life-h"><div><div class="dlm-sub">Life &amp; health</div><span class="dlm-tag ${tone}">${esc(H.label)}</span></div>
      <div class="dlm-score" title="100, less 8 for each overdue PM task, 10 for each breakdown in the last 90 days and 5 for each overdue work order"><i><s class="${tone}" style="width:${H.score}%"></s></i><b class="${tone}">${H.score}</b><span>health score</span></div></div>
    ${why.length ? `<ul class="dlm-why">${why.map(x => `<li>${x}</li>`).join('')}</ul>` : '<p class="dlm-e">Nothing overdue and no breakdowns in the last 90 days.</p>'}
    <div class="dlm-facts">
      ${row('Make · model', spec || '—')}${row('Running hours', m.runHours ? hrs(m.runHours) : '—')}
      ${row('Last preventive', H.lastPreventive ? day(H.lastPreventive) : '—')}${row('Last breakdown', H.lastBreakdown ? day(H.lastBreakdown) : 'none recorded')}
      ${row('Last overhaul', H.lastOverhaul ? day(H.lastOverhaul) : '—')}${row('Next overhaul', H.nextOverhaul ? (ago(H.nextOverhaul) <= 0 ? `due in ${-ago(H.nextOverhaul)} days` : `${ago(H.nextOverhaul)} days overdue`) : '—')}
      ${row('Breakdowns · 12 mo / all', `${H.breakdowns12} / ${H.breakdownsAll}`)}${row('Breakdown repair cost · 12 mo', rupee(H.repairCost12))}
      ${row('MTBF · MTTR (12 mo)', `${H.mtbfH != null ? hrs(H.mtbfH) : '—'} · ${H.mttrH != null ? hrs(H.mttrH) : '—'}`)}${row('Availability · 12 mo', `${H.availability.toFixed(1)}%`)}
    </div></div>`
}

/** Alerts (overdue PM and work orders) and jobs (open work orders), as two tabs. */
function alertsHtml(m, d, may) {
  const lateP = (d?.plans || []).filter(p => p.status === 'active' && p.late)
  const lateW = m.open.filter(w => w.late)
  const nA = lateP.length + lateW.length
  const wo = w => `<li${w.id && may('wos') ? ` class="go" tabindex="0" role="button" data-dlm-wo="${esc(w.id)}" title="Open ${esc(w.num)} in Maintenance"` : ''}>
    <span class="dlm-wn">${esc(w.num)}</span><span class="dlm-wt">${esc(w.task)}${w.shortOfParts ? ' <i class="dlm-c warn">Parts short</i>' : ''}</span>
    <span class="dlm-c">${esc(w.stage)}</span>${w.priority ? `<span class="dlm-p ${PRIO[w.priority] || ''}">${esc(w.priority)}</span>` : ''}<span class="dlm-d${w.late ? ' late' : ''}">${w.due ? `${w.late ? 'Overdue · ' : 'Due '}${day(w.due)}` : ''}</span></li>`
  const alerts = lateP.map(p => `<li class="dlm-alert${p.id && may('plans') ? ' go' : ''}"${p.id && may('plans') ? ` tabindex="0" role="button" data-dlm-plan="${esc(p.id)}"` : ''}><span class="dlm-c bad">Overdue</span><span class="dlm-wt"><b>${esc(p.task)}</b><small><i class="dlm-c">PM</i> ${esc(p.every)}${p.daysLate ? ` · ${p.daysLate} day${p.daysLate === 1 ? '' : 's'} overdue` : ''}</small></span></li>`).join('') + lateW.map(wo).join('')
  return `<div class="dlm-at"><div class="dlm-seg" role="tablist"><button type="button" role="tab" class="on" data-dlm-tab="a">Alerts <i>${nA}</i></button><button type="button" role="tab" data-dlm-tab="j">Jobs <i>${m.open.length}</i></button></div>
    <ul class="dlm-l" data-dlm-list="a">${alerts || '<li class="dlm-e">Nothing overdue.</li>'}</ul>
    <ul class="dlm-l" data-dlm-list="j" hidden>${m.open.map(wo).join('') || '<li class="dlm-e">No open work orders.</li>'}</ul></div>`
}

/** The machine's maintenance: the PLC Tag Monitor, the machine panel and Maintenance › Equipment show the same. */
function machineHtml(reply, name, b, opts = {}) {
  const m = reply.machine
  const mods = Array.isArray(reply.mods) ? reply.mods : null
  const may = k => !mods || mods.includes(k)
  if (!m) {
    return `<div class="dlm-none"><b>${esc(name)} is not in Maintenance yet.</b>
      <p>Maintenance lists the machines on this drawing under Equipment. Register it there to plan its PM and raise work orders.</p>
      ${may('eq') ? '<button type="button" class="dlm-b pri" data-dlm="eqlist">Open Maintenance › Equipment</button>' : ''}</div>`
  }
  const d = m.detail || {}
  const L = d.last30 || { jobs: 0, requests: 0, downtimeH: 0, spend: 0 }
  const lw = d.lastWork
  const facts = [m.area && esc(m.area), m.criticality && `Criticality <b>${esc(m.criticality)}</b>`, d.spec?.capacity && esc(d.spec.capacity)].filter(Boolean)
  return `<div class="dlm-top"><div><b class="dlm-n">${esc(m.name || name)}</b>${facts.length ? `<div class="dlm-f">${facts.join(' · ')}</div>` : ''}</div>
      <div class="dlm-acts">${may('plans') ? '<button type="button" class="dlm-b pri" data-dlm="plan">+ Register PM plan</button>' : ''}${opts.edit && may('eq') ? '<button type="button" class="dlm-b" data-dlm="edit">Edit equipment</button>' : ''}</div></div>
    <div class="dlm-cols">
      <div>${qrHtml(b)}${sopHtml(b)}${plansHtml(d, may)}
        <div class="dlm-sub dlm-gap">Last 30 days</div>
        <div class="dlm-k"><div><b>${L.jobs}</b><span>Jobs</span></div><div><b>${L.requests}</b><span>Requests</span></div><div><b>${Number(L.downtimeH).toFixed(1)} h</b><span>Downtime</span></div><div><b>${rupee(L.spend)}</b><span>Spend</span></div></div></div>
      <div>${lifeHtml(m, d)}${alertsHtml(m, d, may)}
        <div class="dlm-sub dlm-gap">Last work</div>
        ${lw ? `<p class="dlm-last"><span class="dlm-wn">${esc(lw.num)}</span> ${esc(lw.task)}${lw.date ? ` · ${day(lw.date)}` : ''}${lw.by ? ` · ${esc(lw.by)}` : ''}${lw.hours ? ` · ${lw.hours} h` : ''}</p>${lw.findings ? `<p class="dlm-e">${esc(lw.findings)}</p>` : ''}` : '<p class="dlm-e">Nothing logged yet.</p>'}
        <p class="dlm-e dlm-gap">30 days: ${L.jobs} job${L.jobs === 1 ? '' : 's'} · ${L.requests} service request${L.requests === 1 ? '' : 's'} · ${Number(L.downtimeH).toFixed(1)} h downtime · spend ${rupee(L.spend)}</p></div>
    </div>`
}

/** A plain sticker page for one machine: its QR, name and description. */
function printSticker(b) {
  if (!b || typeof mcUrl !== 'function') return
  const w = window.open('', '_blank')
  if (!w) return
  const desc = esc(b.props?.desc || '')
  w.document.write(`<!doctype html><meta charset="utf-8"><title>Machine QR — ${esc(b.name)}</title><style>@page{size:A4;margin:12mm}body{font-family:Inter,Segoe UI,Arial,sans-serif;margin:0}.s{width:70mm;border:2px solid #0e2d5c;border-radius:4mm;padding:4mm;text-align:center}.n{font-weight:800;font-size:18pt;color:#0e2d5c}.q svg{width:48mm;height:48mm}.d{font-size:9.5pt;color:#334155}.k{font-size:8pt;color:#1f6feb;margin-top:1.5mm;font-weight:600}</style><div class="s"><div class="n">${esc(b.name)}</div><div class="q">${mcQr(mcUrl(b), 4)}</div><div class="d">${desc}</div><div class="k">Scan: live readings · alarms · maintenance · SOP</div></div><script>setTimeout(()=>print(),300)<\/script>`)
  w.document.close()
}

/** Draw one machine into `pane`, and wire its buttons. `leave` closes whatever the pane sits in before Maintenance opens. */
function drawMachine(pane, b, leave, fresh, opts = {}) {
  if (isDemo()) {
    pane.innerHTML = `<div class="dlm-none"><b>The demo loop's maintenance is ORBIX's sample plant.</b><p>Open Maintenance to see its equipment, PM plans and work orders.</p><button type="button" class="dlm-b pri" data-dlm="eqlist">Open Maintenance</button></div>`
  } else if (!pane.firstElementChild) {
    pane.innerHTML = '<p class="dlm-e">Loading maintenance…</p>'
  }
  const wire = (reply, blk) => {
    const eqId = reply?.machine?.eqId
    pane.querySelectorAll('[data-dlm]').forEach(x => {
      x.onclick = () => {
        leave?.()
        if (x.dataset.dlm === 'eqlist' || !eqId) open('eq')
        else openMachine(eqId, x.dataset.dlm)
      }
    })
    const act = (sel, fn) => pane.querySelectorAll(sel).forEach(x => {
      x.onclick = () => fn(x)
      if (x.getAttribute('role') === 'button') x.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fn(x) } }
    })
    act('[data-dlm-wo]', x => { leave?.(); openMachine(eqId, { wo: x.dataset.dlmWo }) })
    act('[data-dlm-plan]', x => { leave?.(); openMachine(eqId, { plan: x.dataset.dlmPlan }) })
    act('[data-dlm-tab]', x => {
      pane.querySelectorAll('[data-dlm-tab]').forEach(y => y.classList.toggle('on', y === x))
      pane.querySelectorAll('[data-dlm-list]').forEach(l => { l.hidden = l.dataset.dlmList !== x.dataset.dlmTab })
    })
    act('[data-dlm-qr]', x => {
      if (!blk) return
      if (x.dataset.dlmQr === 'print') printSticker(blk)
      else window.open(mcUrl(blk), '_blank', 'noopener')
    })
    const proc = () => { const id = pane.querySelector('[data-dlm-proc]')?.dataset.dlmProc; return (typeof DOC !== 'undefined' && DOC.cps || []).find(p => String(p.id) === id) }
    act('[data-dlm-sop]', () => { const p = proc(); if (p) { leave?.(); openCP(p.id, 'sop') } })
    act('[data-dlm-docv]', () => { const p = proc(); if (p) { leave?.(); openCP(p.id, 'docs') } })
    act('[data-dlm-docd]', x => { const p = proc(); try { const doc = sfDocs(p).find(y => y.id === x.dataset.dlmDocd); if (doc) sfDownload(sfCur(doc)) } catch {} })
  }
  if (isDemo()) return wire(null)
  summary(b ? b.id : '-', b ? (b.props?.tag || b.name) : '', fresh, opts.eqId).then(reply => {
    if (!pane.isConnected) return
    const blk = b || blockOf(reply?.machine?.blk)
    pane.innerHTML = machineHtml(reply, blk?.name || reply?.machine?.name || '', blk, opts)
    wire(reply, blk)
  }).catch(error => {
    if (pane.isConnected) pane.innerHTML = `<p class="dlm-e err">Maintenance could not be read: ${esc(error.message)}</p>`
  })
}

/**
 * Maintenance › Equipment: a click on a machine opens its maintenance in a
 * large pop-up over the page (the same view as the PLC Tag Monitor's tab), with
 * "Edit equipment" for the module's own details form.
 */
function equipmentPopup(eqId) {
  let ov = $('#dlmEqPop')
  if (!ov) {
    ov = document.createElement('div')
    ov.id = 'dlmEqPop'
    ov.className = 'dlm-pop'
    ov.setAttribute('role', 'dialog')
    ov.setAttribute('aria-modal', 'true')
    ov.innerHTML = '<div class="dlm-pop-box"><header><h3>Equipment</h3><button type="button" class="dlm-pop-x" aria-label="Close" title="Close (Esc)">✕</button></header><div class="dlm-pane dlm-pop-body"></div></div>'
    document.body.appendChild(ov)
    ov.addEventListener('pointerdown', e => { if (e.target === ov) closePop() })
    ov.querySelector('.dlm-pop-x').onclick = () => closePop()
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && !ov.hidden) closePop() })
  }
  const pane = ov.querySelector('.dlm-pop-body')
  pane.replaceChildren()
  ov.hidden = false
  ov.querySelector('h3').textContent = 'Equipment'
  drawMachine(pane, null, closePop, true, { eqId, edit: true })
  setTimeout(() => { const n = pane.querySelector('.dlm-n'); if (n) ov.querySelector('h3').textContent = n.textContent }, 600)
  ov.querySelector('.dlm-pop-x').focus()
}
function closePop() { const ov = $('#dlmEqPop'); if (ov) ov.hidden = true }

/**
 * The studio's two places for one machine, as ORBIX's studio has them:
 * "Live data | Maintenance" tabs on the PLC Tag Monitor (15d-plc-monitor.js)
 * and a Maintenance tab on the machine panel (05-panels.js). The studio calls
 * these when they exist; only people who may open Maintenance get them.
 */
let pmTab = 'live'
function studioHooks() {
  window.pmMntMount = (ov, scope, b) => {
    if (!mayOpen() || !b) return
    const head = ov.querySelector('.pm-head')
    if (!head) return
    head.insertAdjacentHTML('afterend', '<div class="pm-tabs dlm-tabs" role="tablist"><button type="button" role="tab" data-pmt="live">Live data</button><button type="button" role="tab" data-pmt="mnt">Maintenance</button></div><div class="dlm-pane" id="pmMnt" hidden></div>')
    const pane = ov.querySelector('#pmMnt')
    ov.querySelector('.pm-box')?.classList.add('dlm-big')
    const parts = ['.pm-bar', '.pm-msg', '.pm-scroll'].map(s => ov.querySelector(s))
    const show = which => {
      pmTab = which
      ov.querySelectorAll('[data-pmt]').forEach(x => { x.classList.toggle('on', x.dataset.pmt === which); x.setAttribute('aria-selected', String(x.dataset.pmt === which)) })
      parts.forEach(el => el && el.classList.toggle('dlm-hide', which !== 'live'))
      ov.querySelector('#pmRefresh')?.classList.toggle('dlm-hide', which !== 'live')
      pane.hidden = which !== 'mnt'
      if (which === 'mnt') drawMachine(pane, b, () => window.closePlcMonitor?.(), true)
    }
    ov.querySelectorAll('[data-pmt]').forEach(x => { x.onclick = () => show(x.dataset.pmt) })
    show(pmTab)
  }
  // The machine panel: a tab only for people who may open Maintenance (null: no tab).
  // Maintenance › Equipment (the module, in its frame) opens a machine here, over the whole page.
  window.DL_EQ_POPUP = eqId => { if (mayOpen() && eqId) equipmentPopup(String(eqId)) }
  window.mntTab = () => (mayOpen() ? '<div class="dlm-pane dlm-side"></div>' : null)
  window.bindMntTab = (b, T) => {
    const pane = T.querySelector('.dlm-side')
    if (pane) drawMachine(pane, b, null, false)
  }
}

/* --------------------------------------- the overview, over the plant --*/

/**
 * ORBIX's bottom-bar Maintenance button: the Maintenance overview (the
 * module's Command Centre, `?only=dash`) over the plant, between the top and
 * the bar, with "Open Maintenance" and ✕. A second click closes it.
 */
let overKey = null
function overview(on) {
  let o = $('#dlMdOv')
  if (!on) { if (o) o.hidden = true; $('#pMnt')?.classList.remove('on'); return }
  if (!o) {
    o = document.createElement('div')
    o.id = 'dlMdOv'
    o.className = 'dl-mdov'
    o.setAttribute('role', 'dialog')
    o.setAttribute('aria-label', 'Maintenance overview')
    o.innerHTML = '<div class="dl-mdh"><b>Maintenance overview</b><span class="sp"></span><button type="button" class="dlm-b pri" id="dlMdFull">Open Maintenance</button><button type="button" class="dl-mdx" id="dlMdX" aria-label="Close" title="Close (Esc)">✕</button></div><div class="dl-mdb"></div>'
    document.body.append(o)
    o.querySelector('#dlMdX').onclick = () => overview(false)
    o.querySelector('#dlMdFull').onclick = () => { overview(false); open() }
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && !o.hidden) overview(false) })
  }
  if (overKey !== keyNow()) {
    overKey = keyNow()
    o.querySelector('.dl-mdb').innerHTML = '<iframe title="Maintenance overview" src="sandman/orbix/mnt.html?only=dash"></iframe>'
  }
  // Between the top of the plant and its bar, beside the side panel.
  const app = $('.app')?.getBoundingClientRect()
  const bar = $('#pbar')
  const pb = bar && bar.offsetParent ? bar.getBoundingClientRect() : null
  if (app) {
    o.style.left = `${Math.round(app.left) + 12}px`
    o.style.right = `${Math.round(innerWidth - app.right) + 12}px`
  }
  o.style.top = '12px'
  o.style.bottom = pb ? `${Math.round(innerHeight - pb.top) + 10}px` : '12px'
  o.hidden = false
  $('#pMnt')?.classList.add('on')
}

const WRENCH = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.6 2.6-2.4-.6-.6-2.4z"/></svg>'
const TIP = 'Maintenance — equipment, PM plans, work orders and store stock'

/**
 * The Maintenance buttons the studio had before: #pMnt in the publish bar
 * (after QR cards; publish-bar.mjs gives it ORBIX's icon, and SandMan's
 * "Maintenance" tick in user access hides it — publish-view.mjs) and #vMnt in
 * the View ribbon's Shop floor group, beside Machine QR. The bar's opens the
 * Maintenance overview over the plant, as ORBIX's does; the ribbon's opens the module.
 * Added here rather than in the studio's files, so an upstream studio drop
 * does not take them away.
 */
function buttons() {
  if (!mayOpen()) return
  const qr = $('#pQR')
  if (qr && !$('#pMnt')) {
    qr.insertAdjacentHTML('afterend', `<button class="p10 p-mnt" id="pMnt" title="Maintenance overview" aria-label="Maintenance overview">🔧<span class="p10t"> Maintenance</span></button>`)
  }
  const vq = $('#vQR')
  if (vq && !$('#vMnt')) {
    vq.insertAdjacentHTML('afterend', `<button class="ib rbig" id="vMnt" title="${TIP}">${WRENCH}<span class="rl">Maintenance</span></button>`)
  }
}

export function install() {
  Object.defineProperty(window, '__dlMnt', { configurable: true, get: context })
  tickets()
  studioHooks()
  // ORBIX's shell function: the module asks it to open one of its pages.
  // The overview asks it for any other page, with what to open there (a work order, a machine).
  window.ORBIX_MNT_GO = (page, extra) => open({ inv: 'stock', setup: 'masters' }[page] || page, extra)
  buttons()
  // The studio builds its bars as it starts; a button that was not there yet is added when it is.
  let tries = 0
  const again = setInterval(() => { buttons(); if (($('#pMnt') && $('#vMnt')) || ++tries > 30) clearInterval(again) }, 1000)
  // One handler for both, wherever the bars move them.
  // The plant's bar opens the overview over the plant (ORBIX); the design ribbon opens the module.
  document.addEventListener('click', event => {
    if (event.target.closest?.('#vMnt')) return open()
    if (event.target.closest?.('#pMnt')) overview($('#dlMdOv')?.hidden !== false)
  })
}
