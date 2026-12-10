import { db } from '../config/db.js'
import { readRows, indexedTwin, twinRange } from './db-connect.js'
import { badRequest, notFound, unprocessable } from '../utils/errors.js'

/**
 * PRODUCTION RECORDS — what was poured, when, and how it came out.
 *
 * Read straight from the foundry's SandMan database, by time. Nothing here is
 * copied or stored: SandMan keeps the history, and this asks it for a window.
 *
 * The tables are SandMan's own, and their dates are text in three different
 * layouts, so each is parsed in the statement rather than trusted:
 *
 *   pouring_data                  `Date` "11-12-2026" (month-day-year) + `Time`
 *   Additive Consumption Data New  mem_date_time "12.11.2026 11:21:03"
 *
 * Every statement is a fixed SELECT built here and run through `readRows`,
 * which refuses anything else. The window's two instants are rebuilt from
 * numbers here, never copied from the request, and are bound as parameters.
 */

/** The foundry's shift start times, "HH:MM,HH:MM,…" — the first begins the production day. */
const DEFAULT_SHIFTS = ['01:00', '08:00', '16:30']
const parsedShifts = String(process.env.DL_SHIFTS || '')
  .split(',')
  .map(s => s.trim())
  .filter(s => /^\d{1,2}:\d{2}$/.test(s) && +s.split(':')[0] < 24 && +s.split(':')[1] < 60)
/*
 * A DL_SHIFTS with nothing usable in it falls back to the default rather than
 * leaving no shifts at all, which made every window throw.
 */
const SHIFT_STARTS = parsedShifts.length ? parsedShifts : DEFAULT_SHIFTS

/**
 * The shift start times every screen uses — Production and the studio's
 * replay alike. One place, so that when the shifts come from the plant's own
 * query instead of DL_SHIFTS, only this changes.
 */
export function shiftStarts() {
  return [...SHIFT_STARTS]
}

const POUR_NAME = 'pouring_data'
const POUR = `\`${POUR_NAME}\``
const AT = "STR_TO_DATE(CONCAT(`Date`,' ',`Time`),'%m-%d-%Y %H:%i:%s')"
const MIX_NAME = 'Additive Consumption Data New'
const MIX = `\`${MIX_NAME}\``
const MIX_AT = "STR_TO_DATE(mem_date_time,'%d.%m.%Y %H:%i:%s')"

const pad = n => String(n).padStart(2, '0')
const minutesOf = hhmm => {
  const [h, m] = hhmm.split(':').map(Number)
  return h * 60 + m
}
const DAY_START_MIN = minutesOf(SHIFT_STARTS[0] || '00:00')

/** A calendar day, as the numbers it is made of — never the caller's string. */
function parseDay(text) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(text || ''))
  if (!m) throw badRequest('invalid_date', 'The date must look like 2026-11-12.')
  const [y, mo, d] = [+m[1], +m[2], +m[3]]
  const check = new Date(Date.UTC(y, mo - 1, d))
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) {
    throw badRequest('invalid_date', 'That date does not exist.')
  }
  return Date.UTC(y, mo - 1, d)
}

const stamp = ms => {
  const d = new Date(ms)
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ` +
    `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:00`
}

/** The shifts of one production day: from, to (exclusive), label. */
export function shiftsOfDay(day) {
  const base = parseDay(day)
  /*
   * Minutes from the day's midnight. A shift that starts earlier in the clock
   * than the day's first one (06:00 after a 22:00 first shift) is the next
   * morning's — as in the studio's replay.
   */
  const first = minutesOf(SHIFT_STARTS[0])
  const starts = SHIFT_STARTS.map(minutesOf).map(m => (m < first ? m + 1440 : m))
  return starts.map((s, i) => {
    const from = base + s * 60_000
    const to = i + 1 < starts.length ? base + starts[i + 1] * 60_000 : base + 24 * 3_600_000 + starts[0] * 60_000
    return {
      n: i + 1,
      // Lettered as the studio's replay letters them, so both name a shift alike.
      label: `Shift ${String.fromCharCode(65 + i)}`,
      from: stamp(from),
      to: stamp(to),
      range: `${SHIFT_STARTS[i]}–${SHIFT_STARTS[(i + 1) % SHIFT_STARTS.length]}`,
    }
  })
}

/** The window asked for: one shift, or the whole production day. */
export function windowOf(day, shift) {
  const shifts = shiftsOfDay(day)
  if (!shift || shift === 'day') {
    return {
      shift: 'day',
      label: 'Full day',
      from: shifts[0].from,
      to: stamp(parseDay(day) + 24 * 3_600_000 + DAY_START_MIN * 60_000),
      shifts,
    }
  }
  const n = Number(shift)
  const found = shifts.find(s => s.n === n)
  if (!found) throw badRequest('invalid_shift', `Shift must be 1 to ${shifts.length}, or "day".`)
  return { shift: n, label: found.label, from: found.from, to: found.to, shifts }
}

// ---------------------------------------------------------------- the source ---

const sources = new Map()
const SOURCE_TTL_MS = 10 * 60_000
/** A search that found nothing, remembered briefly so every request does not repeat a slow hunt. */
const misses = new Map()
const MISS_TTL_MS = 60_000

/** The database answered (missing table, bad column…), as against could not be reached at all. */
const answered = error => !!(error && (error.sqlState || error.sqlMessage))

/**
 * A plant error for the browser, without the plant's own message: that can name internal hosts, ports,
 * jump boxes or SQL. The full message goes to the server log, where the people who can fix it look.
 */
export function plantError(code, text, error) {
  console.error(`   !  traceability ${code}  ${String(error?.message || error || '').slice(0, 300)}`)
  return unprocessable(code, answered(error) ? text : 'The plant database could not be reached. Try again in a moment.')
}

/**
 * The registered database that holds this foundry's pouring records.
 *
 * Tried in order: the databases the loop's own readings use, then any other
 * the foundry registered. The first that answers for `pouring_data` wins and is
 * remembered for a few minutes, so a window of five queries does not begin with
 * a hunt.
 */
export async function sourceFor(user, preferred = []) {
  const foundry = String(user.foundry?.id ?? '')
  // The same rule as live readings (routes/live.js connectionFor): this foundry's, or one registered
  // before databases belonged to a foundry at all.
  const rows = await db.prepare("SELECT * FROM db_connection WHERE foundry_id = ? OR foundry_id IS NULL OR foundry_id = ''").all(foundry)

  /*
   * Remembered per foundry *and* per the loop's own databases, and only while
   * the remembered connection is still registered and unchanged. Keyed on the
   * foundry alone, a second loop reading another database was handed the
   * first loop's; and a connection edited or removed kept being used, with
   * its old address and password, until the ten minutes ran out.
   */
  const key = `${foundry}\u0000${preferred.join(',')}`
  const hit = sources.get(key)
  const current = hit && rows.find(r => r.id === hit.row.id)
  if (hit && current && String(current.updated_at || '') === String(hit.row.updated_at || '') &&
      Date.now() - hit.at < SOURCE_TTL_MS) return current

  const missed = misses.get(key)
  if (missed && Date.now() - missed.at < MISS_TTL_MS) throw missed.error

  const order = [...preferred, ...rows.map(r => r.id)]
  const tried = new Set()
  let unreachable = 0
  for (const id of order) {
    if (tried.has(id)) continue
    tried.add(id)
    const row = rows.find(r => r.id === id)
    if (!row || !['mysql', 'mariadb'].includes(row.engine)) continue
    try {
      await readRows(row, `SELECT 1 AS ok FROM ${POUR} LIMIT 1`)
      sources.set(key, { at: Date.now(), row })
      return row
    } catch (error) {
      // not this one — but say "could not be reached" rather than "no records" when that is the reason
      if (!answered(error)) unreachable++
    }
  }
  const error = unreachable
    ? unprocessable('source_unreachable', 'The plant database could not be reached. Try again in a moment.')
    : notFound('No registered database holds this foundry\'s pouring records (a table named pouring_data).')
  misses.set(key, { at: Date.now(), error })
  throw error
}

const num = v => (v === null || v === undefined || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null)
const rate = (bad, n) => (n ? Math.round((bad / n) * 1000) / 10 : 0)

/** The days that have pouring records, newest first, counted in production days. */
/*
 * The day list is a scan of the whole table, and every open of the dialog asks
 * for it. A minute is short enough that today's count still moves while
 * somebody watches, and long enough that opening, closing and reopening does
 * not scan the table three times.
 */
const dayLists = new Map()
const DAYS_TTL_MS = 60_000
const daysFlying = new Map()

export async function daysWithData(row, limit = 120) {
  const key = `${row.id}\u0000${row.updated_at || ''}\u0000${limit}`
  const hit = dayLists.get(key)
  if (hit && Date.now() - hit.at < DAYS_TTL_MS) return hit.days
  // two screens asking at once share one scan of the table instead of running two
  const flying = daysFlying.get(key)
  if (flying) return flying
  const p = readDays(row, limit).finally(() => daysFlying.delete(key))
  daysFlying.set(key, p)
  const days = await p
  for (const [k, v] of dayLists) if (Date.now() - v.at >= DAYS_TTL_MS) dayLists.delete(k)
  dayLists.set(key, { at: Date.now(), days })
  return days
}

async function readDays(row, limit) {
  const rows = await readRows(
    row,
    `SELECT DATE_FORMAT(DATE_SUB(${AT}, INTERVAL ${DAY_START_MIN} MINUTE), '%Y-%m-%d') AS d,
            COUNT(*) AS n, SUM(\`Mold Status\` = 'Bad') AS bad
     FROM ${POUR} GROUP BY d ORDER BY d DESC LIMIT ${Math.max(1, Math.min(400, limit | 0))}`
  )
  return rows
    .filter(x => x.d)
    .map(({ d, n, bad }) => ({ date: d, poured: num(n), bad: num(bad), scrapPct: rate(num(bad), num(n)) }))
}

/**
 * A window's condition on one table, with its values bound.
 *
 * The table's own clock is text and no index can answer it, so the indexed
 * twin of that clock (`_watermark_ts` on the plant's tables — see
 * `indexedTwin`) narrows the rows first, and the exact condition decides.
 */
function windowOn(twin, at, window) {
  const params = []
  const p = value => { params.push(value); return '?' }
  const parts = []
  if (twin) parts.push(twinRange(twin, window.from, window.to, p))
  parts.push(`${at} >= ${p(window.from)}`, `${at} < ${p(window.to)}`)
  return { where: parts.join(' AND '), params }
}

/** The most pours of one window worked out here rather than by the database. */
const ROWS_IN_HAND = 20000
const SHOWN = 500

/** MySQL's own reading of text as a number, which is what AVG over a text column does. */
const asMySqlNumber = v => {
  if (v === null || v === undefined) return null
  const n = parseFloat(String(v))
  return Number.isFinite(n) ? n : 0
}
const lower = v => (v === null || v === undefined ? null : String(v).toLowerCase())
const round1 = v => (v === null ? null : Math.round(v * 10) / 10)

/**
 * Everything the production view shows for one window — from one read.
 *
 * The window's pours are fetched once, and the totals, the components, the
 * hours and the castings list are all worked out from those rows here, instead
 * of four statements each scanning the table for its own summary. A day on the
 * plant is under a hundred pours; past twenty thousand the database is asked
 * for the summaries instead (`byAggregates`), as before.
 */
export async function production(row, window, { onlyBad = false } = {}) {
  const [pourTwin, mixTwin] = await Promise.all([
    indexedTwin(row, POUR_NAME, AT),
    indexedTwin(row, MIX_NAME, MIX_AT),
  ])
  const pours = windowOn(pourTwin, AT, window)
  const mixed = windowOn(mixTwin, MIX_AT, window)

  let list, mixer
  try {
    ;[list, mixer] = await Promise.all([
      readRows(row,
        `SELECT DATE_FORMAT(${AT}, '%Y-%m-%d %H:%i:%s') AS t, \`Pattern ID\` AS pattern,
                \`Batch Number\` AS batch, \`Batch Mold Number\` AS mold,
                \`Shift Mold Number\` AS shiftMold, \`Mold Status\` AS status,
                \`Bath Temperature\` AS temp, \`Actual Pour Time\` AS secs
         FROM ${POUR} WHERE ${pours.where} ORDER BY t LIMIT ${ROWS_IN_HAND + 1}`, pours.params),
      /*
       * The sand mixer's table is a nice-to-have beside the pours. A plant
       * without it, or with it renamed, still gets its production records —
       * the tile says "—" rather than the whole window refusing.
       */
      readRows(row, `SELECT COUNT(*) AS n, AVG(temp_avg) AS avg FROM ${MIX} WHERE ${mixed.where}`, mixed.params)
        .catch(() => null),
    ])
  } catch (error) {
    throw plantError('production_unreadable', 'The pouring records could not be read.', error)
  }

  const mixerSummary = mixer
    ? { batches: num(mixer[0]?.n) || 0, avgSandTemp: round1(num(mixer[0]?.avg)) }
    : null

  if (list.length > ROWS_IN_HAND) {
    return { ...(await byAggregates(row, pours, { onlyBad })), mixer: mixerSummary }
  }

  /*
   * Worked out as the database would have: text compared without regard to
   * case (the tables' collation), and a text temperature read as MySQL reads
   * it for AVG — so the same window gives the same numbers either way.
   */
  let good = 0, bad = 0, tempSum = 0, tempCount = 0
  const byPattern = new Map()
  const byHour = new Map()
  for (const r of list) {
    const status = lower(r.status)
    const isGood = status === 'good'
    const isBad = status === 'bad'
    const temp = asMySqlNumber(r.temp)
    if (isGood) good += 1
    if (isBad) bad += 1
    if (temp !== null) { tempSum += temp; tempCount += 1 }

    const key = lower(r.pattern)
    let c = byPattern.get(key)
    if (!c) byPattern.set(key, (c = { pattern: r.pattern, poured: 0, good: 0, bad: 0, tempSum: 0, tempCount: 0 }))
    c.poured += 1
    if (isGood) c.good += 1
    if (isBad) c.bad += 1
    if (temp !== null) { c.tempSum += temp; c.tempCount += 1 }

    const hour = `${String(r.t).slice(0, 13)}:00:00`
    let h = byHour.get(hour)
    if (!h) byHour.set(hour, (h = { hour, poured: 0, bad: 0 }))
    h.poured += 1
    if (isBad) h.bad += 1
  }

  const poured = list.length
  const shown = onlyBad ? list.filter(r => lower(r.status) === 'bad') : list
  return {
    totals: {
      poured,
      good,
      bad,
      scrapPct: rate(bad, poured),
      avgPourTemp: round1(tempCount ? tempSum / tempCount : null),
    },
    components: [...byPattern.values()]
      .sort((a, b) => b.poured - a.poured)
      .map(c => ({
        pattern: c.pattern || '—',
        poured: c.poured,
        good: c.good,
        bad: c.bad,
        scrapPct: rate(c.bad, c.poured),
        avgPourTemp: round1(c.tempCount ? c.tempSum / c.tempCount : null),
      })),
    hours: [...byHour.values()].sort((a, b) => (a.hour < b.hour ? -1 : a.hour > b.hour ? 1 : 0)),
    castings: shown.slice(0, SHOWN).map(castingOf),
    castingsTruncated: shown.length > SHOWN,
    /** Null when the plant has no sand mixer table this can read. */
    mixer: mixerSummary,
  }
}

function castingOf(r) {
  return {
    at: r.t,
    pattern: r.pattern || '—',
    batch: r.batch === null ? null : String(r.batch),
    mold: r.mold === null ? null : String(r.mold),
    shiftMold: r.shiftMold === null ? null : String(r.shiftMold),
    status: r.status || '—',
    pourTemp: num(r.temp),
    pourSeconds: num(r.secs),
  }
}

/**
 * The same answer, summarised by the database — for a window too large to
 * bring back whole. Exported so the two can be checked against each other.
 */
export async function byAggregates(row, pours, { onlyBad = false } = {}) {
  const q = sql => readRows(row, sql, pours.params)
  const W = pours.where

  /*
   * Three statements. The totals are the sum of the components, so they come
   * out of the same GROUP BY: counts add up, and the average temperature is
   * carried as a sum and a count so it adds up exactly as AVG would have. The
   * castings list asks for one more than it shows, so "there were more" is
   * known rather than guessed.
   */
  let comps, hours, list
  try {
    ;[comps, hours, list] = await Promise.all([
      q(`SELECT \`Pattern ID\` AS pattern, COUNT(*) AS n, SUM(\`Mold Status\`='Good') AS good,
                SUM(\`Mold Status\`='Bad') AS bad, AVG(\`Bath Temperature\`) AS temp,
                SUM(\`Bath Temperature\`) AS tempSum, COUNT(\`Bath Temperature\`) AS tempCount
         FROM ${POUR} WHERE ${W} GROUP BY 1 ORDER BY n DESC`),
      q(`SELECT DATE_FORMAT(${AT}, '%Y-%m-%d %H:00:00') AS h, COUNT(*) AS n, SUM(\`Mold Status\`='Bad') AS bad
         FROM ${POUR} WHERE ${W} GROUP BY h ORDER BY h`),
      q(`SELECT DATE_FORMAT(${AT}, '%Y-%m-%d %H:%i:%s') AS t, \`Pattern ID\` AS pattern,
                \`Batch Number\` AS batch, \`Batch Mold Number\` AS mold,
                \`Shift Mold Number\` AS shiftMold, \`Mold Status\` AS status,
                \`Bath Temperature\` AS temp, \`Actual Pour Time\` AS secs
         FROM ${POUR} WHERE ${W}${onlyBad ? " AND `Mold Status` = 'Bad'" : ''} ORDER BY t LIMIT ${SHOWN + 1}`),
    ])
  } catch (error) {
    throw plantError('production_unreadable', 'The pouring records could not be read.', error)
  }

  let poured = 0, good = 0, bad = 0, tempSum = 0, tempCount = 0
  for (const c of comps) {
    poured += num(c.n) || 0
    good += num(c.good) || 0
    bad += num(c.bad) || 0
    tempSum += num(c.tempSum) || 0
    tempCount += num(c.tempCount) || 0
  }
  return {
    totals: {
      poured,
      good,
      bad,
      scrapPct: rate(bad, poured),
      avgPourTemp: round1(tempCount ? tempSum / tempCount : null),
    },
    components: comps.map(c => ({
      pattern: c.pattern || '—',
      poured: num(c.n),
      good: num(c.good),
      bad: num(c.bad),
      scrapPct: rate(num(c.bad), num(c.n)),
      avgPourTemp: round1(num(c.temp)),
    })),
    hours: hours.map(h => ({ hour: h.h, poured: num(h.n), bad: num(h.bad) })),
    castings: list.slice(0, SHOWN).map(castingOf),
    castingsTruncated: list.length > SHOWN,
  }
}
