import { createRouter } from '../utils/router.js'
import { loopToView } from '../utils/loop-access.js'
import { canAdminCard } from '../middleware/auth.js'
import { visibleLayout } from '../services/live-tags.js'
import { audit, db } from '../config/db.js'
import { badRequest, forbidden } from '../utils/errors.js'
import {
  validZone, learnZone,
  engine as T, configOf, saveConfig, connectionOf, bookingOf, settingsOf, readBooking,
  buildStatement, defaultSettings, validSettings, loopEquipment, catalogOf, DEFAULT_COLUMNS, forget,
} from '../services/trace-booking.js'
import {
  CONSUMPTION_COLUMNS, consumptionFrom, buildConsumptionStatement, readConsumption, consumptionOf, forgetConsumption,
} from '../services/trace-consumption.js'

/**
 * COMPONENT TRACEABILITY — the API ORBIX's trace.html and orbix-trace.js talk to.
 *
 * The same paths and answers as ORBIX's server/trace-api.js, so its pages run
 * unchanged — but per loop (`/api/v1/trace/<loopId>/…`), behind the session,
 * and on Digital Loop's database instead of a JSON file beside a separate
 * server on port 8788:
 *
 *   GET  …/health          last read, rows, last error
 *   GET  …/booking         booking runs for the browser (it draws the markers from them)
 *   GET  …/state           the answer now: moulding / pouring per line, the mixer mix
 *   GET  …/next            coming component changes at the mixer
 *   GET  …/settings        the loop: lines, cycle, pouring gaps          PUT: Administration
 *   GET  …/source          where the booking is read, without secrets   PUT: Administration
 *   POST …/source/test     try a source without saving it                Administration
 *   POST …/source/catalog  databases, tables, columns of a source        Administration
 *   GET  …/look            where the markers sit, how they look          PUT: Administration
 *
 * Reading follows the loop to view it (operators see the markers). Changing
 * needs the "Component traceability" card in SandMan user access. A source is always
 * a database registered in Data sources — the page names it, the server looks
 * it up; a host, user or password sent by the page is ignored.
 */
export const trace = createRouter()

async function scope(user, loopId) {
  const loop = await loopToView(user, loopId)
  const layout = await visibleLayout(user, loop)
  return { loop, DOC: layout?.DOC || { blocks: [] } }
}

function mayChange(user) {
  if (!canAdminCard(user, 'component_trace')) throw forbidden('Changing component traceability needs "Component traceability" in your SandMan user access.')
}

/** What the page sends for a source, cut down to what is kept. Host, user and password are not. */
function sourceFrom(body) {
  const columns = {}
  for (const k of Object.keys(DEFAULT_COLUMNS)) columns[k] = String(body?.columns?.[k] ?? '').trim().slice(0, 64)
  const lineNames = {}
  for (const [k, v] of Object.entries(body?.lineNames || {}).slice(0, 50)) lineNames[String(k).slice(0, 20)] = String(v).slice(0, 40)
  return {
    sourceId: String(body?.sourceId || '').slice(0, 80),
    sourceName: String(body?.sourceName || '').slice(0, 120),
    database: String(body?.database || '').slice(0, 128),
    table: String(body?.table || '').slice(0, 200),
    columns,
    foundryLineValue: String(body?.foundryLineValue ?? '').trim().slice(0, 40),
    dayStart: /^\d{1,2}:\d{2}$/.test(String(body?.dayStart || '')) ? String(body.dayStart) : '',
    // The plant's timezone, from the browser of whoever saves it: booking times are its wall clock
    tz: validZone(body?.tz) ? String(body.tz) : '',
    lineNames,
  }
}

async function registered(user, source) {
  if (!source.sourceId || source.sourceId === 'customer') {
    throw badRequest('invalid_source', 'Pick a database registered in Data › Data sources. The foundry database SandMan sends with the launch cannot be read for the booking.')
  }
  const row = await connectionOf(user.foundry.id, source.sourceId)
  if (!row) throw badRequest('invalid_source', 'That database is not registered in Data sources for this foundry.')
  return row
}

trace.get('/:loopId/health', async ({ user, params }) => {
  const { loop, DOC } = await scope(user, params.loopId)
  const b = await bookingOf(loop, user.foundry.id, DOC)
  return { readAt: b.readAt, rows: b.runs.length, error: b.error }
})

trace.get('/:loopId/booking', async ({ user, params, query }) => {
  const { loop, DOC } = await scope(user, params.loopId)
  // the screen's own timezone: kept with the loop the first time, when none is saved yet
  if (query.tz && await learnZone(loop.id, String(query.tz))) await audit(user.id, 'trace.source.tz', 'design', loop.id, { tz: String(query.tz) })
  const b = await bookingOf(loop, user.foundry.id, DOC)
  // Everything read (DL_TRACE_DAYS back): the muller's answer needs a whole cycle of moulds behind it.
  if (!query.hours) return { readAt: b.readAt, error: b.error, rows: b.runs }
  const from = Date.now() - Math.max(1, Number(query.hours) || 1) * 3600e3
  return { readAt: b.readAt, error: b.error, rows: b.runs.filter(r => r.end >= from) }
})

trace.get('/:loopId/state', async ({ user, params }) => {
  const { loop, DOC } = await scope(user, params.loopId)
  const b = await bookingOf(loop, user.foundry.id, DOC)
  const settings = await settingsOf(loop.id, DOC)
  const at = Date.now()
  return { readAt: b.readAt, error: b.error, loops: settings.loops.map(l => T.loopState(b.prepared, l, at)) }
})

trace.get('/:loopId/next', async ({ user, params }) => {
  const { loop, DOC } = await scope(user, params.loopId)
  const b = await bookingOf(loop, user.foundry.id, DOC)
  const settings = await settingsOf(loop.id, DOC)
  const at = Date.now()
  return { loops: settings.loops.map(l => ({ loop: l.id, next: T.nextAtMixer(b.prepared, l, at, 0).slice(0, 20) })) }
})

/**
 * Sand per mould from the Component Master (its "Sand weight (kg)" column, kept per foundry in
 * kpi_doc settings/components): { componentId: kg }. Traceability uses it when "Sand per mould" is
 * "From the Component Master"; a component without one falls back to the loop's fixed value.
 */
async function sandOf(foundryId) {
  const row = await db.prepare("SELECT doc FROM kpi_doc WHERE scope = ? AND path = 'settings/components'").get(`foundry:${foundryId}`)
  let items = []
  try { items = JSON.parse(row?.doc || '{}')?.items || [] } catch { items = [] }
  const sand = {}
  for (const c of Array.isArray(items) ? items : []) {
    const kg = Number(c?.sand)
    if (c && c.id != null && kg > 0 && kg < 1e5) sand[String(c.id)] = kg
  }
  return sand
}

trace.get('/:loopId/settings', async ({ user, params }) => {
  const { loop, DOC } = await scope(user, params.loopId)
  const [settings, sand] = await Promise.all([settingsOf(loop.id, DOC), sandOf(loop.foundry_id)])
  return { ...settings, sand }
})

const unitOf = u => (u === 'min' || u === 'moulds' ? u : 't')
const gapOf = g => ({ value: Math.max(0, +g?.value || 0), unit: g?.unit === 'min' || g?.unit === 't' ? g.unit : 'moulds' })
const num = (v, fallback) => (+v >= 0 ? +v : fallback)

trace.put('/:loopId/settings', async ({ user, params, body }) => {
  mayChange(user)
  const { loop } = await scope(user, params.loopId)
  const bad = validSettings(body)
  if (bad) throw badRequest('invalid_settings', bad)
  const settings = {
    loops: body.loops.map(l => ({
      id: String(l.id || 'L1').slice(0, 40), name: String(l.name || '').slice(0, 80), mixer: String(l.mixer || '').slice(0, 40),
      lines: l.lines.map(String), cycle: +l.cycle,
      pourGap: Object.fromEntries(Object.entries(l.pourGap || {}).slice(0, 50).map(([k, v]) => [String(k).slice(0, 40), +v])),
      travel: l.travel && typeof l.travel === 'object' ? JSON.parse(JSON.stringify(l.travel)) : {},
      // pouring → shakeout per line, and the FIFO cooler drum / return sand gaps: moulds or minutes
      shakeGap: Object.fromEntries(Object.entries(l.shakeGap && typeof l.shakeGap === 'object' ? l.shakeGap : {}).slice(0, 50).map(([k, g]) => [String(k).slice(0, 40), gapOf(g)])),
      fifo: !!l.fifo, coolGap: gapOf(l.coolGap), retGap: gapOf(l.retGap),
      // 10 Dec: what the cooler drum and return sand silos hold, and the sand in one mould
      coolCap: num(l.coolCap, 10), coolCapU: unitOf(l.coolCapU), retCap: num(l.retCap, 30), retCapU: unitOf(l.retCapU),
      retCaps: Object.fromEntries(Object.entries(l.retCaps && typeof l.retCaps === 'object' ? l.retCaps : {}).slice(0, 20).map(([k, v]) => [String(k).slice(0, 40), +v || 0])),
      retMode: l.retMode === 'alt' ? 'alt' : 'pool', sandSrc: l.sandSrc === 'fixed' ? 'fixed' : 'master', sandKg: num(l.sandKg, 1100),
    })),
  }
  await saveConfig(loop.id, 'settings', settings, user.id)
  forget(loop.id)
  await audit(user.id, 'trace.settings', 'design', loop.id, { cycle: settings.loops[0].cycle, lines: settings.loops[0].lines })
  return { ok: true }
})

trace.get('/:loopId/source', async ({ user, params }) => {
  const { loop } = await scope(user, params.loopId)
  const { source } = await configOf(loop.id)
  const x = source || {}
  const row = x.sourceId ? await connectionOf(user.foundry.id, x.sourceId) : null
  return {
    sourceId: x.sourceId || '', sourceName: x.sourceName || row?.label || '',
    host: row?.host || '', database: x.database || row?.database_name || '', user: row?.username || '',
    table: x.table || '', columns: { ...DEFAULT_COLUMNS, ...(x.columns || {}) },
    foundryLineValue: x.foundryLineValue ?? '', lineNames: x.lineNames || {}, dayStart: x.dayStart || '',
    hasCredential: !!row, fromEnv: false,
    // read now: saved and not disconnected
    connected: !!(x.sourceId && x.table && !x.off),
  }
})

trace.put('/:loopId/source', async ({ user, params, body }) => {
  mayChange(user)
  const { loop } = await scope(user, params.loopId)
  const source = sourceFrom(body)
  const row = await registered(user, source)
  const built = buildStatement(row, source, { since: { day: '2000-01-01', stamp: '2000-01-01 00:00:00' } })
  if (built.error) throw badRequest('invalid_source', built.error)
  await saveConfig(loop.id, 'source', source, user.id)
  forget(loop.id)
  await audit(user.id, 'trace.source', 'design', loop.id, { connection: row.id, table: source.table })
  return { ok: true }
})

/**
 * POST …/source/disconnect — ORBIX's Disconnect (10 Dec): stop reading Production
 * Booking for this loop but keep the saved source, columns and line mapping, so
 * Save and connect brings it back. With no booking there are no markers, and
 * component limits fall back to the hand or tag choice.
 */
trace.post('/:loopId/source/disconnect', async ({ user, params }) => {
  mayChange(user)
  const { loop } = await scope(user, params.loopId)
  const { source } = await configOf(loop.id)
  if (source && !source.off) await saveConfig(loop.id, 'source', { ...source, off: true }, user.id)
  forget(loop.id)
  await audit(user.id, 'trace.source.disconnect', 'design', loop.id, {})
  return { ok: true }
})

trace.post('/:loopId/source/test', async ({ user, params, body }) => {
  mayChange(user)
  const { DOC } = await scope(user, params.loopId)
  const source = sourceFrom(body)
  try {
    const row = await registered(user, source)
    const lines = loopEquipment(DOC).mould.map(b => b.name).filter(Boolean)
    // The last 48 h, at most 200 rows and unsorted: enough to prove the columns and see the line values, quickly.
    const { raw, runs } = await readBooking(row, source, lines, { days: 2, top: 200, order: false })
    return {
      rows: runs.length,
      more: raw.length >= 200,
      lines: [...new Set(runs.map(r => r.line))],
      rawLines: [...new Set(raw.map(r => (r.line == null ? '' : String(r.line).trim())))].slice(0, 50),
    }
  } catch (error) {
    // The page shows this as "Not working: …" — a refused source is an answer, not a server error.
    return { error: String(error?.message || error).slice(0, 300) }
  }
})

trace.post('/:loopId/source/catalog', async ({ user, params, body }) => {
  mayChange(user)
  await scope(user, params.loopId)
  const row = await connectionOf(user.foundry.id, body?.sourceId)
  if (!row) return { dbs: [] }
  try {
    return { dbs: await catalogOf(row) }
  } catch (error) {
    return { dbs: [], error: String(error?.message || error).slice(0, 300) }
  }
})

/* ------------------------------------------------ the consumption table ---
 * A second table beside Production Booking, connected the same way. Each of
 * its rows gets the time its component ran, from the booking (see
 * services/trace-consumption.js).
 */
trace.get('/:loopId/consumption/source', async ({ user, params }) => {
  const { loop } = await scope(user, params.loopId)
  const { consumption } = await configOf(loop.id)
  const x = consumption || {}
  const row = x.sourceId ? await connectionOf(user.foundry.id, x.sourceId) : null
  return {
    sourceId: x.sourceId || '', sourceName: x.sourceName || row?.label || '',
    database: x.database || row?.database_name || '', table: x.table || '',
    columns: { ...CONSUMPTION_COLUMNS, ...(x.columns || {}) }, values: x.values || [],
    connected: !!(x.sourceId && x.table && !x.off),
  }
})

trace.put('/:loopId/consumption/source', async ({ user, params, body }) => {
  mayChange(user)
  const { loop } = await scope(user, params.loopId)
  const source = consumptionFrom(body)
  const row = await registered(user, source)
  const built = buildConsumptionStatement(row, source, { since: { day: '2000-01-01' } })
  if (built.error) throw badRequest('invalid_source', built.error)
  await saveConfig(loop.id, 'consumption', source, user.id)
  forgetConsumption(loop.id)
  await audit(user.id, 'trace.consumption', 'design', loop.id, { connection: row.id, table: source.table })
  return { ok: true }
})

trace.post('/:loopId/consumption/source/disconnect', async ({ user, params }) => {
  mayChange(user)
  const { loop } = await scope(user, params.loopId)
  const { consumption } = await configOf(loop.id)
  if (consumption && !consumption.off) await saveConfig(loop.id, 'consumption', { ...consumption, off: true }, user.id)
  forgetConsumption(loop.id)
  await audit(user.id, 'trace.consumption.disconnect', 'design', loop.id, {})
  return { ok: true }
})

trace.post('/:loopId/consumption/source/test', async ({ user, params, body }) => {
  mayChange(user)
  await scope(user, params.loopId)
  const source = consumptionFrom(body)
  try {
    const row = await registered(user, source)
    const { rows } = await readConsumption(row, source, { days: 2, top: 200, order: false })
    return { rows: rows.length, more: rows.length >= 200, components: new Set(rows.map(r => r.componentId)).size }
  } catch (error) {
    return { error: String(error?.message || error).slice(0, 300) }
  }
})

/** GET …/consumption — the consumption rows with the booking start and end of each. */
trace.get('/:loopId/consumption', async ({ user, params }) => {
  const { loop, DOC } = await scope(user, params.loopId)
  const c = await consumptionOf(loop, user.foundry.id, DOC)
  return { readAt: c.readAt, error: c.error, bookingError: c.bookingError || null, shifts: !!c.shifts, rows: c.rows }
})

trace.get('/:loopId/look', async ({ user, params }) => {
  const { loop } = await scope(user, params.loopId)
  const { look } = await configOf(loop.id)
  return { pos: {}, dots: null, hidden: false, ...(look || {}), canChange: canAdminCard(user, 'component_trace') }
})

trace.put('/:loopId/look', async ({ user, params, body }) => {
  mayChange(user)
  const { loop } = await scope(user, params.loopId)
  const text = JSON.stringify(body || {})
  if (text.length > 64e3) throw badRequest('invalid_field', 'Too much marker data.')
  // The cockpit sends positions and styles only: "hidden" stays as it was unless it is sent.
  const { look: was } = await configOf(loop.id)
  const look = { pos: body?.pos && typeof body.pos === 'object' ? body.pos : {}, dots: body?.dots && typeof body.dots === 'object' ? body.dots : null,
    layers: body?.layers && typeof body.layers === 'object' && !Array.isArray(body.layers) ? body.layers : {},
    hidden: typeof body?.hidden === 'boolean' ? body.hidden : !!was?.hidden }
  await saveConfig(loop.id, 'look', look, user.id)
  return { ok: true }
})

/**
 * PUT …/hidden { hidden } — hide or show the markers on the Digital Twin. Only the
 * markers: the booking is still read, and component limits still follow it.
 */
trace.put('/:loopId/hidden', async ({ user, params, body }) => {
  mayChange(user)
  const { loop } = await scope(user, params.loopId)
  const { look } = await configOf(loop.id)
  const hidden = !!body?.hidden
  await saveConfig(loop.id, 'look', { pos: {}, dots: null, layers: {}, ...(look || {}), hidden }, user.id)
  await audit(user.id, hidden ? 'trace.markers.hide' : 'trace.markers.show', 'design', loop.id, {})
  return { ok: true, hidden }
})

/** Re-read a loop's booking now (after a source changes). */
trace.post('/:loopId/refresh', async ({ user, params }) => {
  mayChange(user)
  const { loop } = await scope(user, params.loopId)
  forget(loop.id)
  return { ok: true }
})

export { defaultSettings }
