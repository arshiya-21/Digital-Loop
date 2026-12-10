import { badRequest } from '../utils/errors.js'

/**
 * The Administration tab's settings, and only those, applied to a loop.
 *
 * Administration (teams and emails, who gets emails, tag alert limits, ticket
 * rules, deadlines and people) is stored inside the loop's drawing, because
 * that is where the studio keeps it:
 *
 *   DOC.route                  teams per zone, mutes, repeat times
 *   DOC.eng.teams              teams and their email addresses
 *   DOC.eng.rules              engineered alerts (on/off, severity, ticket days)
 *   DOC.tk.set / rules /       ticket defaults, per-alert ticket rules,
 *   DOC.tk.eqDays / people     per-equipment days, people and PINs
 *   REG[tag].ll / lo / hi / hh the four alarm limits of every reading
 *   DOC.alarmSound             the fault alarm's beep on (default) or off, plant-wide
 *
 * Somebody given only "Administration" in SandMan must be able to change those
 * without being able to change the drawing. So the browser sends just these
 * parts, and the server lays them over the stored version — every other byte
 * of the drawing comes from the database, not from the caller.
 *
 * Tickets, alert days and email logs are NOT here: they live in their own
 * tables (routes/alert-records.js) and are never part of a version.
 */

/** The parts of DOC.tk that are settings rather than running records. */
const TICKET_KEYS = ['set', 'rules', 'eqDays', 'people']
/** The four alarm limits a reading carries. */
const LIMIT_KEYS = ['ll', 'lo', 'hi', 'hh']
/** A generous cap on how many readings one save may touch. */
const MAX_LIMITS = 20000

const isObject = value => !!value && typeof value === 'object' && !Array.isArray(value)

/**
 * Check what the browser sent and keep only what this endpoint may change.
 * Anything else in the body is ignored, not merged.
 */
export function readSettings(body) {
  const input = body?.settings
  if (!isObject(input)) throw badRequest('invalid_field', '"settings" must be an object.')

  const out = {}

  if (input.route !== undefined) {
    if (!isObject(input.route)) throw badRequest('invalid_field', '"settings.route" must be an object.')
    out.route = input.route
  }

  if (input.eng !== undefined) {
    if (!isObject(input.eng)) throw badRequest('invalid_field', '"settings.eng" must be an object.')
    out.eng = {}
    for (const key of ['teams', 'rules']) {
      if (input.eng[key] === undefined) continue
      if (!Array.isArray(input.eng[key])) {
        throw badRequest('invalid_field', `"settings.eng.${key}" must be a list.`)
      }
      out.eng[key] = input.eng[key]
    }
  }

  if (input.tk !== undefined) {
    if (!isObject(input.tk)) throw badRequest('invalid_field', '"settings.tk" must be an object.')
    out.tk = {}
    for (const key of TICKET_KEYS) {
      if (input.tk[key] === undefined) continue
      if (!isObject(input.tk[key])) {
        throw badRequest('invalid_field', `"settings.tk.${key}" must be an object.`)
      }
      out.tk[key] = input.tk[key]
    }
  }

  if (input.limits !== undefined) {
    if (!isObject(input.limits)) throw badRequest('invalid_field', '"settings.limits" must be an object.')
    const entries = Object.entries(input.limits)
    if (entries.length > MAX_LIMITS) throw badRequest('invalid_field', 'Too many readings in one save.')
    out.limits = {}
    for (const [tagId, limits] of entries) {
      if (!isObject(limits)) continue
      const clean = {}
      for (const key of LIMIT_KEYS) {
        if (!(key in limits)) continue
        const value = limits[key]
        if (value === null) clean[key] = null
        else if (typeof value === 'number' && Number.isFinite(value)) clean[key] = value
        else throw badRequest('invalid_field', `Limit "${key}" of ${tagId} must be a number or empty.`)
      }
      if (Object.keys(clean).length) out.limits[tagId] = clean
    }
  }

  /*
   * Shift configuration (Administration › ORBIX Engine): the plant's shifts.
   * The first one's start is the start of the production day — shift-wise
   * reports, plant data and component traceability all count from it.
   */
  if (input.shifts !== undefined) {
    const list = input.shifts?.list
    if (!Array.isArray(list) || !list.length || list.length > 12) {
      throw badRequest('invalid_field', '"settings.shifts.list" must be a list of 1 to 12 shifts.')
    }
    const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/
    const clean = list.map(s => ({ name: String(s?.name ?? '').trim().slice(0, 40), from: String(s?.from ?? ''), to: String(s?.to ?? '') }))
    if (clean.some(s => !s.name)) throw badRequest('invalid_field', 'Every shift needs a name.')
    if (clean.some(s => !HHMM.test(s.from) || !HHMM.test(s.to))) throw badRequest('invalid_field', 'Shift times are HH:MM.')
    if (new Set(clean.map(s => s.name.toLowerCase())).size !== clean.length) throw badRequest('invalid_field', 'Two shifts have the same name.')
    out.shifts = { list: clean }
  }

  /*
   * Fault alarm sound (Administration › Alerts): the triple beep a critical,
   * unacknowledged alarm makes on every screen of the plant. On unless turned off.
   */
  if (input.sound !== undefined) {
    if (!isObject(input.sound) || typeof input.sound.on !== 'boolean') {
      throw badRequest('invalid_field', '"settings.sound.on" must be true or false.')
    }
    out.sound = { on: input.sound.on }
  }

  if (!Object.keys(out).length) throw badRequest('invalid_field', 'Nothing to save.')
  return out
}

/**
 * The stored layout with the settings laid over it. Returns a new object;
 * the input is not changed. Only studio v6.8 documents carry these settings.
 */
export function applySettings(layout, settings) {
  const next = structuredClone(layout)
  if (!isObject(next?.DOC)) return null
  const DOC = next.DOC

  if (settings.route) DOC.route = settings.route

  if (settings.eng) {
    DOC.eng = isObject(DOC.eng) ? DOC.eng : {}
    for (const [key, value] of Object.entries(settings.eng)) DOC.eng[key] = value
  }

  if (settings.tk) {
    DOC.tk = isObject(DOC.tk) ? DOC.tk : {}
    for (const [key, value] of Object.entries(settings.tk)) DOC.tk[key] = value
  }

  if (settings.shifts) {
    // As ORBIX's Shift configuration saves it (orbix-trace.js oxShiftForm).
    DOC.reports = isObject(DOC.reports) ? DOC.reports : {}
    DOC.reports.shifts = settings.shifts.list
    DOC.shiftCfg = true
    DOC.plant = { ...(isObject(DOC.plant) ? DOC.plant : {}), shiftStart: Number(settings.shifts.list[0].from.slice(0, 2)) }
  }

  if (settings.sound) DOC.alarmSound = settings.sound.on

  if (settings.limits && isObject(next.REG)) {
    // Only readings the drawing already has: this sets limits, it never adds a reading.
    for (const [tagId, limits] of Object.entries(settings.limits)) {
      const tag = next.REG[tagId]
      if (isObject(tag)) Object.assign(tag, limits)
    }
  }

  return next
}
