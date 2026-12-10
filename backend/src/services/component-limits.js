import { db } from '../config/db.js'
import { componentsNow, bookingOf } from './trace-booking.js'

/**
 * COMPONENT-WISE ALERTS on the server — the same rule the screen applies.
 *
 * While a component from a group is running on a machine, that machine's
 * readings are judged against the group's Min and Max instead of their own
 * limits (ORBIX kpi.js: csLimFor / csCheck, and its studioPatch of tagSev and
 * raise). The server's alert checker has to reach the same answer, or it would
 * email a Critical on a reading's normal limits while the screen shows that
 * reading inside its component's limits. This is that rule, written once more
 * for the server, reading the same data the screen reads:
 *
 *   the Component Master   kpi_doc foundry:<id>  settings/components
 *   groups and limits      kpi_doc loop:<id>     cspec/p_<area> (a process)
 *                                                cspec/e_<block> (one machine)
 *   the running component  component traceability (trace-booking.js); where a
 *                          machine is not traced, the one chosen by hand or by
 *                          a reading on the spec-limits page, else the one its
 *                          process follows (cfrom: the muller by default for a
 *                          process with no traced machine, e.g. Sand preparation)
 *   shared groups          a process may use another's groups (share: p_<area>);
 *                          its limits stay its own, keyed by those groups' ids
 *
 * A reading falls back to its normal limits unless a grouped component with a
 * Min or Max for that reading is running on its machine.
 */

/** Drawing items that are not equipment (kpi.js NOTEQ). */
const NOTEQ = { label: 1, areaBox: 1, junction: 1, statusLamp: 1, kpiTile: 1, belt: 1 }

const ok = x => !!x && ['ll', 'lo', 'hi', 'hh'].some(k => x[k] !== '' && x[k] != null)
const parse = text => { try { return JSON.parse(text) } catch { return null } }

/** A machine component traceability follows: moulding line, pouring line, muller / mixer. */
const TRACED = b => /moulding_line|pouring|muller_pan|sand_muller|intensive_mixer|mixer/i.test(b.type || '') && !/motor|drive/i.test(b.type || '')
const MIXER = /muller_pan|sand_muller|intensive_mixer|mixer/i

/** Process areas and the machines inside each (kpi.js csProcs): every area that holds equipment. */
function processes(DOC) {
  const B = DOC.blocks || []
  return B.filter(b => b.type === 'areaBox').map(a => ({
    id: a.id,
    mem: B.filter(b => !NOTEQ[b.type] && b.name && !/^dl_belt|^dlx_belt/.test(b.type) &&
      b.x >= a.x && b.x <= a.x + (a.w || 0) && b.y >= a.y && b.y <= a.y + (a.h || 0)),
  })).filter(p => p.mem.length)
}

const numberOf = n => { const m = /(d+)s*$/.exec(String(n || '')); return m ? +m[1] : null }

/**
 * tagId → { ll, lo, hi, hh, cid, cn, g } for every reading whose machine is running a
 * grouped component with a limit for it right now. Empty when the loop has no
 * component spec limits.
 */
export async function componentLimits(loop, DOC, REG, valueOf, at = Date.now()) {
  const docs = await db.prepare("SELECT path, doc FROM kpi_doc WHERE scope = ? AND path LIKE 'cspec/%'").all(`loop:${loop.id}`)
  const out = new Map()
  if (!docs.length) return out
  const cspec = {}
  for (const row of docs) { const d = parse(row.doc); if (d) cspec[row.path.slice(6)] = d }

  const master = await db.prepare("SELECT doc FROM kpi_doc WHERE scope = ? AND path = 'settings/components'").get(`foundry:${loop.foundry_id}`)
  const comps = (parse(master?.doc)?.items || []).filter(c => c && c.id != null)
  const compId = raw => {
    const c = String(raw ?? '').trim()
    if (!c) return ''
    const m = comps.find(x => String(x.id) === c || String(x.name || '').toLowerCase() === c.toLowerCase())
    return m ? String(m.id) : c
  }

  const traced = await componentsNow(loop, loop.foundry_id, DOC, at).catch(() => new Map())
  // The name: the Component Master's, else the one Production Booking gives (its optional name column).
  const booked = new Map()
  for (const r of (await bookingOf(loop, loop.foundry_id, DOC).catch(() => null))?.runs || []) if (r.componentName) booked.set(String(r.componentId), r.componentName)
  const compName = id => comps.find(x => String(x.id) === id)?.name || booked.get(id) || ''
  const procs = processes(DOC)
  const procOf = id => procs.find(p => p.mem.some(b => b.id === id)) || null

  // the component on one machine: traceability first; a hand or tag choice only where it is not traced (csCompAt)
  const handChoice = d => {
    if (!d || !d.run) return ''
    if (d.run.by === 'tag' && d.run.tag) {
      const v = valueOf(d.run.tag)
      if (v == null || v === '') return ''
      const sv = String(typeof v === 'number' ? Math.round(v * 1000) / 1000 : v).trim()
      const m = comps.find(x => String(x.id) === sv || String(x.name || '').toLowerCase() === sv.toLowerCase())
      return m ? String(m.id) : ''
    }
    return d.run.comp || ''
  }
  // a machine not traced itself (tester, sensor) takes the traced machine beside it: same number, else the only one (kpi.js csNear)
  const near = id => {
    const p = procOf(id)
    if (!p) return ''
    const tr = p.mem.filter(b => traced.get(b.id))
    if (!tr.length) return ''
    const n = numberOf(p.mem.find(b => b.id === id)?.name)
    const same = n == null ? [] : tr.filter(b => numberOf(b.name) === n)
    return same.length ? traced.get(same[0].id) : tr.length === 1 ? traced.get(tr[0].id) : ''
  }
  // a process with no traced machine follows another: the muller by default, or the process chosen (kpi.js csFollow)
  const blocks0 = DOC.blocks || []
  const follow = pk => {
    const p = procs.find(x => `p_${x.id}` === pk)
    if (!p) return ''
    const f = cspec[pk]?.cfrom || (p.mem.some(TRACED) ? 'none' : 'mix')
    if (f === 'none' || f === pk) return ''
    let src
    if (f === 'mix') src = blocks0.filter(b => TRACED(b) && MIXER.test(b.type || ''))
    else {
      const q = procs.find(x => `p_${x.id}` === f)
      if (!q) return ''
      src = [...q.mem].sort((a, b) => (MIXER.test(b.type || '') ? 1 : 0) - (MIXER.test(a.type || '') ? 1 : 0))
    }
    for (const b of src) { const c = traced.get(b.id); if (c) return compId(c) }
    return ''
  }
  const running = (ek, pk) => {
    const t = traced.get(ek.slice(2)) || near(ek.slice(2))
    if (t) return compId(t)
    return handChoice(cspec[ek]) || handChoice(cspec[pk]) || follow(pk)
  }
  // the groups a process uses: its own, or another process's (one step, never a chain — kpi.js csGSrc)
  const groupsAt = pk => {
    const s = cspec[pk]?.share
    const src = s && s !== pk && procs.some(x => `p_${x.id}` === s) && !cspec[s]?.share ? s : pk
    return (cspec[src] && cspec[src].groups) || []
  }
  const groupOf = (pk, cid) => groupsAt(pk).find(g => (g.comps || []).includes(cid)) || null
  const limIn = (d, gid, tag) => {
    const x = d && d.lim && d.lim[gid] && !Array.isArray(d.lim[gid]) && d.lim[gid][tag]
    return ok(x) ? x : null
  }

  // every reading that has a group limit somewhere
  const tags = new Set()
  for (const d of Object.values(cspec)) {
    for (const l of Object.values(d.lim || {})) {
      if (l && !Array.isArray(l)) for (const [t, x] of Object.entries(l)) if (ok(x) && REG[t]) tags.add(t)
    }
  }
  const blocks = DOC.blocks || []
  for (const tag of tags) {
    const b = blocks.find(x => x.name && tag.indexOf(`${x.name}.`) === 0)
    if (!b) continue
    const ek = `e_${b.id}`
    const p = procOf(b.id)
    if (!p) continue
    const pk = `p_${p.id}`
    const cid = running(ek, pk)
    if (!cid) continue
    const g = groupOf(pk, cid)
    if (!g) continue
    const x = limIn(cspec[ek], g.id, tag) || limIn(cspec[pk], g.id, tag)
    if (!x) continue
    out.set(tag, { ll: x.ll, lo: x.lo, hi: x.hi, hh: x.hh, cid, cn: compName(cid), g: g.name || '' })
  }
  return out
}

const num = (L, k) => (L && L[k] !== '' && L[k] != null && isFinite(+L[k]) ? +L[k] : null)

/**
 * The severity of a reading against its component group's limits — kpi.js csSevOf, the screen's rule:
 * at or past Low-Low / High-High 3 (Critical), past Min / Max 2 (Warning), in the outer quarter
 * of Min–Max 1 (Cautionary), else 0.
 */
export function componentSev(L, v) {
  if (!L || v == null || !isFinite(v)) return 0
  v = +v
  const ll = num(L, 'll'), lo = num(L, 'lo'), hi = num(L, 'hi'), hh = num(L, 'hh')
  if ((hh != null && v >= hh) || (ll != null && v <= ll)) return 3
  if ((hi != null && v > hi) || (lo != null && v < lo)) return 2
  if (lo != null && hi != null && hi > lo) {
    const m = (lo + hi) / 2
    if (v >= m + (hi - m) * 0.75 || v <= m - (m - lo) * 0.75) return 1
  }
  return 0
}

/** Which side the value is on: above the middle of the band (kpi.js csHighSide). */
function highSide(L, v) {
  const lo = num(L, 'lo') ?? num(L, 'll'), hi = num(L, 'hi') ?? num(L, 'hh')
  if (lo != null && hi != null) return +v > (lo + hi) / 2
  return hi != null
}

/** "Moisture high-high — limit 3.8 % for component 142764-A · HYDRANT SEAT (Heavy blocks)" — the screen's wording. */
export function groupMessage(t, L, v, sev = componentSev(L, v)) {
  const high = highSide(L, v)
  const limit = num(L, sev >= 3 ? (high ? 'hh' : 'll') : (high ? 'hi' : 'lo'))
  const name = t.desc || t.short || 'Reading'
  const unit = t.unit ? ' ' + t.unit : ''
  const what = sev === 1
    ? `approaching ${high ? 'high' : 'low'} limit${limit == null ? '' : ' ' + limit + unit}`
    : `${sev >= 3 ? (high ? 'high-high' : 'low-low') : (high ? 'high' : 'low')}${limit == null ? '' : ' — limit ' + limit + unit}`
  return `${name} ${what} for component ${L.cid}${L.cn ? ' · ' + L.cn : ''} (${L.g})`
}
