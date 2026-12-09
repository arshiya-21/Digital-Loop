import { createRouter } from '../utils/router.js'
import { loopToView } from '../utils/loop-access.js'
import { canAdminCard } from '../middleware/auth.js'
import { visibleLayout } from '../services/live-tags.js'
import { audit } from '../config/db.js'
import { badRequest, forbidden } from '../utils/errors.js'
import {
  engine as T, configOf, saveConfig, connectionOf, bookingOf, settingsOf, readBooking,
  buildStatement, defaultSettings, validSettings, loopEquipment, catalogOf, DEFAULT_COLUMNS, forget,
} from '../services/trace-booking.js'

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

trace.get('/:loopId/settings', async ({ user, params }) => {
  const { loop, DOC } = await scope(user, params.loopId)
  return settingsOf(loop.id, DOC)
})

const gapOf = g => ({ value: Math.max(0, +g?.value || 0), unit: g?.unit === 'min' ? 'min' : 'moulds' })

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

trace.post('/:loopId/source/test', async ({ user, params, body }) => {
  mayChange(user)
  const { DOC } = await scope(user, params.loopId)
  const source = sourceFrom(body)
  try {
    const row = await registered(user, source)
    const lines = loopEquipment(DOC).mould.map(b => b.name).filter(Boolean)
    const { raw, runs } = await readBooking(row, source, lines, { top: 200 })
    return {
      rows: runs.length,
      lines: [...new Set(runs.map(r => r.line))],
      rawLines: [...new Set(raw.map(r => (r.line == null ? '' : String(r.line).trim())))].slice(0, 50),
      sample: runs.slice(0, 8).map(r => ({ ...r, running: false })),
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

trace.get('/:loopId/look', async ({ user, params }) => {
  const { loop } = await scope(user, params.loopId)
  const { look } = await configOf(loop.id)
  return { pos: {}, dots: null, ...(look || {}), canChange: canAdminCard(user, 'component_trace') }
})

trace.put('/:loopId/look', async ({ user, params, body }) => {
  mayChange(user)
  const { loop } = await scope(user, params.loopId)
  const text = JSON.stringify(body || {})
  if (text.length > 64e3) throw badRequest('invalid_field', 'Too much marker data.')
  const look = { pos: body?.pos && typeof body.pos === 'object' ? body.pos : {}, dots: body?.dots && typeof body.dots === 'object' ? body.dots : null,
    layers: body?.layers && typeof body.layers === 'object' && !Array.isArray(body.layers) ? body.layers : {} }
  await saveConfig(loop.id, 'look', look, user.id)
  return { ok: true }
})

/** Re-read a loop's booking now (after a source changes). */
trace.post('/:loopId/refresh', async ({ user, params }) => {
  mayChange(user)
  const { loop } = await scope(user, params.loopId)
  forget(loop.id)
  return { ok: true }
})

export { defaultSettings }
