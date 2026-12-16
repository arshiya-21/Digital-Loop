import { createRequire } from 'node:module'
import { db, now } from '../config/db.js'
import { readRows, introspect } from './db-connect.js'

/**
 * COMPONENT TRACEABILITY — Production Booking and the loop's answer.
 *
 * ORBIX's "ORBIX Engine › Component traceability": which component is on each
 * moulding line, pouring line and mixer right now, worked out by counting
 * moulds from the plant's Production Booking. The calculation is ORBIX's own
 * (`trace-engine.cjs`, copied unchanged from ORBIX server/trace-engine.js);
 * this file is what ORBIX's server/trace-api.js did, inside Digital Loop:
 *
 *   - the booking is read through a database registered in Data sources
 *     (db_connection) — never a host, user or password typed on the page;
 *   - MySQL / MariaDB, SQL Server / Azure SQL and PostgreSQL, each with its
 *     own fixed SELECT built here from names that are checked first;
 *   - the settings live in `trace_config` (one row per loop), not in a
 *     browser or a JSON file beside a separate server.
 *
 * Only four columns are needed: component number, start, end and Total Mould
 * Made. With a date column, start and end are times of day joined to it; the
 * production day starts at the first shift, so a time before that start (the
 * night shift after midnight) belongs to the next calendar morning, and an end
 * earlier than its start ends the next day.
 */

const T = createRequire(import.meta.url)('./trace-engine.cjs')
export const engine = T

/** How far back the booking is read: one cycle has to fit in it. ORBIX reads 7 days. */
const DAYS = Math.max(2, Number(process.env.DL_TRACE_DAYS) || 7)
/** At most this many booking rows per read. Seven days of three lines is a few hundred. */
const MAX_ROWS = 50000
/** A loop's booking is read at most this often, whoever asks. */
const FRESH_MS = 60_000

/** Table and column names go into the statement, so only plain names pass (as ORBIX: letters, digits, _, space). */
export const NAME = /^[A-Za-z_][A-Za-z0-9_ ]{0,63}$/
const COLS = ['line', 'componentId', 'componentName', 'date', 'startTime', 'endTime', 'totalMouldMade', 'foundryLine', 'deleted', 'shift']
const NEED = ['componentId', 'startTime', 'endTime', 'totalMouldMade']
/** SandMan's production booking table, as ORBIX fills it in. */
export const DEFAULT_COLUMNS = {
  line: 'temp_line', componentId: 'component_id', componentName: '', date: 'date', startTime: 'start_time',
  endTime: 'end_time', totalMouldMade: 'total_mould', foundryLine: 'foundry_line_id', deleted: 'deleted',
  shift: '', // optional: chosen on the page when the table has one
}

const DIALECTS = {
  mysql: {
    q: n => `\`${n}\``,
    p: () => '?',
    day: c => `DATE_FORMAT(${c}, '%Y-%m-%d')`,
    time: c => `TIME_FORMAT(${c}, '%H:%i:%s')`,
    stamp: c => `DATE_FORMAT(${c}, '%Y-%m-%d %H:%i:%s')`,
    notDeleted: c => `COALESCE(${c}, 0) = 0`,
    limit: (sql, n) => `${sql} LIMIT ${n}`,
  },
  sqlserver: {
    q: n => `[${n}]`,
    p: i => `@p${i}`,
    day: c => `CONVERT(varchar(10), CAST(${c} AS date), 23)`,
    time: c => `CONVERT(varchar(8), CAST(${c} AS time), 108)`,
    stamp: c => `CONVERT(varchar(19), CAST(${c} AS datetime2), 120)`,
    notDeleted: c => `ISNULL(${c}, 0) = 0`,
    limit: (sql, n) => sql.replace(/^SELECT /, `SELECT TOP ${n} `),
  },
  postgres: {
    q: n => `"${n}"`,
    p: i => `$${i}`,
    day: c => `to_char(${c}::date, 'YYYY-MM-DD')`,
    time: c => `to_char(${c}::time, 'HH24:MI:SS')`,
    stamp: c => `to_char(${c}::timestamp, 'YYYY-MM-DD HH24:MI:SS')`,
    notDeleted: c => `(${c} IS NULL OR ${c}::text IN ('0', 'f', 'false'))`,
    limit: (sql, n) => `${sql} LIMIT ${n}`,
  },
}
DIALECTS.mariadb = DIALECTS.mysql
DIALECTS.azuresql = DIALECTS.sqlserver

export const dialectOf = row => DIALECTS[row?.engine] || null

/** `schema.table` or `db.schema.table`, every part a plain name. */
export function tableRef(D, table, database) {
  const parts = String(table || '').split('.').map(x => x.trim()).filter(Boolean)
  if (!parts.length || parts.length > 3 || !parts.every(x => NAME.test(x))) return null
  if (database && parts.length === 1 && NAME.test(database)) parts.unshift(database)
  return parts.map(D.q).join('.')
}

/** The column names, checked. `{ error }` when one is not usable. */
function columnsOf(source) {
  const c = { ...DEFAULT_COLUMNS, ...(source?.columns || {}) }
  for (const k of COLS) {
    c[k] = String(c[k] ?? '').trim()
    if (c[k] && !NAME.test(c[k])) return { error: `The column for ${k} can be letters, digits and _ only.` }
  }
  for (const k of NEED) if (!c[k]) return { error: `Choose the column for ${k}.` }
  return { columns: c }
}

/** A foundry-line filter value goes into a parameter, but is still kept to a plain value. */
const plainValue = v => /^[A-Za-z0-9 _.:-]{1,40}$/.test(String(v))

/**
 * The one SELECT for a booking table. Returns text, never a driver's date
 * object: the plant's wall clock, joined here the same way on every engine.
 */
export function buildStatement(row, source, { since, top, order = true } = {}) {
  const D = dialectOf(row)
  if (!D) return { error: 'Production Booking can be read from MySQL, MariaDB, SQL Server, Azure SQL or PostgreSQL.' }
  const t = tableRef(D, source?.table, source?.database && source.database !== row.database_name ? source.database : '')
  if (!t) return { error: 'The table or view name can be letters, digits and _ only, like production_booking or dbo.production_booking.' }
  const cc = columnsOf(source)
  if (cc.error) return cc
  const c = cc.columns
  const col = name => `b.${D.q(name)}`
  const params = []
  const param = value => { params.push(value); return D.p(params.length) }

  const where = [c.date ? `${col(c.date)} >= ${param(since.day)}` : `${col(c.startTime)} >= ${param(since.stamp)}`,
    `${col(c.totalMouldMade)} > 0`]
  if (c.deleted) where.push(D.notDeleted(col(c.deleted)))
  const fl = String(source?.foundryLineValue ?? '').trim()
  if (c.foundryLine && fl) {
    if (!plainValue(fl)) return { error: 'The foundry line value can be letters, digits, _ . : - only.' }
    where.push(`${col(c.foundryLine)} = ${param(fl)}`)
  }
  const sql = `SELECT ${c.line ? col(c.line) : 'NULL'} AS line, ${col(c.componentId)} AS componentId, ` +
    `${c.componentName ? col(c.componentName) : 'NULL'} AS componentName, ` +
    `${c.date ? D.day(col(c.date)) : 'NULL'} AS d, ` +
    `${c.date ? D.time(col(c.startTime)) : D.stamp(col(c.startTime))} AS s, ` +
    `${c.date ? D.time(col(c.endTime)) : D.stamp(col(c.endTime))} AS e, ` +
    `${col(c.totalMouldMade)} AS moulds, ${c.shift ? col(c.shift) : 'NULL'} AS sh ` +
    `FROM ${t} b WHERE ${where.join(' AND ')}` +
    // Test connection reads a few rows unsorted, so the database can stop at the first ones it finds
    (order ? ` ORDER BY ${c.date ? `${col(c.date)}, ${col(c.startTime)}` : col(c.startTime)}` : '')
  return { sql: D.limit(sql, top || MAX_ROWS + 1), params }
}

/* ------------------------------------------------------- the wall clock ---*/

const hm = v => { const m = /^(\d{1,2}):(\d{2})/.exec(String(v || '')); return m ? +m[1] * 60 + +m[2] : null }
const pad = n => String(n).padStart(2, '0')

/** An IANA zone this server knows, like Asia/Kolkata. */
export function validZone(tz) {
  if (!tz || typeof tz !== 'string' || tz.length > 64) return false
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true } catch { return false }
}

/*
 * Booking times are the plant's wall clock with no zone on them. They used to be
 * read on this server's clock, and a server on UTC put every run 5½ hours late
 * for an IST plant: at 14:23 the canvas showed the run booked 08:19–09:09.
 * The zone is the plant's: saved with the source from the browser that saved it,
 * else DL_PLANT_TZ, else this server's own.
 */
const zoneOf = source => (validZone(source?.tz) && source.tz) || (validZone(process.env.DL_PLANT_TZ) && process.env.DL_PLANT_TZ) || ''
const FMT = new Map()
function offsetIn(tz, ms) {
  if (!FMT.has(tz)) {
    FMT.set(tz, new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
    }))
  }
  const p = Object.fromEntries(FMT.get(tz).formatToParts(ms).map(x => [x.type, x.value]))
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(ms / 1000) * 1000
}

/** "2026-11-10" and "04:18:37" (or a whole "2026-11-10 04:18:37") → ms, on the plant's clock. */
function wall(day, time, tz = '') {
  const text = day ? `${day} ${time}` : String(time || '')
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/.exec(text)
  if (!m) return NaN
  if (!tz) return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)).getTime()
  const naive = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0))
  const first = naive - offsetIn(tz, naive)
  return naive - offsetIn(tz, first) // a second pass settles a wall time next to a DST change
}

/** The first day the read covers, in the form the statement compares with. */
export function sinceOf(days, at = Date.now()) {
  const d = new Date(at - days * 864e5)
  const day = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
  return { day, stamp: `${day} 00:00:00` }
}

const norm = s => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '')
const trailing = s => { const m = /(\d+)\s*$/.exec(String(s ?? '')); return m ? +m[1] : null }

/**
 * Which moulding line of the drawing a booking line value is.
 * The page's "Which line is which" first; then a line whose name matches
 * ("Disa1" is "DISA-1"); then a bare number is that numbered line.
 */
function lineOf(raw, map, lines) {
  const v = raw == null ? '' : String(raw).trim()
  if (map['*']) return map['*']
  if ((v === '' || /^null$/i.test(v))) return map[''] || (lines.length === 1 ? lines[0] : '')
  if (map[v]) return map[v]
  const same = lines.find(l => norm(l) === norm(v))
  if (same) return same
  if (/^\d+$/.test(v)) return lines.find(l => trailing(l) === +v) || lines[+v - 1] || v
  return lines.length === 1 ? lines[0] : v
}

/** Booking rows → the engine's runs `{ line, componentId, componentName, start, end, moulds }`. */
export function toRuns(rows, source, lines, at = Date.now()) {
  const map = source?.lineNames && typeof source.lineNames === 'object' ? source.lineNames : {}
  const dayStart = hm(source?.dayStart)
  const tz = zoneOf(source)
  const out = []
  for (const r of rows) {
    let a, b
    if (r.d) {
      const sa = hm(r.s), sb = hm(r.e)
      a = wall(r.d, r.s, tz)
      b = r.e ? wall(r.d, r.e, tz) : at
      // the production day starts at the first shift: earlier clock times are the next morning
      if (dayStart != null && sa != null && sa < dayStart) a += 864e5
      if (r.e && dayStart != null && sb != null && sb < dayStart) b += 864e5
    } else {
      a = wall('', r.s, tz)
      b = r.e ? wall('', r.e, tz) : at
    }
    if (r.e && b < a) b += 864e5 // a run that crosses midnight
    const moulds = Number(r.moulds)
    const run = {
      line: lineOf(r.line, map, lines), componentId: String(r.componentId ?? '').trim(),
      componentName: String(r.componentName ?? '').trim(), start: a, end: b, moulds,
      // what continuous rows must share to be joined (as consumptionTimestamp.py: Date + Shift)
      day: r.d ? String(r.d) : '', shift: r.sh == null ? '' : String(r.sh).trim().toUpperCase(),
    }
    if (run.line && run.componentId && Number.isFinite(a) && Number.isFinite(b) && b > a && moulds > 0) out.push(run)
  }
  return joinContinuous(out)
}

/*
 * Continuous booking rows are one run, as the plant's consumption matching does
 * (consumptionTimestamp.py): on the same line, the same component booked again
 * from the very minute its previous row ended is the same run carrying on, so
 * it becomes one window, first start to last end, its moulds added together.
 * Only rows of the same booking date and shift are joined (the shift when the
 * table has a Shift column chosen). A gap, or another component in between,
 * starts a new run. The moulds are then
 * spread over the whole window rather than row by row.
 */
export function joinContinuous(runs) {
  const sorted = runs.slice().sort((x, y) => (x.line < y.line ? -1 : x.line > y.line ? 1 : x.start - y.start))
  const out = []
  for (const r of sorted) {
    const prev = out[out.length - 1]
    if (prev && prev.line === r.line && prev.componentId === r.componentId && prev.day === r.day && prev.shift === r.shift && prev.end === r.start) {
      prev.end = r.end
      prev.moulds += r.moulds
      if (!prev.componentName) prev.componentName = r.componentName
    } else {
      out.push({ ...r })
    }
  }
  for (const r of out) { delete r.day; delete r.shift }
  return out.sort((x, y) => x.start - y.start)
}

/* --------------------------------------------------------- the drawing ---*/

/** Every moulding line, pouring station and mixer the drawing has, as orbix-trace.js finds them. */
export function loopEquipment(DOC) {
  const num = n => trailing(n) ?? 0
  const B = DOC?.blocks || []
  const by = re => B.filter(b => re.test(b.type || '') && !/motor|drive/i.test(b.type || '')).sort((x, y) => num(x.name) - num(y.name))
  return {
    mould: by(/moulding_line/i),
    pour: by(/pouring/i),
    mix: by(/muller_pan|sand_muller|intensive_mixer|mixer/i),
  }
}

/** The settings a loop starts with: its own moulding lines, a 1,500-mould cycle, 18 moulds to pouring. */
export function defaultSettings(DOC) {
  const E = loopEquipment(DOC)
  const lines = E.mould.map(b => b.name).filter(Boolean)
  return {
    loops: [{
      id: 'L1', name: 'Sand loop', mixer: E.mix[0]?.name || '', lines, cycle: 1500,
      pourGap: Object.fromEntries(lines.map(l => [l, 18])), travel: {},
      shakeGap: Object.fromEntries(lines.map(l => [l, { value: 0, unit: 'moulds' }])), fifo: false,
    }],
  }
}

/** ORBIX's own check (server/trace-api.js validSettings). */
export function validSettings(s) {
  if (!s || !Array.isArray(s.loops) || !s.loops.length || s.loops.length > 20) return 'loops missing'
  for (const l of s.loops) {
    if (!Array.isArray(l.lines) || !l.lines.length || l.lines.some(x => typeof x !== 'string' || x.length > 40)) return 'lines missing'
    if (!(+l.cycle >= 1 && +l.cycle < 1e6)) return 'cycle must be a number of moulds'
    for (const k in l.pourGap || {}) if (!(+l.pourGap[k] >= 0 && +l.pourGap[k] < 1e4)) return 'pouring gap must be a number of moulds'
    // Digital Loop's own addition: the gaps ORBIX added on 9 Dec (moulds, minutes or, since 10 Dec, tonnes)
    const gaps = [...Object.values(l.shakeGap && typeof l.shakeGap === 'object' ? l.shakeGap : {}), l.coolGap, l.retGap].filter(g => g != null)
    if (gaps.some(g => typeof g !== 'object' || !(+(g.value ?? 0) >= 0 && +(g.value ?? 0) < 1e6))) return 'gaps must be a number of moulds, tonnes or minutes'
    // 10 Dec: vessel capacities (t, moulds or min), return sand silos, sand per mould
    for (const k of ['coolCap', 'retCap']) if (l[k] != null && !(+l[k] >= 0 && +l[k] < 1e6)) return 'capacity must be a number'
    if (l.retCaps != null && (typeof l.retCaps !== 'object' || Object.values(l.retCaps).some(v => !(+v >= 0 && +v < 1e6)))) return 'silo capacity must be a number'
    if (l.sandKg != null && !(+l.sandKg > 0 && +l.sandKg < 1e5)) return 'sand per mould must be a number of kg'
  }
  return null
}

/* ----------------------------------------------------- stored settings ---*/

const parse = (text, fallback) => { try { return text ? JSON.parse(text) : fallback } catch { return fallback } }

export async function configOf(loopId) {
  const row = await db.prepare('SELECT * FROM trace_config WHERE design_id = ?').get(loopId)
  return {
    source: parse(row?.source, null),
    settings: parse(row?.settings, null),
    look: parse(row?.look, null),
    consumption: parse(row?.consumption, null),
    updatedAt: row?.updated_at || null,
  }
}

/** Write one part of a loop's configuration (source, settings or look). */
export async function saveConfig(loopId, part, value, actor) {
  if (!['source', 'settings', 'look', 'consumption'].includes(part)) throw new Error('unknown part')
  await db.prepare(
    `INSERT INTO trace_config (design_id, ${part}, updated_by, updated_at) VALUES (?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE ${part} = VALUES(${part}), updated_by = VALUES(updated_by), updated_at = VALUES(updated_at)`
  ).run(loopId, JSON.stringify(value), actor || null, now())
  forget(loopId)
}

/** The registered database a source names: `conn_<id>`, in the caller's foundry (or one shared by all). */
export async function connectionOf(foundryId, sourceId) {
  const id = typeof sourceId === 'string' && sourceId.startsWith('conn_') ? sourceId.slice(5) : String(sourceId || '')
  if (!id) return null
  const row = await db.prepare('SELECT * FROM db_connection WHERE id = ?').get(id)
  if (!row) return null
  if (row.foundry_id && String(row.foundry_id) !== String(foundryId)) return null
  return row
}

/* --------------------------------------------------------- the reading ---*/

/** loopId → { at, readAt, runs, prepared, error, reading } — every screen and the alert checker share it. */
const cache = new Map()
/** Loops whose next read must be a new one: Refresh, or the source or settings just saved. */
const fresh = new Set()
export const forget = loopId => { cache.delete(loopId); fresh.add(loopId); zoned.delete(loopId) }

/*
 * The plant's timezone, learnt from the screens that show the loop.
 *
 * Booking times are plant wall clock with no zone on them, and this server's
 * own clock is not the plant's (UTC on the live server: every run 5½ hours
 * late). The rest of Digital Loop lets the operator's browser read such times
 * as its local time; here the server needs the zone itself (alerts, the
 * mixer's answer), so the live screen sends its zone with each booking request
 * and the first one is kept with the loop's booking source. Only a missing
 * zone is filled in: one saved on the traceability page, or DL_PLANT_TZ,
 * still wins, and nothing else of the source changes.
 */
const zoned = new Set()
export async function learnZone(loopId, tz) {
  if (zoned.has(loopId) || !validZone(tz) || validZone(process.env.DL_PLANT_TZ)) return false
  const { source } = await configOf(loopId)
  if (!source || validZone(source.tz)) { if (source) zoned.add(loopId); return false }
  await saveConfig(loopId, 'source', { ...source, tz: String(tz) }, null)
  zoned.add(loopId)
  return true
}

/*
 * The last good read is also kept in the database (trace_booking_cache), so a
 * restart or a screen opened for the first time shows it at once. A loop's
 * entry that is older than a minute is still answered straight away while the
 * new read runs behind it; only a forgotten loop waits for its read.
 */
async function stored(loopId) {
  try {
    const row = await db.prepare('SELECT runs, read_at FROM trace_booking_cache WHERE design_id = ?').get(loopId)
    const runs = row ? JSON.parse(row.runs) : null
    return Array.isArray(runs) ? { runs, readAt: Number(row.read_at) || null } : null
  } catch { return null }
}
async function store(loopId, runs, readAt) {
  try {
    if (!runs) { await db.prepare('DELETE FROM trace_booking_cache WHERE design_id = ?').run(loopId); return }
    await db.prepare(
      `INSERT INTO trace_booking_cache (design_id, runs, read_at) VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE runs = VALUES(runs), read_at = VALUES(read_at)`
    ).run(loopId, JSON.stringify(runs), readAt)
  } catch (error) {
    console.warn('trace booking cache:', String(error?.message || error).slice(0, 200))
  }
}

/** Read a source's booking now (not cached): for Test connection and for the cache below. */
export async function readBooking(row, source, lines, { days = DAYS, top = 0, order = true } = {}) {
  const built = buildStatement(row, source, { since: sinceOf(days), top, order })
  if (built.error) throw new Error(built.error)
  const raw = await readRows(row, built.sql, built.params)
  return { raw, runs: toRuns(raw, source, lines), truncated: !top && raw.length > MAX_ROWS }
}

/**
 * The loop's booking, read at most once a minute. A failed read keeps serving
 * the last good one and says why (as ORBIX's server does).
 */
export async function bookingOf(loop, foundryId, DOC) {
  const mustRead = fresh.delete(loop.id)
  let entry = cache.get(loop.id)
  if (!entry) {
    entry = { at: 0, readAt: null, runs: [], prepared: {}, error: null, reading: null }
    cache.set(loop.id, entry)
    const kept = mustRead ? null : await stored(loop.id)
    if (kept && cache.get(loop.id) === entry && !entry.runs.length) {
      Object.assign(entry, { runs: kept.runs, prepared: T.prepare(kept.runs), readAt: kept.readAt })
    }
  }
  // Somebody is reading it already: answer with what there is, or wait if there is nothing yet.
  if (entry.reading) {
    if (!entry.runs.length || mustRead) await entry.reading
    return entry
  }
  if (Date.now() - entry.at < FRESH_MS) return entry
  const work = (async () => {
    const { source } = await configOf(loop.id)
    if (!source || !source.sourceId || !source.table) {
      Object.assign(entry, { at: Date.now(), error: 'Production Booking is not connected yet.', runs: [], prepared: {} })
      await store(loop.id, null)
      return
    }
    // Disconnected (ORBIX 10 Dec): the source is kept for Save and connect, but nothing is read.
    if (source.off) {
      Object.assign(entry, { at: Date.now(), readAt: null, error: 'Production Booking is disconnected.', runs: [], prepared: {} })
      await store(loop.id, null)
      return
    }
    try {
      const row = await connectionOf(foundryId, source.sourceId)
      if (!row) throw new Error('That database is no longer registered in Data sources.')
      const lines = loopEquipment(DOC).mould.map(b => b.name).filter(Boolean)
      const { raw, runs } = await readBooking(row, source, lines)
      const readAt = Date.now()
      // raw: the booking rows as read, for matching consumption rows to them (trace-consumption.js)
      Object.assign(entry, { runs, raw, prepared: T.prepare(runs), readAt, error: null })
      await store(loop.id, runs, readAt)
    } catch (error) {
      entry.error = String(error?.message || error).slice(0, 300)
    } finally {
      entry.at = Date.now()
    }
  })()
  entry.reading = work
    .catch(error => { entry.error = String(error?.message || error).slice(0, 300); entry.at = Date.now() })
    .finally(() => { entry.reading = null })
  // Stale but something to show: answer now, the new read lands for the next ask.
  if (entry.runs.length && !mustRead) return entry
  await entry.reading
  return entry
}

/** The settings in force: the stored ones, or the drawing's defaults. */
export async function settingsOf(loopId, DOC) {
  const { settings } = await configOf(loopId)
  return settings && !validSettings(settings) ? settings : defaultSettings(DOC)
}

/**
 * Which component is on each traced machine now, by block id — what
 * `oxTraceComp` answers in the browser: moulding line → the run in progress,
 * pouring → the mould one pouring gap behind on its line, mixer → the
 * biggest share of the sand coming back.
 */
export async function componentsNow(loop, foundryId, DOC, at = Date.now()) {
  const booking = await bookingOf(loop, foundryId, DOC)
  const out = new Map()
  if (!booking.runs.length) return out
  const settings = await settingsOf(loop.id, DOC)
  const S = settings.loops[0]
  const state = T.loopState(booking.prepared, S, at)
  const E = loopEquipment(DOC)
  const num = n => trailing(n)
  E.mould.forEach((b, i) => {
    const line = state.lines[b.name]
    // A stopped line still shows the last component it moulded, as its marker does (orbix-trace.js at()).
    const last = booking.runs.filter(r => r.line === b.name && r.start <= at).sort((x, y) => y.start - x.start)[0]
    const moulding = line?.moulding?.component || last?.componentId
    if (moulding) out.set(b.id, String(moulding))
    const p = E.pour.find(x => num(x.name) != null && num(x.name) === num(b.name)) || E.pour[i]
    if (p && line?.pouring?.component) out.set(p.id, String(line.pouring.component))
  })
  const top = (state.mixer.parts || []).filter(x => x.component).sort((x, y) => y.share - x.share)[0]
  if (top) for (const m of E.mix) out.set(m.id, String(top.component))
  return out
}

/** Databases → tables → columns of a registered connection, in the shape trace.html reads. */
export async function catalogOf(row) {
  const schema = await introspect(row)
  return [{ name: schema.name, tables: schema.tables.map(t => ({ name: t.name, cols: t.columns.map(c => ({ n: c.name, t: c.type })) })) }]
}
