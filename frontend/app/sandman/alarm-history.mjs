import { api } from './api.mjs'
import { peek } from './studio.mjs'
import { recordFor } from './live.mjs'

/**
 * Fault alarms, recorded in the database (backend routes/alarms.js).
 *
 * The studio's Fault alarm list is rebuilt from the readings on every tick:
 * it says what is wrong now, and forgets it on a reload, a shift change or a
 * closed browser. The server has had a table for the record — one row per
 * episode in `alarm_event`: raised, returned to normal, acknowledged and by
 * whom — but nothing wrote to it. This does:
 *
 *   raised        an alarm appears in the live list   → POST /alarms
 *   returned      it is no longer active              → POST /alarms/:id/returned
 *   acknowledged  somebody acknowledges it on screen  → POST /alarms/:id/ack
 *
 * **Only alarms on readings from the plant.** A reading still being simulated
 * can trip its limits too, and that must never become a plant alarm in the
 * record (the rule routes/alarms.js states). So an alarm is recorded only when
 * its reading has a real record from the plant (`recordFor`, live.mjs).
 *
 * **Several screens, one record.** On opening a loop the alarms still open in
 * the database are read first, and an alarm already open for the same reading
 * is continued, not raised again — so a reload, or a second screen on the same
 * line, does not double the history.
 */

const POLL_MS = 3000
/**
 * An alarm is closed in the record only once it has been gone this long. A
 * reading that drops out for one tick (a slow poll, a mode switch, an alarm put
 * back on opening before its value arrives) must not close the row and open a
 * new one five seconds later — that doubled the history.
 */
const RETURN_AFTER_MS = 15000
/** alert key → when this screen last saw it active. */
const lastActive = new Map()
/** The publish view: the only place readings come from the plant, so the only place the record follows. */
const publishing = () => !!peek('PRESENT')
const goneLongEnough = key => Date.now() - (lastActive.get(key) || 0) >= RETURN_AFTER_MS

let loopId = null
let timer = 0
/** alert key → { id, acked, active } for what this screen knows is stored. */
const stored = new Map()
let busy = false

/** A reading the plant has actually reported (live.mjs keeps every real record it read). */
const fromPlant = tagId => !!(tagId && recordFor(tagId))

const unitOf = tagId => {
  const REG = peek('REG')
  return (REG && REG[tagId] && REG[tagId].unit) || null
}

async function seed() {
  stored.clear()
  lastActive.clear()
  try {
    const answer = await api.get(`/alarms?loopId=${encodeURIComponent(loopId)}&active=1&limit=500`)
    // Show what is still open at once, not only after the first readings (studio 27zr-alarm-restore.js).
    try { window.dlRestoreAlarms?.(answer?.alarms || []) } catch (error) { console.error('Open alarms could not be shown:', error) }
    for (const row of answer?.alarms || []) {
      // Keyed by the reading, which is what an open alarm on another screen shares with ours.
      stored.set(`tag:${row.tag}`, { id: row.id, acked: !!row.ackedAt, active: true })
      lastActive.set(`tag:${row.tag}`, Date.now())
    }
  } catch (error) {
    console.error('Alarm history could not be read:', error)
  }
}

async function sync() {
  if (busy || !loopId || document.visibilityState === 'hidden' || !publishing()) return
  const ALERTS = peek('ALERTS')
  if (!ALERTS) return
  busy = true
  try {
    for (const alert of Object.values(ALERTS)) {
      if (!alert || !alert.tagId) continue
      const key = `tag:${alert.tagId}`
      const mine = stored.get(key)
      if (alert.active) lastActive.set(key, Date.now())

      if (alert.active && !mine) {
        if (!fromPlant(alert.tagId)) continue
        const row = await api.post('/alarms', {
          loopId,
          tag: alert.tagId,
          equipment: alert.where || null,
          severity: Math.min(3, Math.max(1, Number(alert.sev) || 1)),
          message: alert.msg || null,
          value: typeof alert.val === 'number' ? alert.val : null,
          unit: unitOf(alert.tagId),
          raisedAt: (alert.t instanceof Date ? alert.t : new Date()).toISOString(),
        })
        stored.set(key, { id: row.id, acked: false, active: true })
        continue
      }
      if (!mine) continue

      if (alert.active && alert.acked && !mine.acked) {
        await api.post(`/alarms/${encodeURIComponent(mine.id)}/ack`, {})
        mine.acked = true
      }
      if (!alert.active && mine.active && goneLongEnough(key)) {
        await api.post(`/alarms/${encodeURIComponent(mine.id)}/returned`, {
          at: (alert.cleared instanceof Date ? alert.cleared : new Date()).toISOString(),
        })
        stored.delete(key)
        lastActive.delete(key)
      }
    }

    // Stored as open, but the studio no longer has that alarm at all (it was
    // removed rather than cleared, e.g. the reading left the drawing).
    const present = new Set(Object.values(ALERTS).filter(a => a && a.active && a.tagId).map(a => `tag:${a.tagId}`))
    for (const [key, mine] of stored) {
      if (present.has(key)) continue
      const tagId = key.slice(4)
      // Only close what this screen can vouch for: a reading it is reading live.
      if (!fromPlant(tagId) || !goneLongEnough(key)) continue
      await api.post(`/alarms/${encodeURIComponent(mine.id)}/returned`, {})
      stored.delete(key)
      lastActive.delete(key)
    }
  } catch (error) {
    console.error('Recording an alarm failed:', error)
  } finally {
    busy = false
  }
}

/** Start recording the alarms of a stored loop. Safe to call again. */
export async function start(id) {
  if (loopId === id && timer) return
  stop()
  loopId = id || null
  if (!loopId) return
  await seed()
  sync()
  timer = setInterval(sync, POLL_MS)
}

/** Stop — another loop, an empty line, or the demo (which is not stored). */
export function stop() {
  clearInterval(timer)
  timer = 0
  loopId = null
  stored.clear()
}
