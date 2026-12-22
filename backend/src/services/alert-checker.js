import { db, transaction } from '../config/db.js'
import { linkedTags, externalTags } from './live-tags.js'
import { cachedValues } from './live-cache.js'
import { readValues, isOnline } from './sandman.js'
import { sendMail } from './mailer.js'
import { latestValues } from './db-connect.js'
import { LoopEngine, engineError } from './alert-engine.js'
import { writeAlertRecords, CLOSED } from './alert-store.js'
import { componentLimits, componentSev, groupMessage } from './component-limits.js'

/**
 * SERVER-SIDE ALERT CHECKER
 *
 * Alerts used to happen only while a screen had the loop open in the Publish
 * view: the browser read the values, decided, emailed and counted ticket days.
 * With every screen closed — nights, weekends, a control-room PC switched off —
 * nothing was checked. This does the same work in the backend, every 30 s, for
 * every published loop, with nobody signed in:
 *
 *   1. read the loop's linked readings exactly as the screens do (through
 *      SandMan, sharing the same 30 s cache, plus registered databases);
 *   2. work out ƒx fields and engineered alerts with the studio's own code
 *      (services/alert-engine.js), and tag / ƒx LL / HH limits;
 *   3. email through SandMan to the teams set in Administration — process zone
 *      routing, the per-alert Email switch, the repeat minutes, Critical only
 *      for tags (as the studio);
 *   4. record the alert history and the email log, count ticket days, create
 *      and reopen tickets — the same rows the screens read (alert-store.js).
 *
 * Only real readings can alert: a reading not linked to a database has no value
 * here and is never simulated. While this runs, screens leave emailing to it
 * (`serverChecking()` → alert-records GET → alert-mail.mjs), so nobody is told
 * twice; tickets and history from both meet in the same merged rows.
 *
 * DL_ALERT_CHECKS=0 switches it off; DL_ALERT_CHECK_MS sets the interval.
 */

const EVERY = Math.max(10_000, Number(process.env.DL_ALERT_CHECK_MS) || 30_000)
const ENABLED = process.env.DL_ALERT_CHECKS !== '0'
const SEVN = ['', 'Cautionary', 'Warning', 'Critical']
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/
/** A reading that has not come back in the replies for this long is "no data": its alert neither starts, clears nor counts. */
const STALE_MS = Math.max(90_000, EVERY * 3)
/** With no data this long, an active alert is closed quietly (no "Back to normal": nobody saw it come back). */
const NO_DATA_CLEAR_MS = 30 * 60_000
/** An active limit alarm clears only once the value is this fraction of the way back inside (the studio's ALCFG.deadband). */
const DEADBAND = 0.03
/** Ticket deadlines that passed longer ago than this (while the server was off) are marked, not emailed late. */
const LATE_ESCALATION_MS = 3 * 86_400_000
const ACTIVE_TICKET = ['new', 'ack', 'progress', 'waiting']

let timer = null
let busy = false
let lastDone = 0
const IDS = /^\d+$/
const complained = new Map() // loop → the last failure printed
export const serverChecking = () => ENABLED && !engineError() && Date.now() - lastDone < EVERY * 3

/** Per loop: the evaluation context for its published version, and each alert's state. */
const LOOPS = new Map()

export function startAlertChecker() {
  if (!ENABLED || timer) return
  const run = () => cycle().catch(error => console.error(`   !  alert checker: ${error.message}`))
  timer = setInterval(run, EVERY)
  timer.unref?.()
  setTimeout(run, 5000).unref?.()
  console.log(`   ·  alert checker: every ${EVERY / 1000} s`)
}
export function stopAlertChecker() {
  clearInterval(timer)
  timer = null
}

/** One pass over every published loop. Exported for tests. */
export async function cycle() {
  if (busy) return
  busy = true
  try {
    if (engineError()) return
    if (!(await isOnline())) return // SandMan down: no readings, so nothing to decide on
    const loops = await db.prepare(
      `SELECT d.id, d.foundry_id, d.line_id, d.name, d.published_version_id, f.database_name
         FROM design d LEFT JOIN foundry_info f ON f.foundry_id = d.foundry_id
        WHERE d.status = 'published' AND d.published_version_id IS NOT NULL`
    ).all()
    for (const loop of loops) {
      try {
        await checkLoop(loop)
      } catch (error) {
        // the same failure is printed once an hour per loop, not every 30 s
        const said = complained.get(loop.id)
        if (!said || said.message !== error.message || Date.now() - said.at > 3_600_000) {
          complained.set(loop.id, { message: error.message, at: Date.now() })
          console.error(`   !  alert check of loop ${loop.id}: ${error.message}`)
        }
      }
    }
    lastDone = Date.now()
  } finally {
    busy = false
  }
}

/* --------------------------------------------------------------- readings */

async function readingsOf(loop, layout) {
  const tags = linkedTags(layout, loop.database_name)
  const external = externalTags(layout)
  const values = {}
  // SandMan knows foundries and lines by number only (it answers 400 to anything else, e.g. a test loop's ids)
  if (tags.length && IDS.test(String(loop.foundry_id)) && IDS.test(String(loop.line_id))) {
    const foundry = String(loop.foundry_id), line = String(loop.line_id)
    const got = await cachedValues(foundry, line, tags, () => readValues({ foundry, line, tags }))
    // An old answer kept while SandMan does not reply is not new data: those readings go "no data" instead.
    if (!got?.stale) Object.assign(values, got?.values || {})
  }
  for (const [connectionId, list] of external) {
    const row = await db.prepare('SELECT * FROM db_connection WHERE id = ?').get(connectionId)
    if (!row || (row.foundry_id && String(row.foundry_id) !== String(loop.foundry_id))) continue
    try {
      Object.assign(values, (await latestValues(row, list)).values || {})
    } catch {
      // that database is unreachable this time; its readings simply have no value
    }
  }
  return { values, any: tags.length > 0 || external.size > 0 }
}

/**
 * The last value of every reading, for the QR sticker pages (machine and category), which have no session to ask
 * SandMan with. Screens store these while they poll; this stores them with no screen open — real plant values and
 * the ƒx results worked out from them, never a simulated number.
 */
async function storeReadings(loopId, values, E) {
  const stamp = new Date().toISOString()
  const rows = []
  for (const [tag, v] of Object.entries(values || {})) {
    if (!v || v.value === null || v.value === undefined) continue
    const n = typeof v.value === 'number' ? v.value : Number(v.value)
    const isNum = Number.isFinite(n) && String(v.value).trim() !== ''
    rows.push([loopId, String(tag).slice(0, 160), isNum ? n : null, isNum ? null : String(v.value).slice(0, 200), v.recordedAt ? String(v.recordedAt).slice(0, 60) : null, stamp])
  }
  for (const c of Array.isArray(E.DOC.calc) ? E.DOC.calc : []) {
    for (const I of E.sandbox.ctInstances(c)) {
      const v = E.value(I.id)
      if (v != null) rows.push([loopId, String(I.id).slice(0, 160), v, null, null, stamp])
    }
  }
  for (const r of rows) {
    await db.prepare(
      `INSERT INTO tag_reading (design_id, tag_id, num_value, text_value, recorded_at, read_at) VALUES (?,?,?,?,?,?)
       ON DUPLICATE KEY UPDATE num_value = VALUES(num_value), text_value = VALUES(text_value),
         recorded_at = VALUES(recorded_at), read_at = VALUES(read_at)`
    ).run(...r)
  }
}

/* --------------------------------------------------------------- severity */

/**
 * A reading's severity against its limits, as the studio's sevAt (02-model.js): 3 past Low-Low / High-High
 * (Critical), 2 past Low / High or outside a set-point band (Warning), else 0. Outside the reading's valid range
 * it is "not measuring", never an alarm. db > 0 moves every limit toward the optimal value by that fraction:
 * used only to decide when an ACTIVE alarm may clear, so a value hovering on a limit does not flap.
 */
export function tagSev(t, v, db = 0, valueOf = () => null) {
  if (!t || v == null || !Number.isFinite(v)) return 0
  if ((t.alVmin != null && v < +t.alVmin) || (t.alVmax != null && v > +t.alVmax)) return 0
  const typ = t.typ != null && Number.isFinite(+t.typ) ? +t.typ : null
  const toward = (L, sign) => (L == null || L === '' ? null : +L + sign * db * Math.abs(+L - (typ ?? 0)))
  const hh = toward(t.hh, -1), hi = toward(t.hi, -1), lo = toward(t.lo, 1), ll = toward(t.ll, 1)
  if ((hh != null && v >= hh) || (ll != null && v <= ll)) return 3
  if (t.alSp && t.alTol != null) {
    const sp = valueOf(t.alSp)
    if (sp != null && sp > 0) return Math.abs(v - sp) > +t.alTol * (1 - db) ? 2 : 0
  }
  if ((hi != null && v >= hi) || (lo != null && v <= lo)) return 2
  return 0
}

/* ------------------------------------------------------------------ zones */

/** Which process area (area box) each piece of equipment is in — saved by the studio, else from positions. */
function zoneIndex(DOC) {
  const zones = (DOC.blocks || []).filter(b => b.type === 'areaBox')
  const name = z => String(z?.props?.text || z?.name || 'Area').trim()
  const saved = DOC.zoneMap && typeof DOC.zoneMap === 'object' ? DOC.zoneMap : null
  const of = new Map()
  for (const b of DOC.blocks || []) {
    if (b.type === 'areaBox') continue
    let z = saved && saved[b.id] ? zones.find(x => x.id === saved[b.id]) : null
    if (!z && !saved) {
      const cx = b.x + (b.w || 60) / 2, cy = b.y + (b.h || 60) / 2
      z = zones.find(a => cx >= a.x && cx <= a.x + (a.w || 0) && cy >= a.y && cy <= a.y + (a.h || 0)) || null
    }
    if (z) of.set(b.id, { id: z.id, name: name(z) })
  }
  return of
}

/* ------------------------------------------------------------------ check */

async function checkLoop(loop) {
  let L = LOOPS.get(loop.id)
  if (!L || L.versionId !== loop.published_version_id) {
    const row = await db.prepare('SELECT layout FROM design_version WHERE id = ?').get(loop.published_version_id)
    if (!row) return
    const layout = JSON.parse(row.layout)
    const engine = new LoopEngine(layout)
    // A new published version carries on with the alerts already on; after a restart they come from alert_state.
    const state = L ? L.state : await loadState(loop.id, engine)
    L = { versionId: loop.published_version_id, layout, engine, state, days: L ? L.days : new Map() }
    L.zones = zoneIndex(L.engine.DOC)
    LOOPS.set(loop.id, L)
  }
  const { values, any } = await readingsOf(loop, L.layout)
  if (!any) return
  const at = Date.now()
  const E = L.engine
  E.update(values, at)
  E.calcs(at)
  const DOC = E.DOC, REG = E.REG
  await storeReadings(loop.id, values, E)
  const st = key => L.state.get(key) || (L.state.set(key, { on: false }), L.state.get(key))
  /* A plant reading is current while it keeps coming back in the replies. ƒx fields are worked out, always current. */
  const fresh = id => {
    if (REG[id] && REG[id].calc) return true
    const V = E.VAL[id]
    return !!V && at - (+V.ts || 0) <= STALE_MS
  }
  const hold = new Set() // alerts with no data this time: neither start, clear nor count

  /* what is active now */
  const found = new Map()
  const owner = new Map()
  for (const b of DOC.blocks) for (const bt of b.tags) if (!owner.has(bt.id)) owner.set(bt.id, b)
  /*
   * Component-wise alerts: while a grouped component runs on a machine, its
   * readings are judged against the group's Min and Max instead of their own
   * limits — the same rule the screen applies (component-limits.js). Without
   * Component spec limits on the loop this is empty and nothing changes.
   */
  let CL = new Map()
  try {
    CL = await componentLimits(loop, DOC, REG, id => E.value(id), at)
  } catch (error) {
    console.error(`   !  component limits for ${loop.id}: ${error.message}`)
  }
  for (const [id, t] of Object.entries(REG)) {
    const G = CL.get(id)
    if (!t || (!G && t.ll == null && t.hh == null && t.lo == null && t.hi == null && !t.alSp)) continue
    const v = E.value(id)
    if (v == null) continue
    const b = owner.get(id) || (t.calc && t.host ? E.sandbox.B(t.host) : null)
    if (!b && !t.calc) continue
    if (b && b.props.oos) continue
    if (!fresh(id)) {
      hold.add('lim:' + id)
      continue
    }
    if (G) {
      // the group's limits replace the reading's own while the component runs, judged as on screen:
      // past Low-Low / High-High Critical (emailed and ticketed), past Min / Max Warning
      const sev = componentSev(G, v)
      if (sev >= 2) {
        found.set('lim:' + id, { kind: 'limit', sev, name: t.short || t.desc || id, equip: b ? b.id : null, tagId: id, v, t, comp: G,
          msg: groupMessage(t, G, v, sev), vals: { [t.short || t.desc || id]: v } })
      }
      continue
    }
    // Warning (past Low / High) and Critical (past Low-Low / High-High), as the studio; an active alarm only
    // eases off once the value is back inside by the deadband (no flapping on the limit).
    const S0 = L.state.get('lim:' + id)
    const cur = S0 && S0.on ? +S0.cur || +S0.sev || 0 : 0
    const valueOf = x => E.value(x)
    let sev = tagSev(t, v, 0, valueOf)
    if (cur > sev) sev = Math.max(sev, Math.min(cur, tagSev(t, v, DEADBAND, valueOf)))
    if (sev >= 2) found.set('lim:' + id, { kind: t.calc ? 'calc' : 'limit', sev, name: t.short || t.desc || id, equip: b ? b.id : null, tagId: id, v, t, vals: { [t.short || t.desc || id]: v } })
  }
  for (const r of DOC.eng.rules) {
    if (!r || !r.on || !r.id) continue
    const key = 'eng:' + r.id, S = st(key)
    // a plant reading it uses has stopped arriving: judge nothing on a frozen value
    if (['A', 'B', 'C', 'D'].some(k => r.vars && r.vars[k] && REG[r.vars[k]] && E.value(r.vars[k]) != null && !fresh(r.vars[k]))) {
      hold.add(key)
      continue
    }
    const ev = E.engineered(r)
    if (ev.ok) {
      if (S.okSince == null) S.okSince = at
      if (at - S.okSince >= (+r.dur || 0) * 1000) {
        const vals = {}
        for (const k of ['A', 'B', 'C', 'D']) if (r.vars && r.vars[k] && REG[r.vars[k]]) vals[REG[r.vars[k]].short || REG[r.vars[k]].desc || k] = ev.V[k]
        found.set(key, { kind: 'eng', sev: ev.sev, name: r.name || 'Engineered alert', equip: r.equip, rule: r, vals, V: ev.V })
      }
    } else S.okSince = null
  }

  /* starts, escalations, clears */
  for (const [key, a] of found) {
    const S = st(key)
    if (!S.on) {
      Object.assign(S, { on: true, since: at, sev: a.sev, a })
      await started(loop, L, key, a, at, 'start')
      await saveState(loop.id, key, S)
    } else if (a.sev > S.sev) {
      S.sev = a.sev
      await started(loop, L, key, a, at, 'worse')
      await saveState(loop.id, key, S)
    }
    S.a = a
    S.cur = a.sev
    S.seen = at
    await countDay(loop, L, key, a, at)
  }
  for (const [key, S] of L.state) {
    if (!S.on || found.has(key)) continue
    if (hold.has(key)) {
      // no data: keep it on, unless the data has been gone so long that it is closed quietly
      if (at - (+S.seen || at) < NO_DATA_CLEAR_MS) continue
      S.on = false
      await cleared(loop, L, key, S, at, true)
      continue
    }
    S.on = false
    await cleared(loop, L, key, S, at)
  }
  await ticketTimers(loop, L, at)
}

/* ------------------------------------------------------------ saved state */

/** What of an alert's state is kept: plain data only (its rule and reading are looked up again when loaded). */
function stateDoc(S) {
  const a = S.a || {}
  return {
    on: !!S.on, since: S.since, sev: S.sev, cur: S.cur, seen: S.seen, eventId: S.eventId || null, eventStart: S.eventStart || null,
    a: { kind: a.kind, sev: a.sev, name: a.name, equip: a.equip ?? null, tagId: a.tagId ?? null, v: a.v ?? null, msg: a.msg ?? null,
      vals: a.vals || {}, V: a.V || null, comp: a.comp || null, ruleId: a.rule ? a.rule.id : null },
  }
}

async function saveState(loopId, key, S) {
  try {
    await db.prepare(
      `INSERT INTO alert_state (design_id, alert_key, doc, updated_at) VALUES (?,?,?,?)
       ON DUPLICATE KEY UPDATE doc = VALUES(doc), updated_at = VALUES(updated_at)`
    ).run(loopId, key.slice(0, 200), JSON.stringify(stateDoc(S)), new Date().toISOString())
  } catch (error) {
    console.error(`   !  alert state of ${loopId} ${key}: ${error.message}`)
  }
}

async function dropState(loopId, key) {
  try {
    await db.prepare('DELETE FROM alert_state WHERE design_id = ? AND alert_key = ?').run(loopId, key.slice(0, 200))
  } catch (error) {
    console.error(`   !  alert state of ${loopId} ${key}: ${error.message}`)
  }
}

/** The alerts that were on when the server stopped, ready to carry on. */
async function loadState(loopId, engine) {
  const state = new Map()
  const rows = await db.prepare('SELECT alert_key, doc FROM alert_state WHERE design_id = ?').all(loopId)
  const now = Date.now()
  for (const row of rows) {
    let S
    try {
      S = JSON.parse(row.doc)
    } catch {
      continue
    }
    if (!S || !S.on || !S.a) continue
    const a = S.a
    if (a.kind === 'eng') a.rule = engine.DOC.eng.rules.find(r => r && r.id === a.ruleId) || { id: a.ruleId, teams: [] }
    if (a.tagId) a.t = engine.REG[a.tagId]
    delete a.ruleId
    S.seen = now // the readings get a fresh chance after the restart
    state.set(row.alert_key, S)
  }
  return state
}

/* ----------------------------------------------------------------- events */

async function store(loopId, body) {
  return transaction(tx => writeAlertRecords(tx, loopId, body))
}

async function started(loop, L, key, a, at, what) {
  const S = L.state.get(key)
  if (a.kind === 'eng' && what === 'start') {
    const id = 'ea' + at.toString(36) + a.rule.id
    const reply = await store(loop.id, {
      events: [{ id, rule: a.rule.id, name: a.name, equip: a.equip, sev: a.sev, start: at, vals: a.V, teams: {}, hits: 1, by: 'server' }],
    })
    S.eventId = (reply.mergedEvents && reply.mergedEvents[id]) || id
    S.eventStart = at
  }
  // tags and ƒx email only when Critical (outside LL / HH); an engineered alert whenever it fires
  if (a.kind !== 'eng' && a.sev < 3) return
  await email(loop, L, key, a, at, what)
}

async function cleared(loop, L, key, S, at, quiet = false) {
  await dropState(loop.id, key)
  if (S.eventId) {
    await store(loop.id, { events: [{ id: S.eventId, rule: key.slice(4), start: S.eventStart, cleared: at }] })
    S.eventId = null
  }
  // a ticket closed while this alert was still on may reopen once it has come back
  const rows = await db.prepare(
    `SELECT * FROM alert_ticket WHERE design_id = ? AND alert_key = ? AND status IN (${CLOSED.map(() => '?').join(',')})`
  ).all(loop.id, key, ...CLOSED)
  const fix = rows.map(r => ({ ...JSON.parse(r.doc), id: r.id, status: r.status })).filter(t => t.closedActive)
  if (fix.length) await store(loop.id, { tickets: fix.map(t => ({ ...t, closedActive: null })) })
  const R = L.engine.DOC.route || {}
  // "Back to normal" only for what was emailed when it started (engineered, or Critical), and only when seen to come back
  if (!quiet && R.set && R.set.cleared && S.a && (S.a.kind === 'eng' || +S.sev >= 3)) await email(loop, L, key, S.a, at, 'clear')
}

/* ------------------------------------------------------------------ email */

function teamsOf(DOC) {
  return (DOC.eng && Array.isArray(DOC.eng.teams) ? DOC.eng.teams : []).map(t => ({
    ...t,
    recips: Array.isArray(t.recips) ? t.recips : t.email ? String(t.email).split(/[,;\s]+/).filter(Boolean).map(e => ({ email: e, on: true })) : [],
  }))
}
const emailsOf = t => (t && t.on !== false ? t.recips.filter(r => r.on !== false && EMAIL.test(String(r.email || '').trim())).map(r => r.email.trim().toLowerCase()) : [])

function catOf(t) {
  if (!t) return 'process'
  const s = `${t.id} ${t.desc || ''} ${t.short || ''} ${t.unit || ''}`.toLowerCase()
  if (t.lab || /moist|compact|gcs|green comp|perm|active clay|\bac\b|loi|vcm|bentonite|strength|afs|spall|inoculant|chemistry|carbon|silicon/.test(s)) return 'quality'
  if (/current|\bamps?\b|power|\bkw\b|motor|fault|trip|vibr|bearing|overload|inverter|lube|oil|hydraul|running|stopped|lamp|door/.test(s)) return 'equipment'
  return 'process'
}

/** Who is told: zone routing (Who gets emails), plus an engineered alert's own email teams. */
function recipients(L, key, a, sev) {
  const DOC = L.engine.DOC
  const R = DOC.route || {}
  if (R.mute && R.mute[key]) return { to: [], teams: [] }
  const zone = a.equip ? L.zones.get(a.equip) : null
  const kind = a.kind === 'eng' ? 'eng' : 'limit'
  const cat = R.cat && a.tagId && R.cat[a.tagId] ? R.cat[a.tagId] : a.kind === 'eng' && !a.tagId ? 'process' : catOf(L.engine.REG[a.tagId])
  const rules = Array.isArray(R.rules) ? R.rules : []
  const specific = rules.filter(r => r.alert && r.alert === key && r.on !== false && (+r.sev || 1) <= sev)
  const list = specific.length ? specific : rules.filter(r => !r.alert && r.on !== false && (!r.zone || r.zone === (zone && zone.id)) &&
    (!r.kind || r.kind === kind) && (+r.sev || 1) <= sev && (!r.cat || r.cat === cat))
  const names = new Set(list.flatMap(r => r.teams || []))
  if (zone && R.zoneOff && R.zoneOff[zone.id]) names.clear()
  if (a.kind === 'eng') for (const tm of a.rule.teams || []) if ((tm.ch || []).includes('email')) names.add(tm.team)
  const T = teamsOf(DOC)
  const teams = [...names].map(n => T.find(t => t.name === n || t.id === n)).filter(Boolean)
  return { to: [...new Set(teams.flatMap(emailsOf))], teams: teams.map(t => t.name), zone }
}

/** Was this alert emailed (by the server or a screen) within its repeat minutes? */
async function emailedRecently(loop, L, key, at) {
  const R = L.engine.DOC.route || {}
  const own = R.repeat && +R.repeat[key]
  const mins = own > 0 ? own : +(R.set && R.set.repeatMin) || 30
  const since = new Date(at - mins * 60000).toISOString()
  const rule = key.startsWith('eng:') ? key.slice(4) : null
  const row = await db.prepare(
    `SELECT id FROM alert_mail WHERE design_id = ? AND queued_at >= ?
       AND (alert_key = ? OR (? IS NOT NULL AND alert_key LIKE 'ea%' AND alert_key LIKE ?))
       AND subject NOT LIKE '[Back to normal]%' LIMIT 1`
  ).get(loop.id, since, key, rule, rule ? '%' + rule : '')
  return !!row
}

async function email(loop, L, key, a, at, what) {
  const sev = what === 'clear' ? Math.max(a.sev, 1) : a.sev
  const { to, teams, zone } = recipients(L, key, a, sev)
  if (!to.length) return
  if (what === 'start' && (await emailedRecently(loop, L, key, at))) return
  const DOC = L.engine.DOC, REG = L.engine.REG
  const b = a.equip ? L.engine.sandbox.B(a.equip) : null
  const where = [zone && zone.name, b && b.name].filter(Boolean).join(' · ')
  const subject = what === 'clear'
    ? `[Back to normal] ${a.name} — ${(zone && zone.name) || where}`
    : `[${SEVN[sev] || 'Alert'}] ${a.name} — ${(zone && zone.name) || where}`
  const lines = [subject, '', `Alert     : ${a.name}`, `Where     : ${where || '—'}`,
    `Type      : ${a.kind === 'eng' ? 'Engineered alert' : a.kind === 'calc' ? 'ƒx calculated field' : 'Limit alarm'}`, `Severity  : ${SEVN[sev] || ''}`]
  if (a.kind === 'eng') {
    lines.push(`Values    : ${Object.entries(a.vals).map(([k, v]) => `${k} ${v == null ? '—' : +(+v).toFixed(3)}`).join(' · ') || '—'}`)
    if (a.rule.cause) lines.push(`Cause     : ${a.rule.cause}`)
    if (a.rule.action) lines.push(`Action    : ${a.rule.action}`)
  } else {
    const t = REG[a.tagId] || {}
    if (a.comp) {
      // a component-wise alert: the group's limit, the component and its group
      lines.push(`Value     : ${+(+a.v).toFixed(t.d != null ? t.d : 2)}${t.unit ? ' ' + t.unit : ''}${what === 'clear' ? '' : ' — ' + a.msg}`)
      lines.push(`Component : ${a.comp.cid}${a.comp.cn ? ' · ' + a.comp.cn : ''}`)
      lines.push(`Group     : ${a.comp.g}`)
    } else {
      const side = a.v > +t.hh ? `above the limit (${t.hh}${t.unit ? ' ' + t.unit : ''})` : `below the limit (${t.ll}${t.unit ? ' ' + t.unit : ''})`
      lines.push(`Value     : ${+(+a.v).toFixed(t.d != null ? t.d : 2)}${t.unit ? ' ' + t.unit : ''}${what === 'clear' ? '' : ' — ' + side}`)
    }
  }
  lines.push(`Time      : ${new Date(at).toLocaleString('en-GB')}`, `Sent to   : ${teams.join(', ')}`, '', 'Checked by the Digital Loop server.')
  const text = lines.join('\n')
  let status, sent = [], refused = {}
  try {
    const reply = await sendMail({ foundry: String(loop.foundry_id), line: String(loop.line_id), to, subject, text })
    sent = reply.sent || []
    refused = reply.refused || {}
    const n = Object.keys(refused).length
    status = sent.length ? `sent by ${reply.via || 'SandMan'} to ${sent.length}${n ? ` · not to ${n}` : ''}` : 'not sent'
  } catch (error) {
    status = `not sent: ${error.message}`
  }
  await store(loop.id, {
    mails: [{ id: 'ms' + at.toString(36) + Math.random().toString(36).slice(2, 6), t: at, ch: 'email', inst: key, rule: a.rule ? a.rule.id : undefined,
      team: teams.join(', '), to, subject, text, status, sent, refused, by: 'server' }],
  })
}

/* ---------------------------------------------------------------- tickets */

const ymd = t => {
  const d = new Date(t)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
function runOf(days, at, win) {
  const set = new Set(days)
  if (win > 0) {
    const from = ymd(at - (win - 1) * 86400000)
    return [...set].filter(d => d >= from).length
  }
  let n = 0
  const d = new Date(at)
  while (set.has(ymd(d))) {
    n++
    d.setDate(d.getDate() - 1)
  }
  return n
}
const hm = t => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
function dayLine(rec, d) {
  const x = rec.dlog && rec.dlog[d]
  const day = new Date(d + 'T00:00').toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short' })
  if (!x) return `${day}: active (details not recorded)`
  return `${day}: first at ${hm(x.first)}, last at ${hm(x.last)}, active ${x.mins || 1} min in ${x.n || 1} episode${(x.n || 1) > 1 ? 's' : ''}`
}

/** While an alert is active: count the day, and add to / reopen / open its ticket (the studio's tkHit). */
async function countDay(loop, L, key, a, at) {
  if (a.kind !== 'eng' && a.sev < 2) return // Warning or worse counts ticket days, as the studio (emails stay Critical only)
  const DOC = L.engine.DOC
  const T = DOC.tk || {}
  const set = { days: 3, owner: 'Maintenance', ...(T.set || {}) }
  const rule = (T.rules || {})[key] || {}
  if (rule.on === false) return // tickets switched off for this alert
  const minMin = +rule.minMin > 0 ? +rule.minMin : +set.minMin > 0 ? +set.minMin : 1

  let rec = L.days.get(key)
  if (!rec) {
    const row = await db.prepare('SELECT doc FROM alert_day WHERE design_id = ? AND alert_key = ?').get(loop.id, key)
    rec = row ? JSON.parse(row.doc) : {}
    rec.days = rec.days || []
    rec.mins = rec.mins || {}
    rec.dlog = rec.dlog || {}
    L.days.set(key, rec)
  }
  const today = ymd(at), minute = Math.floor(at / 60000)
  if (rec.mins._m === minute) return // counted this minute already
  rec.mins._m = minute
  rec.mins[today] = (+rec.mins[today] || 0) + 1
  const dd = (rec.dlog[today] = rec.dlog[today] || { first: at, firstVals: a.vals, mins: 0, n: 0, worst: {} })
  if (!dd._on || at - dd.last > 120000) dd.n++
  Object.assign(dd, { _on: 1, last: at, lastVals: a.vals, mins: rec.mins[today] })
  if (!rec.days.includes(today) && rec.mins[today] >= minMin) rec.days.push(today)
  await store(loop.id, { days: { [key]: { days: rec.days, mins: rec.mins, dlog: rec.dlog } } })
  if (!rec.days.includes(today)) return

  const rows = await db.prepare('SELECT * FROM alert_ticket WHERE design_id = ? AND alert_key = ? ORDER BY created_at DESC').all(loop.id, key)
  const tickets = rows.map(r => ({ ...JSON.parse(r.doc), id: r.id, no: r.ticket_no, status: r.status }))
  const open = tickets.find(t => !CLOSED.includes(t.status))
  if (open) {
    if (open.dayNoted === today) return
    open.dayNoted = today
    open.last = at
    open.count = (+open.count || 0) + 1
    open.days = runOf(rec.days, at, +rule.win || +set.win || 0)
    open.hist = [...(open.hist || []), { t: at, by: 'System', text: 'Alert again today — ' + dayLine(rec, today), k: 'trig' }]
    await store(loop.id, { tickets: [open] })
    return
  }
  const watchDays = 3
  const back = tickets.find(t => CLOSED.includes(t.status) && !t.closedActive && at - (+t.closedAt || 0) < watchDays * 86400000)
  if (back) {
    back.status = 'progress'
    back.reopened = (+back.reopened || 0) + 1
    back.verifyUntil = null
    back.last = at
    back.hist = [...(back.hist || []), { t: at, by: 'System', text: 'Reopened — the alert fired again after closing', k: 'reopen' }]
    await store(loop.id, { tickets: [back] })
    await ticketMail(loop, L, back, `Ticket ${back.no} reopened — ${back.name}`, at)
    return
  }
  const r = a.rule
  const need = +rule.days > 0 ? +rule.days : r && +r.tkDays > 0 ? +r.tkDays : a.equip && T.eqDays && +T.eqDays[a.equip] > 0 ? +T.eqDays[a.equip] : +set.days || 3
  const win = +rule.win || +set.win || 0
  const run = runOf(rec.days, at, win)
  if (run < need) return
  const zone = a.equip ? L.zones.get(a.equip) : null
  const prio = a.sev >= 3 ? 'High' : a.sev === 2 ? 'Medium' : 'Low'
  const fixH = { High: 24, Medium: 72, Low: 168, ...((set.fixH) || {}) }[prio]
  const ackH = { High: 1, Medium: 4, Low: 8, ...((set.ackH) || {}) }[prio]
  const ownerTeam = rule.owner || (r && (r.tkOwner || (r.teams && r.teams[0] && r.teams[0].team))) || set.owner
  const counted = [...new Set(rec.days)].sort().slice(-run)
  const tk = {
    id: 'tk' + at.toString(36) + Math.random().toString(36).slice(2, 6),
    key, name: `${a.name} — recurring`, equip: a.equip, process: zone ? zone.name : '', source: 'alert', v2: 1,
    first: new Date(counted[0] + 'T00:00').getTime(), last: at, days: run, count: 1, trig: [{ t: at, vals: a.vals }],
    owner: ownerTeam, person: rule.person || (r && r.tkPerson) || '', cc: [], prio, status: 'new', created: at, paused: 0, esc: 0,
    ackDue: at + ackH * 3600000, fixDue: at + fixH * 3600000, due: at + fixH * 3600000, dayNoted: today, by: 'server',
    hist: [
      { t: at, by: 'System', text: `Created — the alert was active on ${win ? `${run} of the last ${win} days` : `${run} days in a row`} (rule: ${need} days${win ? ` within ${win}` : ' in a row'}, a day counts after ${minMin} min active)`, k: 'sys' },
      ...counted.map((d, i) => ({ t: at, by: 'System', text: `Day ${i + 1} of ${run} — ${dayLine(rec, d)}`, k: 'trig' })),
    ],
  }
  const reply = await store(loop.id, { tickets: [tk] })
  if (reply.mergedTickets && reply.mergedTickets[tk.id]) return // a screen opened it a moment ago
  tk.no = (reply.renumbered && reply.renumbered[tk.id]) || tk.no
  await ticketMail(loop, L, tk, `[${prio}] Ticket ${tk.no} — ${tk.name}`, at)
}

/**
 * Ticket deadlines with no screen needed (the studio's tkTimers, 27p-ticket-workflow.js): response time missed →
 * escalated to the first team; fix time missed → to the second; a fixed ticket with no repeat in its verify days →
 * closed. Screens leave these emails to the server, so the server sends them; `mailedEsc` records which went out.
 */
async function ticketTimers(loop, L, at) {
  const rows = await db.prepare(
    `SELECT * FROM alert_ticket WHERE design_id = ? AND status IN (${[...ACTIVE_TICKET, 'resolved'].map(() => '?').join(',')})`
  ).all(loop.id, ...ACTIVE_TICKET, 'resolved')
  if (!rows.length) return
  const set = { esc1: 'Shift in-charge', esc2: 'Production head', verifyDays: 3, ...((L.engine.DOC.tk || {}).set || {}) }
  const when = t => new Date(t).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false })
  for (const row of rows) {
    let t
    try {
      t = { ...JSON.parse(row.doc), id: row.id, no: row.ticket_no, status: row.status }
    } catch {
      continue
    }
    let changed = false
    if (t.status === 'resolved') {
      if (t.verifyUntil && at > +t.verifyUntil) {
        Object.assign(t, { status: 'closed', closedAt: at, closedBy: 'System', closeNote: `Verified — no repeat for ${set.verifyDays} days after the fix` })
        t.hist = [...(t.hist || []), { t: at, by: 'System', text: `Closed — verified: the alert did not fire for ${set.verifyDays} days after the fix`, k: 'sys' }]
        await store(loop.id, { tickets: [t] })
      }
      continue
    }
    const who = `${t.owner || '—'}${t.person ? ', ' + t.person : ''}`
    const steps = [
      { level: 1, due: +t.ackDue, applies: t.status === 'new', team: set.esc1,
        hist: `Response time missed — escalated to ${set.esc1}`,
        subject: `Escalated — ticket ${t.no} not acknowledged in time`,
        lines: [`${t.name} (owner ${who}) was not acknowledged by ${when(+t.ackDue)}.`] },
      { level: 2, due: +t.fixDue, applies: t.status !== 'waiting', team: set.esc2,
        hist: `Fix time missed — escalated to ${set.esc2}`,
        subject: `Overdue ticket ${t.no}: ${t.name}`,
        lines: [`${t.name} (owner ${who}) was not fixed by ${when(+t.fixDue)}.`] },
    ]
    for (const x of steps) {
      if (!x.applies || !(x.due > 0) || at <= x.due || (+t.mailedEsc || 0) >= x.level) continue
      if ((+t.esc || 0) < x.level) {
        t.esc = x.level
        t.hist = [...(t.hist || []), { t: at, by: 'System', text: x.hist, k: 'esc' }]
      }
      t.mailedEsc = x.level
      changed = true
      // a deadline that passed long ago (the server was off) is marked, not emailed days late
      if (at - x.due <= LATE_ESCALATION_MS) await ticketMail(loop, L, t, x.subject, at, { team: x.team, lines: x.lines })
    }
    if (changed) await store(loop.id, { tickets: [t] })
  }
}

/** A ticket opened / reopened / escalated: its owner team (or the escalation team) is told, as the studio's ticket emails. */
async function ticketMail(loop, L, tk, subject, at, { team: teamName = tk.owner, lines: extra = null } = {}) {
  const T = teamsOf(L.engine.DOC)
  const team = T.find(t => t.name === teamName || t.id === teamName)
  const to = emailsOf(team)
  if (!to.length) return
  const b = tk.equip ? L.engine.sandbox.B(tk.equip) : null
  const text = [subject, '', ...(extra ? [...extra, ''] : []), `Ticket    : ${tk.no} · ${tk.name}`, `Equipment : ${b ? b.name : '—'}${tk.process ? ' · ' + tk.process : ''}`,
    `Owner     : ${tk.owner}`, `Priority  : ${tk.prio}`, '', 'When it fired:',
    ...(tk.hist || []).filter(h => h.k === 'trig').slice(-10).map(h => '  ' + h.text), '',
    'Open the Tickets page in Digital Loop to work on it and close it.'].join('\n')
  let status
  try {
    const reply = await sendMail({ foundry: String(loop.foundry_id), line: String(loop.line_id), to, subject, text })
    status = (reply.sent || []).length ? `sent by ${reply.via || 'SandMan'} to ${reply.sent.length}` : 'not sent'
  } catch (error) {
    status = `not sent: ${error.message}`
  }
  await store(loop.id, {
    mails: [{ id: 'mt' + at.toString(36) + Math.random().toString(36).slice(2, 6), t: at, ch: 'email', inst: tk.no, team: teamName, to, subject, text, status, by: 'server' }],
  })
}

/** For tests: forget every loop's state. */
export const resetAlertChecker = () => LOOPS.clear()
