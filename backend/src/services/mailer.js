import nodemailer from 'nodemailer'
import { createHash } from 'node:crypto'

import { config } from '../config/index.js'
import { db } from '../config/db.js'
import { unavailable } from '../utils/errors.js'
import { sendMail as sendThroughSandman } from './sandman.js'

/**
 * OUTGOING MAIL — the one way every Digital Loop email leaves: alert and
 * ticket emails (routes/alert-mail.js, services/alert-checker.js) and the
 * Maintenance module's emails (services/maint-mail.js).
 *
 * With DL_SMTP_HOST set, Digital Loop sends them itself, by SMTP, from the
 * account in backend/.env. Without it, they go through SandMan's /notify, as
 * they always have, so an install with no mail account keeps emailing.
 *
 * Who may be emailed, when Digital Loop sends: only addresses saved in the
 * line's own setup — the Maintenance people (Master Data › Users), the extra
 * addresses of its email alerts, and the alert teams of its loops' drawings.
 * The send endpoints take addresses from the page; this is what stops them
 * being used to email anybody else. (SandMan's own rule, "users of the
 * foundry", applies only when SandMan sends.)
 *
 * Every send is logged, sent or not, with the reason an address was refused:
 * an email that did not arrive must say why in the server log.
 *
 * Answers as SandMan does — `{ sent: [email], refused: { email: reason } }` —
 * plus `via`, who sent it. Throws a 503 when the mail server could not be used
 * at all (unreachable, login refused), so callers that queue and retry do.
 */

const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]{2,}$/
const MAX_TO = 50

export const smtpConfigured = () => !!(config.smtp.host && config.smtp.from)

/* --------------------------------------------------------- who may be emailed */

/** The emails of a drawing's alert teams, per version (versions never change). */
const teamCache = new Map()
const TEAM_CACHE_MAX = 200

function teamEmails(layout) {
  const teams = layout?.DOC?.eng?.teams
  const out = []
  for (const t of Array.isArray(teams) ? teams : []) {
    const recips = Array.isArray(t?.recips) ? t.recips.map(r => r?.email)
      : t?.email ? String(t.email).split(/[,;\s]+/) : []
    out.push(...recips)
  }
  return out
}

async function versionEmails(versionId) {
  if (!versionId) return []
  if (teamCache.has(versionId)) return teamCache.get(versionId)
  const row = await db.prepare('SELECT layout FROM design_version WHERE id = ?').get(versionId)
  let emails = []
  try { emails = row ? teamEmails(JSON.parse(row.layout)) : [] } catch { emails = [] }
  if (teamCache.size >= TEAM_CACHE_MAX) teamCache.delete(teamCache.keys().next().value)
  teamCache.set(versionId, emails)
  return emails
}

/** Master Data users and the email alerts' extra addresses of a loop's Maintenance. */
function maintenanceEmails(data) {
  let o
  try { o = JSON.parse(data) } catch { return [] }
  const out = []
  for (const u of Array.isArray(o?.users) ? o.users : []) out.push(u?.email)
  for (const e of Array.isArray(o?.events) ? o.events : []) out.push(...(Array.isArray(e?.mails) ? e.mails : []))
  return out
}

const allowedCache = new Map()
const ALLOWED_MS = 30_000

/** Every address saved in the setup of a foundry's line, lower-cased. */
export async function allowedRecipients(foundry, line) {
  const key = `${foundry}|${line}`
  const hit = allowedCache.get(key)
  if (hit && Date.now() - hit.at < ALLOWED_MS) return hit.set

  const loops = await db.prepare(
    `SELECT d.id, d.published_version_id,
            (SELECT v.id FROM design_version v WHERE v.design_id = d.id ORDER BY v.version DESC LIMIT 1) AS latest_id
       FROM design d WHERE d.foundry_id = ? AND d.line_id = ?`
  ).all(String(foundry), String(line))

  const found = []
  for (const loop of loops) {
    // The published drawing is what the server checks; the latest is what a screen may be showing.
    found.push(...await versionEmails(loop.published_version_id))
    if (loop.latest_id !== loop.published_version_id) found.push(...await versionEmails(loop.latest_id))
  }
  if (loops.length) {
    const holes = loops.map(() => '?').join(',')
    const stores = await db.prepare(
      `SELECT data FROM maint_store WHERE id = 'orbix-mnt-v2' AND deleted = 0 AND design_id IN (${holes})`
    ).all(...loops.map(l => l.id))
    for (const s of stores) found.push(...maintenanceEmails(s.data))
  }

  const set = new Set(found.map(e => String(e ?? '').trim().toLowerCase()).filter(e => EMAIL.test(e)))
  allowedCache.set(key, { at: Date.now(), set })
  return set
}

/** Forget the cached address lists — after a test changes the setup. */
export const forgetAllowed = () => { allowedCache.clear(); teamCache.clear() }

/* ------------------------------------------------------------------ sending */

let transport = null
function transporter() {
  if (!transport) {
    const { host, port, secure, user, password, verifyTls } = config.smtp
    transport = nodemailer.createTransport({
      host, port, secure,
      requireTLS: !secure,
      tls: { rejectUnauthorized: verifyTls, minVersion: 'TLSv1.2' }, // as SandMan: STARTTLS on 587, TLS 1.2 or newer
      auth: user ? { user, pass: password } : undefined,
      pool: true, maxConnections: 2,
      connectionTimeout: 15_000, greetingTimeout: 15_000, socketTimeout: 30_000,
    })
  }
  return transport
}

const hourly = new Map() // foundry → { hour, count }
function allowance(foundry) {
  const hour = Math.floor(Date.now() / 3_600_000)
  const seen = hourly.get(foundry)
  const count = seen?.hour === hour ? seen.count : 0
  if (count >= config.smtp.perHour) return false
  hourly.set(foundry, { hour, count: count + 1 })
  return true
}

/* ------------------------------------------------------------------ the email itself */

const escHtml = v => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** The plant and line an email is about, for its footer (from the line's loop). Cached like the allowed lists. */
const places = new Map()
async function placeOf(foundry, line) {
  const key = `${foundry}\u0001${line}`
  const hit = places.get(key)
  if (hit && Date.now() - hit.at < ALLOWED_MS) return hit.value
  let value = ''
  try {
    const row = await db.prepare(
      'SELECT foundry_name, line_name FROM design WHERE foundry_id = ? AND line_id = ? ORDER BY updated_at DESC LIMIT 1'
    ).get(String(foundry), String(line))
    if (row) value = [row.foundry_name, row.line_name].filter(Boolean).join(' · ')
  } catch {
    value = ''
  }
  places.set(key, { at: Date.now(), value })
  return value
}

/**
 * What kind of email it is, from its subject: the label and colour of its header. Alert emails start
 * "[Critical] …", ticket emails "[High] Ticket …", maintenance ones carry a work-order number.
 */
function kindOf(subject) {
  const s = String(subject)
  const tag = (/^\[([^\]]+)\]\s*/.exec(s) || [])[1] || ''
  const title = s.replace(/^\[[^\]]+\]\s*/, '')
  const pick = (label, color) => ({ label, color, title })
  if (/^back to normal$/i.test(tag)) return pick('Back to normal', '#15803d')
  if (/^critical$/i.test(tag)) return pick('Critical alert', '#c62828')
  if (/^warning$/i.test(tag)) return pick('Warning', '#b45309')
  if (/^cautionary$/i.test(tag)) return pick('Cautionary', '#a16207')
  if (/^(high|medium|low)$/i.test(tag)) return pick(`Ticket · ${tag[0].toUpperCase()}${tag.slice(1).toLowerCase()} priority`, /high/i.test(tag) ? '#c62828' : /medium/i.test(tag) ? '#b45309' : '#475467')
  if (/^escalated|overdue/i.test(title)) return pick(/ticket/i.test(title) ? 'Ticket escalation' : 'Overdue', '#c62828')
  if (/reopened/i.test(title)) return pick('Ticket reopened', '#b45309')
  if (/shortage|on hold/i.test(title)) return pick('Maintenance · material shortage', '#b45309')
  if (/\b(re)?assigned to you\b/i.test(title)) return pick('Maintenance · work order assigned', '#1d4ed8')
  if (/submitted for review/i.test(title)) return pick('Maintenance · work order for review', '#1d4ed8')
  if (/^new work order\b/i.test(title)) return pick('Maintenance · new work order', '#1d4ed8')
  if (/\bWO-|work order/i.test(title)) return pick('Maintenance', '#1d4ed8')
  if (/test email/i.test(title)) return pick('Test email', '#1d4ed8')
  return pick(tag || 'Notification', '#1d4ed8')
}

/**
 * The plain text the alerts, tickets and maintenance write, read into parts: paragraphs, "Label : value" details,
 * and indented lists under a "Heading:" line. The first line when it only repeats the subject, and the old
 * "Checked by / Sent by" sign-offs, are left out (the footer says it once).
 */
function partsOf(text, subject) {
  let lines = String(text).replace(/\r/g, '').split('\n')
  const bare = s => String(s).replace(/^\[[^\]]+\]\s*/, '').replace(/^Subject:\s*/i, '').trim()
  if (lines.length && (lines[0].trim() === String(subject).trim() || bare(lines[0]) === bare(subject))) lines = lines.slice(1)
  lines = lines.filter(l => !/^(Checked by the Digital Loop server|Sent by Digital Loop)\.?\s*$/i.test(l.trim()))
  const out = []
  let para = [], rows = [], list = null
  const flush = () => {
    if (para.length) out.push({ p: para.join(' ') })
    if (rows.length) out.push({ rows })
    if (list && (list.items.length || list.head)) out.push({ list })
    para = []; rows = []; list = null
  }
  for (const raw of lines) {
    const line = raw.replace(/\s+$/, '')
    if (!line.trim()) { flush(); continue }
    const row = /^([A-Za-z][A-Za-z ()/.-]{0,22}?)\s*:\s+(.+)$/.exec(line)
    if (row && !/^\s/.test(line) && row[1].trim().split(/\s+/).length <= 3) {
      if (para.length || list) flush()
      rows.push([row[1].trim(), row[2].trim()])
      continue
    }
    if (/^\s+\S/.test(line) || /^[-•]\s/.test(line)) {
      if (para.length || rows.length) { const keep = list; list = null; flush(); list = keep }
      ;(list = list || { head: '', items: [] }).items.push(line.trim().replace(/^[-•]\s*/, ''))
      continue
    }
    if (/:\s*$/.test(line) && line.length <= 60) {
      flush()
      list = { head: line.trim().replace(/:\s*$/, ''), items: [] }
      continue
    }
    if (rows.length || list) flush()
    para.push(line.trim())
  }
  flush()
  return out
}

/** The email as people see it: a coloured header with what it is, the title, the details, and one footer line. */
function render(subject, text, place) {
  const k = kindOf(subject)
  const font = "font-family:'Segoe UI',Roboto,Helvetica,Arial,sans-serif"
  const body = partsOf(text, subject).map(x => {
    if (x.p) return `<p style="margin:0 0 16px;font-size:15px;line-height:1.55;color:#1d2939">${escHtml(x.p)}</p>`
    if (x.rows) {
      return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:0 0 18px;border:1px solid #eaecf0;border-radius:8px">${x.rows.map(([l, v], i) =>
        `<tr><td style="padding:9px 14px;width:34%;font-size:13px;color:#667085;vertical-align:top;${i ? 'border-top:1px solid #eaecf0;' : ''}">${escHtml(l)}</td>`
        + `<td style="padding:9px 14px;font-size:14px;color:#1d2939;vertical-align:top;${i ? 'border-top:1px solid #eaecf0;' : ''}">${escHtml(v)}</td></tr>`).join('')}</table>`
    }
    const L = x.list
    return `${L.head ? `<p style="margin:0 0 6px;font-size:13px;font-weight:600;color:#475467;text-transform:uppercase;letter-spacing:.04em">${escHtml(L.head)}</p>` : ''}`
      + `<ul style="margin:0 0 18px;padding-left:20px;font-size:14px;line-height:1.6;color:#1d2939">${L.items.map(i => `<li>${escHtml(i)}</li>`).join('')}</ul>`
  }).join('')
  // The inbox preview line: the first sentence or detail, not the header's labels
  const first = partsOf(text, subject)[0]
  const preview = first ? first.p || (first.rows || []).map(([l, v]) => `${l}: ${v}`).join(' · ') || (first.list && first.list.items.join(' · ')) || '' : ''
  const footer = `Automatic message from Digital Loop${place ? ` · ${escHtml(place)}` : ''}. Please do not reply to this email.`
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escHtml(subject)}</title></head>`
    + `<body style="margin:0;padding:0;background:#f2f4f7;${font}">`
    + `<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;mso-hide:all">${escHtml(preview.slice(0, 160))}${'&nbsp;&zwnj;'.repeat(40)}</div>`
    + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f2f4f7"><tr><td align="center" style="padding:24px 12px">`
    + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:10px;overflow:hidden;border:1px solid #e4e7ec">`
    + `<tr><td style="background:${k.color};padding:14px 24px;${font}">`
    + `<span style="font-size:12px;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:#ffffff">${escHtml(k.label)}</span>`
    + `<span style="float:right;font-size:12px;color:#ffffff;opacity:.85">Digital Loop</span></td></tr>`
    + `<tr><td style="padding:24px 24px 8px;${font}"><h1 style="margin:0 0 18px;font-size:20px;line-height:1.35;font-weight:600;color:#101828">${escHtml(k.title)}</h1>${body}</td></tr>`
    + `<tr><td style="padding:14px 24px 20px;border-top:1px solid #eaecf0;font-size:12px;line-height:1.5;color:#667085;${font}">${footer}</td></tr>`
    + `</table></td></tr></table></body></html>`
  const plain = `${String(text).replace(/\n*(Checked by the Digital Loop server|Sent by Digital Loop)\.?\s*$/i, '').trim()}\n\n—\n${footer.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')}`
  return { html, text: plain }
}

/** For tests and the preview: the HTML and plain text an email would have. */
export const renderEmail = ({ subject, text, place = '' }) => render(String(subject ?? ''), String(text ?? ''), place)

/** Connection and login failures: nothing can be sent until they are fixed. */
const SERVER_DOWN = new Set(['ECONNECTION', 'ETIMEDOUT', 'ESOCKET', 'EDNS', 'EAUTH', 'ETLS', 'ECONNREFUSED'])

function log(via, subject, sent, refused) {
  const no = Object.entries(refused)
  const head = `   ✉  ${via}  "${subject.slice(0, 80)}"  sent ${sent.length}`
  console.log(no.length ? `${head} · refused ${no.length}: ${no.map(([e, why]) => `${e} (${why})`).join(', ')}` : head)
}

/**
 * Send one email for a foundry's line, to each address separately (nobody sees
 * who else was told). `to` is a list of addresses; `text` is plain text.
 */
export async function sendMail({ foundry, line, to, subject, text }) {
  const title = String(subject ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, 200)
  const body = String(text ?? '').slice(0, 10_000)

  if (!smtpConfigured()) {
    try {
      const reply = await sendThroughSandman({ foundry, line, to, subject: title, text: body })
      const sent = Array.isArray(reply.sent) ? reply.sent : []
      const refused = reply.refused && typeof reply.refused === 'object' ? reply.refused : {}
      log('SandMan', title, sent, refused)
      return { sent, refused, via: 'SandMan' }
    } catch (error) {
      console.error(`   ✉  SandMan  "${title.slice(0, 80)}"  not sent: ${error.message}`)
      throw error
    }
  }

  const list = [...new Set((Array.isArray(to) ? to : []).map(e => String(e ?? '').trim().toLowerCase()).filter(Boolean))]
  const sent = []
  const refused = {}
  const allowed = await allowedRecipients(foundry, line)

  for (const email of list.slice(MAX_TO)) refused[email] = `more than ${MAX_TO} addresses`
  let down = null
  const look = render(title, body, await placeOf(foundry, line))
  for (const email of list.slice(0, MAX_TO)) {
    if (!EMAIL.test(email) || email.length > 255) { refused[email] = 'not an email address'; continue }
    if (!allowed.has(email)) { refused[email] = "not in this line's Digital Loop setup"; continue }
    if (down) { refused[email] = `the mail server could not be used: ${down}`; continue }
    if (!allowance(String(foundry))) { refused[email] = 'hourly email limit reached'; continue }
    try {
      await transporter().sendMail({ from: config.smtp.from, to: email, subject: title, ...look })
      sent.push(email)
    } catch (error) {
      const why = String(error?.response || error?.message || error).replace(/\s+/g, ' ').slice(0, 200)
      if (SERVER_DOWN.has(error?.code)) down = why
      refused[email] = `the mail server did not accept it: ${why}`
    }
  }

  log('Digital Loop', title, sent, refused)
  if (!sent.length && down) throw unavailable('mail_unavailable', `The mail server could not be used: ${down}`)
  return { sent, refused, via: 'Digital Loop' }
}

/** How email leaves now, for Administration's Test email card. Never the password. */
export const mailStatus = () => smtpConfigured()
  ? { via: 'Digital Loop', from: config.smtp.from, server: `${config.smtp.host}:${config.smtp.port}`, verifyTls: config.smtp.verifyTls }
  : { via: 'SandMan', from: null, server: null, verifyTls: true }

/**
 * Administration › Test email: one fixed email to one address, to prove the
 * mail account works. Any address, not only the line's setup — so the text is
 * built here, never taken from the caller, and the route lets only someone
 * with "Sent emails" send it, a few times a minute. Never throws: what
 * happened, including why it was refused, is the answer.
 */
export async function sendTestMail({ foundry, line, to, by }) {
  const email = String(to ?? '').trim().toLowerCase()
  const status = mailStatus()
  const subject = 'Digital Loop test email'
  const text = [
    'Email from Digital Loop is working. Alert, ticket and maintenance emails for this line will reach this address.',
    '',
    `Sent from    : ${status.from || 'SandMan'}`,
    `Requested by : ${String(by || 'Administration').slice(0, 120)}`,
    `Time         : ${new Date().toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })}`,
  ].join('\n')
  if (!EMAIL.test(email) || email.length > 255) return { sent: [], refused: { [email]: 'not an email address' }, via: status.via }

  if (!smtpConfigured()) {
    try {
      const reply = await sendThroughSandman({ foundry, line, to: [email], subject, text })
      const sent = Array.isArray(reply.sent) ? reply.sent : []
      const refused = reply.refused && typeof reply.refused === 'object' ? reply.refused : {}
      log('SandMan', subject, sent, refused)
      return { sent, refused, via: 'SandMan' }
    } catch (error) {
      log('SandMan', subject, [], { [email]: error.message })
      return { sent: [], refused: { [email]: error.message }, via: 'SandMan' }
    }
  }

  if (!allowance(String(foundry))) return { sent: [], refused: { [email]: 'hourly email limit reached' }, via: status.via }
  try {
    await transporter().sendMail({ from: config.smtp.from, to: email, subject, ...render(subject, text, await placeOf(foundry, line)) })
    log('Digital Loop', subject, [email], {})
    return { sent: [email], refused: {}, via: status.via }
  } catch (error) {
    let why = `the mail server did not accept it: ${String(error?.response || error?.message || error).replace(/\s+/g, ' ').slice(0, 200)}`
    // A refused login: say which password this running server used, as a length and a short check code
    // (the start of its SHA-256), so it can be compared with the one that works without showing either.
    if (error?.code === 'EAUTH' || /^535\b/.test(String(error?.response || ''))) {
      const pass = config.smtp.password
      const code = createHash('sha256').update(pass).digest('hex').slice(0, 8)
      why += `. This server used ${config.smtp.host}:${config.smtp.port}, user ${config.smtp.user}, password of ${pass.length} characters, check code ${code}`
    }
    log('Digital Loop', subject, [], { [email]: why })
    return { sent: [], refused: { [email]: why }, via: status.via }
  }
}

/** For tests: a transport of their own, and back to the real one with null. */
export function useTransportForTests(t) { transport = t; hourly.clear() }
