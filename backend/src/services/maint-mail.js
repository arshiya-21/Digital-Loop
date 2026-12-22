import { sendMail } from './mailer.js'

/**
 * MAINTENANCE EMAIL — the module's emails, sent by services/mailer.js (Digital
 * Loop's own mail account when one is set, otherwise SandMan's mail server).
 *
 * Used by the page (POST /api/v1/maint/:loop/mail) and by the server's stock
 * check (maint-stock.js), so both share one duplicate guard and one hourly cap.
 */

/** Emails per loop per hour: the module sends one per work order per change of state, so this is a safety net. */
const MAIL_PER_HOUR = 120
const mailed = new Map()
/**
 * The same email for the same work order, sent again within this time, is
 * dropped: the stock check on the server and a page that still runs its own
 * can both see a work order's parts come in.
 */
const SAME_MAIL_MS = 30 * 60 * 1000
const recent = new Map()

/** "Name <a@b>" or a bare address → the address; anything else is left out. */
export const addresses = list => [...new Set((Array.isArray(list) ? list : [])
  .map(entry => String(entry).match(/<([^<>\s]+@[^<>\s]+)>\s*$/)?.[1] || String(entry).trim())
  .filter(address => /^[^\s@]+@[^\s@]+$/.test(address)))].slice(0, 50)

/**
 * Send one email for a loop. `loop` needs id, foundry_id and line_id.
 * Returns { sent, refused } or { duplicate: true }; throws a plain Error with
 * `code` for no recipients or too many this hour.
 */
export async function sendMaintMail(loop, { event, to, subject, body, wo }) {
  const list = addresses(to)
  if (!list.length) throw Object.assign(new Error('No email addresses to send to.'), { code: 'no_recipients' })
  const hour = Math.floor(Date.now() / 3600000)
  const seen = mailed.get(loop.id)
  const count = seen?.hour === hour ? seen.count : 0
  if (count >= MAIL_PER_HOUR) throw Object.assign(new Error('Too many maintenance emails this hour.'), { code: 'too_many' })

  // SandMan's /notify refuses a subject over 200 characters or a text over 10 000 (the whole email, not just the excess).
  const title = String(subject || 'ORBIX Maintenance').slice(0, 200)
  const text = String(body || '').slice(0, 10000)
  const now = Date.now()
  for (const [key, at] of recent) if (now - at > SAME_MAIL_MS) recent.delete(key)
  const same = `${loop.id}|${String(event || '')}|${String(wo || '')}|${title}`
  if (wo && recent.has(same)) return { sent: [], refused: {}, duplicate: true }
  recent.set(same, now)
  mailed.set(loop.id, { hour, count: count + 1 })
  try {
    const reply = await sendMail({ foundry: String(loop.foundry_id), line: String(loop.line_id), to: list, subject: title, text })
    // Nobody reached: the same email may be tried again straight away (a reassign, the next stock check).
    if (!(reply.sent || []).length) recent.delete(same)
    return { sent: reply.sent || [], refused: reply.refused || {}, via: reply.via }
  } catch (error) {
    recent.delete(same)
    return { sent: [], refused: {}, error: error.message }
  }
}
