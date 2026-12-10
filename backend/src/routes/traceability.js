import { createRouter } from '../utils/router.js'
import { loopToView } from '../utils/loop-access.js'
import { requireLineScope } from '../middleware/auth.js'
import { visibleLayout, externalTags } from '../services/live-tags.js'
import { sourceFor, daysWithData, production, windowOf, shiftsOfDay, shiftStarts, plantError } from '../services/traceability.js'
import { badRequest } from '../utils/errors.js'

/**
 * TRACEABILITY — production records by date and shift.
 *
 * Read-only and read from SandMan's own tables by time; nothing is stored here.
 * As with live readings, the foundry, line and database come from the session
 * and the stored layout, never from the request: a caller names a loop, a day
 * and a shift, and nothing else.
 */
export const traceability = createRouter()

async function scope(user, loopId) {
  if (!loopId) throw badRequest('loop_required', 'A loopId is required.')
  const loop = await loopToView(user, loopId)
  requireLineScope(user, loop.line_id)
  const layout = await visibleLayout(user, loop)
  const source = await sourceFor(user, [...externalTags(layout).keys()])
  return { loop, source }
}

/**
 * GET /api/v1/traceability/shifts — the plant's shift start times, "HH:MM" in
 * production-day order. The studio's replay cuts its shifts from these, so it
 * and Production agree. Reads no database.
 */
traceability.get('/shifts', async () => ({ starts: shiftStarts() }))

/** GET /api/v1/traceability/days?loopId=… — the production days that have records. */
traceability.get('/days', async ({ user, query }) => {
  const { loop, source } = await scope(user, query.loopId)
  let days
  try {
    days = await daysWithData(source)
  } catch (error) {
    throw plantError('days_unreadable', 'The days could not be read.', error)
  }
  const sample = days[0]?.date
  return {
    loopId: loop.id,
    lineId: loop.line_id,
    lineName: loop.line_name,
    source: source.label || null,
    shifts: sample ? shiftsOfDay(sample).map(({ n, label, range }) => ({ n, label, range })) : [],
    days,
  }
})

/**
 * GET /api/v1/traceability/production?loopId=…&date=2026-11-12&shift=1|2|3|day[&onlyBad=1]
 */
traceability.get('/production', async ({ user, query, req }) => {
  // the date and shift first: a bad one is refused before any plant database is asked anything
  const window = windowOf(String(query.date || ''), query.shift)
  const { loop, source } = await scope(user, query.loopId)
  const data = await production(source, window, { onlyBad: query.onlyBad === '1' })
  req.logNote = `${window.shift} ${window.from} · ${data.totals.poured} poured`
  return {
    loopId: loop.id,
    lineId: loop.line_id,
    lineName: loop.line_name,
    source: source.label || null,
    date: String(query.date),
    window: { shift: window.shift, label: window.label, from: window.from, to: window.to },
    shifts: window.shifts.map(({ n, label, range, from, to }) => ({ n, label, range, from, to })),
    ...data,
  }
})
