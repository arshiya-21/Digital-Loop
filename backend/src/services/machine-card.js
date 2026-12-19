import { db, now } from '../config/db.js'
import { notFound } from '../utils/errors.js'
import { machineSummary } from './maint-store.js'

/**
 * What a phone shows when somebody scans a machine's QR code.
 *
 * Assembled on the server from three places, because the phone has no session
 * and cannot open the whole loop:
 *
 *   the drawing   the machine's name, readings and their limits, and which
 *                 process it belongs to (from the published version, or the
 *                 latest when nothing is published yet)
 *   the tables    active alarms, the written SOP
 *   the cache     the last real value read for each of its readings
 *
 * Nothing here invents a reading. A value is shown only if a live read once
 * stored one, with the time it was read.
 */

/** The card for a QR token, with the loop it belongs to. */
export async function cardForToken(token) {
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(String(token || ''))) throw notFound('This QR code is not recognised.')
  const card = await db.prepare('SELECT * FROM equipment_card WHERE qr_token = ?').get(String(token))
  if (!card) throw notFound('This QR code is not recognised.')
  const design = await db.prepare('SELECT * FROM design WHERE id = ?').get(card.design_id)
  if (!design) throw notFound('This QR code is not recognised.')
  return { card, design }
}

/** The version a phone should read: what the plant sees, else the newest. */
async function layoutOf(design) {
  const row = design.published_version_id
    ? await db.prepare('SELECT layout FROM design_version WHERE id = ?').get(design.published_version_id)
    : await db.prepare('SELECT layout FROM design_version WHERE design_id = ? ORDER BY version DESC LIMIT 1').get(design.id)
  try {
    return JSON.parse(row?.layout || '{}')
  } catch {
    return {}
  }
}

/** Same rule as the studio's `sevAt`: 3 critical, 2 warning, 1 advisory, 0 normal. */
export function severity(t, v) {
  if (!t || v === null || v === undefined || !Number.isFinite(v)) return 0
  const typ = Number.isFinite(t.typ) ? t.typ : 0
  const { hh, hi, lo, ll } = t
  if ((hh != null && v >= hh) || (ll != null && v <= ll)) return 3
  if ((hi != null && v >= hi) || (lo != null && v <= lo)) return 2
  if ((hi != null && v >= typ + (hi - typ) * 0.75) || (lo != null && v <= typ - (typ - lo) * 0.75)) return 1
  return 0
}

/** The written procedure for the process this machine belongs to. */
async function procedureFor(design, layout, equipKey) {
  const area = (layout?.DOC?.cps || []).find(c => (c.blocks || []).includes(equipKey))
  if (!area) return null
  const row = await db.prepare('SELECT * FROM sop WHERE design_id = ? AND process_id = ?').get(design.id, String(area.id))
  if (row) {
    const steps = await db.prepare('SELECT * FROM sop_step WHERE sop_id = ? ORDER BY ordinal').all(row.id)
    return { no: row.no || '', title: row.title || area.name || '', area: area.name || '', steps: steps.map(s => ({ t: s.text, key: s.key_point || '' })) }
  }
  const sop = area.sop
  if (sop?.steps?.length) return { no: sop.no || '', title: sop.title || area.name || '', area: area.name || '', steps: sop.steps.map(s => ({ t: s.t, key: s.key || '' })) }
  return null
}

/** The whole card, as the phone page draws it. */
export async function buildCard(card, design) {
  const layout = await layoutOf(design)
  const DOC = layout?.DOC || {}
  const REG = layout?.REG || {}
  const block = (DOC.blocks || []).find(b => String(b.id) === card.equip_key)

  // Readings: the drawing says which and with what limits, the cache what they last were.
  const tagIds = (block?.tags || []).map(t => t.id).filter(id => REG[id])
  const stored = new Map()
  if (tagIds.length) {
    const holes = tagIds.map(() => '?').join(',')
    const rows = await db.prepare(`SELECT * FROM tag_reading WHERE design_id = ? AND tag_id IN (${holes})`).all(design.id, ...tagIds)
    for (const r of rows) stored.set(r.tag_id, r)
  }
  const readings = tagIds.map(id => {
    const t = REG[id]
    const r = stored.get(id)
    const value = r && Number.isFinite(r.num_value) ? r.num_value : null
    return {
      id,
      label: t.desc || id,
      unit: t.unit || '',
      decimals: Number.isInteger(t.d) ? t.d : null,
      value,
      text: r?.text_value ?? null,
      readAt: r?.read_at ?? null,
      linked: !!t.link,
      limits: { ll: t.ll ?? null, lo: t.lo ?? null, hi: t.hi ?? null, hh: t.hh ?? null },
      severity: severity(t, value),
    }
  })

  const alarmRows = await db.prepare(
    `SELECT * FROM alarm_event WHERE design_id = ? AND equipment = ? AND returned_at IS NULL ORDER BY severity DESC, raised_at DESC LIMIT 20`
  ).all(design.id, card.tag)

  const worst = Math.max(0, ...readings.map(r => r.severity), ...alarmRows.map(a => a.severity))

  return {
    asOf: now(),
    machine: {
      tag: card.tag,
      description: block?.props?.desc || card.description || '',
      type: card.equip_type,
      retired: !!card.retired_at,
      // Registered, but the saved version of the loop does not contain it yet.
      saved: !!block,
      status: worst >= 3 ? 'alarm' : worst >= 2 ? 'warning' : readings.some(r => r.value !== null) ? 'ok' : 'unknown',
    },
    loop: { name: design.name, line: design.line_name, foundry: design.foundry_name },
    readings,
    alarms: alarmRows.map(a => ({ id: a.id, severity: a.severity, message: a.message || '', raisedAt: a.raised_at, acked: !!a.acked_at })),
    sop: await procedureFor(design, layout, card.equip_key),
    // Its open work orders and next PM dates from Maintenance (routes/maint.js); null when Maintenance has no record of it.
    maintenance: await machineSummary(design.id, card.equip_key, card.tag),
  }
}
