import { randomBytes } from 'node:crypto'
import { createRouter } from '../utils/router.js'
import { loopToView } from '../utils/loop-access.js'
import { rawReply } from '../utils/respond.js'
import { badRequest, forbidden, notFound } from '../utils/errors.js'
import { db, transaction } from '../config/db.js'
import {
  COLLECTIONS, KV_KEYS, MAX_BYTES, validId,
  changes, readDoc, readAll, readIn, bumpHead, putIn, writeDoc, saveFile, readFile, machineSummary,
} from '../services/maint-store.js'
import { whoIs, mayManage, checkWrite, people } from '../services/maint-roles.js'
import { runStockCheck, stockCheckSoon } from '../services/maint-stock.js'
import { runPmCheck, pmCheckSoon } from '../services/maint-pm.js'
import { sendMaintMail } from '../services/maint-mail.js'
import { foundryUsers } from '../services/sandman.js'

/**
 * MAINTENANCE — the store behind ORBIX's Maintenance module (sandman/orbix/mnt.html).
 *
 *   GET    /:loop/me                  who is asking, and what the module may let them do
 *   GET    /:loop/machine/:blk        one machine of the drawing: its open work orders, next PM, last job
 *                                      (the studio's PLC Tag Monitor and machine panel); null when not registered
 *   GET    /:loop/docs?since=<rev>    every document changed after rev (all on 0)
 *   PUT    /:loop/docs/:c/:id         write one document  { data }
 *   DELETE /:loop/docs/:c/:id         delete one document
 *   POST   /:loop/files               upload a picture or file: its bytes, the type as Content-Type,
 *                                      the name in X-File-Name (URI-encoded)
 *   GET    /:loop/files/:id           read it back
 *   POST   /:loop/mail                send one of the module's emails through SandMan
 *   POST   /:loop/stock-check         run the stock check now  { src }  → the run record
 *   POST   /:loop/pm-check            raise the PM work orders due now  → { raised, released }
 *
 * Who may open it: anyone who may view the loop and has "Maintenance" in
 * SandMan › User access › Digital Loop (an administrator always; a SandMan
 * that sends no list at all allows it, as it does every publish button). What
 * each person may then do — release, approve, close, update stock — is the
 * module's own role system, kept in these documents, and every write is held
 * to it here as well as in the page (services/maint-roles.js). The stock check
 * runs here too (services/maint-stock.js): on a timer, shortly after any save
 * that can change it, and when the page asks.
 */
export const maint = createRouter()

const mayUse = user => user.role === 'admin' || !Array.isArray(user.buttons) || user.buttons.includes('maintenance')

async function scope(user, loopId) {
  const loop = await loopToView(user, loopId)
  if (!mayUse(user)) throw forbidden('Maintenance needs "Maintenance" in your SandMan user access.')
  return loop
}

function target(params) {
  const { c, id } = params
  if (!COLLECTIONS[c]) throw badRequest('bad_collection', `Unknown maintenance collection "${c}".`)
  if (!validId(id)) throw badRequest('bad_id', 'That document name is not allowed.')
  if (c === 'kv' && !KV_KEYS.includes(id)) throw badRequest('bad_key', `Unknown maintenance store key "${id}".`)
  return { c, id }
}

/** The role rules, checked inside the write's transaction against the document as it is now. */
const guard = (loop, user, c, id, data) => async (before, tx) => {
  checkWrite(await whoIs(tx, loop.id, user), user, c, id, before, data)
  // Equipment goes only once nothing refers to it (the page's delEq says the same).
  if (c === 'equipment' && data === null && before) {
    const [plans, wos] = await Promise.all([readAll(tx, loop.id, 'plans'), readAll(tx, loop.id, 'wos')])
    if (Object.values(plans).some(p => p?.eqId === id)) throw forbidden("Delete this equipment's PM plans first.")
    if (Object.values(wos).some(w => w?.eqId === id && w.stage >= 0 && w.stage < 6)) throw forbidden("Close or cancel this equipment's open work orders first.")
  }
}

/** Saves after which the stock check may have something new to do. */
/** A save that can bring a PM plan due: the plan itself, or a machine's running hours. */
const touchesPlans = c => c === 'plans' || c === 'equipment'
const touchesStock = (c, id) => c === 'wos' || c === 'stock' || c === 'plans' || (c === 'kv' && id === 'orbix-mnt-v2')

/**
 * Role & Access lists everyone of the foundry in SandMan, not only those who
 * have opened Maintenance. The list is taken from SandMan ONCE per loop: each
 * user is saved as a member of the loop's module (with SandMan's name) and
 * `settings/sandman-users` records when. After that SandMan is asked again
 * only when someone who hands out roles presses "Refresh from SandMan" (users
 * added or renamed in SandMan). Roles stay Digital Loop's own. A first fetch
 * that fails is retried at most every 5 minutes, and the list stays as it was.
 */
const RETRY_MS = 5 * 60_000
/** SandMan's list is taken again by itself once the saved one is this old: nobody has to press Refresh. */
const FRESH_MS = 10 * 60_000
const failedAt = new Map() // loop id -> { at, error }
const SM_DOC = 'sandman-users'

async function takeSandmanPeople(loop, user) {
  const answer = await foundryUsers({ foundry: user.foundry.id, line: loop.line_id })
  const list = Array.isArray(answer?.users) ? answer.users : null
  if (!list) throw new Error('SandMan did not send a user list.')
  let count = 0, added = 0
  for (const u of list) {
    const id = String(u?.id ?? '').trim()
    const name = String(u?.name ?? '').trim() || id
    if (!id || u?.enabled === false || !validId(id)) continue
    count++
    // What SandMan's User Management shows for them; roles are not part of it.
    const card = { name, from: 'sandman' }
    for (const [k, max] of [['email', 200], ['designation', 120], ['department', 120], ['contact', 40]]) {
      const v = String(u?.[k] ?? '').trim().slice(0, max)
      if (v) card[k] = v
    }
    const member = await readDoc(loop.id, 'members', id)
    const next = { ...(member || {}), ...card, at: member?.at || new Date().toISOString() }
    if (member && JSON.stringify(member) === JSON.stringify(next)) continue
    await writeDoc(loop.id, 'members', id, next, user.id)
    if (!member) added++
  }
  const listed = await intoMasterUsers(loop.id, list, user.id)
  const record = { at: new Date().toISOString(), count, added, listed }
  await writeDoc(loop.id, 'settings', SM_DOC, record, user.id)
  failedAt.delete(loop.id)
  return record
}

/**
 * The same people in ORBIX's own users list (Master Data › People and email
 * alerts: the shared inventory's `users`), which Maintenance roles, Tickets and
 * the stock-check emails read, matched by name. A SandMan user not listed yet
 * is added, active, with no role (a manager gives it); one already listed under
 * the same name is linked (`sm`, their SandMan username) and keeps role and
 * settings; name, designation and department follow SandMan, and its email
 * only fills one Digital Loop does not have (the email saved here is the one
 * Digital Loop sends to); a user
 * disabled in SandMan is made inactive (never removed). Returns how many are
 * listed from SandMan.
 */
async function intoMasterUsers(loopId, list, by) {
  return transaction(async tx => {
    let inv = await readIn(tx, loopId, 'kv', 'orbix-mnt-v2')
    if (!inv || typeof inv !== 'object') {
      // As the page's newInventory(): any stock the loop already has comes along.
      const stock = await readAll(tx, loopId, 'stock')
      inv = {
        mats: Object.entries(stock).map(([k, s]) => ({ code: String(s?.sap || k), name: s?.name || String(s?.sap || k), unit: s?.unit || 'Nos', cat: '', spec: '', min: 0, max: 0, reo: 0, crit: 'Medium', loc: '', sup: '', cost: 0, sap: { stock: Math.max(0, +s?.onHand || 0), blocked: 0, wh2: 0 } })),
        SAPX: [], prq: [], users: [], log: [],
        events: [
          { k: 'ready', name: 'All materials available', on: true, to: ['manager'], mails: [] },
          { k: 'short', name: 'Material shortage', on: true, to: ['store', 'manager'], mails: [] },
        ],
      }
    }
    const users = Array.isArray(inv.users) ? inv.users.slice() : []
    const before = JSON.stringify(users)
    const key = s => String(s || '').trim().toLowerCase()
    let listed = 0
    for (const u of list) {
      const id = String(u?.id ?? '').trim()
      if (!id || !validId(id)) continue
      const name = String(u?.name ?? '').trim() || id
      const on = u?.enabled !== false
      let row = users.find(x => x && x.sm === id) || users.find(x => x && !x.sm && key(x.name) === key(name))
      if (!row) {
        if (!on) continue
        row = { name, email: '', role: '', active: true }
        users.push(row)
      }
      const i = users.indexOf(row)
      const next = { ...row, sm: id, name }
      // SandMan's fields under the names ORBIX's Users page shows (Department is dept, Phone is phone).
      // The role is never taken from SandMan: it is chosen here, in Digital Loop.
      for (const [from, to] of [['email', 'email'], ['designation', 'designation'], ['department', 'dept'], ['contact', 'phone']]) {
        const v = String(u?.[from] ?? '').trim()
        // The email Digital Loop sends to is the one saved here: SandMan's only fills an empty one.
        if (to === 'email' && String(next.email ?? '').trim()) continue
        if (v) next[to] = v.slice(0, 200)
      }
      delete next.department
      if (!on && next.active !== false) { next.active = false; next.smOff = true }
      if (on && next.smOff) { next.active = true; delete next.smOff }
      users[i] = next
      if (on) listed++
    }
    if (JSON.stringify(users) !== before) {
      const rev = await bumpHead(tx, loopId)
      await putIn(tx, loopId, 'kv', 'orbix-mnt-v2', { ...inv, users }, by, rev)
    }
    return listed
  })
}

/** Where the list stands: taken from SandMan when this loop has none yet, and again once it is FRESH_MS old. */
async function sandmanPeople(loop, user, { refresh = false } = {}) {
  if (!refresh) {
    const saved = await readDoc(loop.id, 'settings', SM_DOC)
    const age = saved?.at ? Date.now() - Date.parse(saved.at) : Infinity
    if (saved && age < FRESH_MS) return { ...saved, error: null }
    const failed = failedAt.get(loop.id)
    if (saved && failed && Date.now() - failed.at < RETRY_MS) return { ...saved, error: failed.error }
    if (failed && Date.now() - failed.at < RETRY_MS) return { at: null, count: 0, added: 0, error: failed.error }
  }
  try {
    return { ...(await takeSandmanPeople(loop, user)), error: null }
  } catch (error) {
    failedAt.set(loop.id, { at: Date.now(), error: error.message })
    const saved = await readDoc(loop.id, 'settings', SM_DOC)
    return { ...(saved || { at: null, count: 0, added: 0 }), error: error.message }
  }
}

/** "Refresh from SandMan" on Role & Access: take the list again (users updated in SandMan). */
maint.post('/:loop/sandman-users', async ({ user, params }) => {
  const loop = await scope(user, params.loop)
  const who = await whoIs(db, loop.id, user)
  if (!mayManage(who)) throw forbidden('Changing users and roles needs "Manage users and roles" in Maintenance.')
  return { sandmanUsers: await sandmanPeople(loop, user, { refresh: true }) }
})

maint.get('/:loop/me', async ({ user, params }) => {
  const loop = await scope(user, params.loop)
  // Joining: the module lists people by these records, with the name SandMan gave them.
  const member = await readDoc(loop.id, 'members', user.id)
  if (!member || member.name !== user.name) {
    await writeDoc(loop.id, 'members', user.id, { ...(member || {}), at: member?.at || new Date().toISOString(), name: user.name }, user.id)
  }
  const who = await whoIs(db, loop.id, user)
  const sandman = mayManage(who) ? await sandmanPeople(loop, user) : null
  return {
    id: user.id,
    name: user.name,
    // A Digital Loop administrator is the module's owner: with no role yet, they act as Maintenance Manager.
    isOwner: user.role === 'admin',
    canEdit: mayManage(who),
    canWrite: true,
    role: who.role,
    acts: [...who.acts],
    // The module's screens this person's role opens (dash, eq, plans, wos, stock, io, users).
    mods: who.mods,
    // Master Data people (name, role, lead, store): Tickets signs people in from this list.
    people: people(who.inventory),
    // Role & Access: the foundry's users from SandMan (null when this person cannot hand out roles).
    sandmanUsers: sandman,
  }
})

maint.get('/:loop/machine/:blk', async ({ user, params, query }) => {
  const loop = await scope(user, params.loop)
  const blk = String(params.blk || '')
  if (!blk || blk.length > 80) throw badRequest('bad_block', 'That machine is not on the drawing.')
  const who = await whoIs(db, loop.id, user)
  return {
    // ?eq=<equipment id>: the machine by its Maintenance record (Maintenance › Equipment); otherwise by drawing block / tag.
    machine: await machineSummary(loop.id, blk, String(query.tag || '').slice(0, 80) || null, { withId: true, eqId: query.eq ? String(query.eq).slice(0, 160) : null }),
    // What the person's role opens, so the studio offers only those buttons.
    mods: who.mods,
    acts: [...who.acts],
  }
})

maint.get('/:loop/docs', async ({ user, params, query }) => {
  const loop = await scope(user, params.loop)
  const since = Math.max(0, Number.parseInt(query.since, 10) || 0)
  return changes(loop.id, since)
})

maint.put('/:loop/docs/:c/:id', async ({ user, params, body }) => {
  const loop = await scope(user, params.loop)
  const { c, id } = target(params)
  const data = body?.data
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw badRequest('bad_data', 'A document must be an object.')
  const size = Buffer.byteLength(JSON.stringify(data))
  if (size > (MAX_BYTES[c] || MAX_BYTES.default)) throw badRequest('too_large', 'That record is too large to save.')
  // A person's own member record keeps the name SandMan gave them.
  if (c === 'members' && id === user.id) data.name = user.name
  // { rev }, or { rev, data } when the server changed it (a work order renumbered).
  const result = await writeDoc(loop.id, c, id, data, user.id, guard(loop, user, c, id, data))
  if (touchesStock(c, id)) stockCheckSoon(loop.id)
  if (touchesPlans(c)) pmCheckSoon(loop.id)
  return result
})

maint.delete('/:loop/docs/:c/:id', async ({ user, params }) => {
  const loop = await scope(user, params.loop)
  const { c, id } = target(params)
  const result = await writeDoc(loop.id, c, id, null, user.id, guard(loop, user, c, id, null))
  if (touchesStock(c, id)) stockCheckSoon(loop.id)
  return result
})

/**
 * The stock check, now. The page asks for this wherever ORBIX ran its own
 * (a work order sent to the store, stock received, "Check now"), and shows
 * the record it returns. Anyone who may open Maintenance may ask: the check
 * is the system's rule, not a person's decision.
 */
const SOURCES = new Set(['change', 'raised', 'store', 'stock', 'received', 'scheduled', 'manual'])
/**
 * Raise the PM work orders due now (services/maint-pm.js), then reserve their
 * parts. The page asks for this wherever ORBIX ran its own generate(): a plan
 * saved, approved or resumed, running hours entered, a work order closed.
 */
maint.post('/:loop/pm-check', async ({ user, params }) => {
  const loop = await scope(user, params.loop)
  return (await runPmCheck(loop.id)) || { raised: [], released: [] }
})

maint.post('/:loop/stock-check', async ({ user, params, body }) => {
  const loop = await scope(user, params.loop)
  const src = SOURCES.has(body?.src) ? body.src : 'change'
  return { mat: await runStockCheck(loop.id, src) }
})

/**
 * What may be uploaded: pictures, PDF, text and CSV, and Word / Excel reports.
 * Pictures and PDFs are shown in the page; the rest are only ever downloaded.
 */
const FILE_TYPES = /^(image\/(png|jpeg|gif|webp)|application\/pdf|text\/(plain|csv)|application\/(msword|vnd\.ms-excel|vnd\.openxmlformats-officedocument\.(wordprocessingml\.document|spreadsheetml\.sheet)))$/
/** As SOP files (25 MB); the body parser for this path in app.js has the same limit. */
export const FILE_BYTES = 25 * 1024 * 1024

maint.post('/:loop/files', async ({ user, params, req }) => {
  const loop = await scope(user, params.loop)
  const type = String(req.get('content-type') || '').split(';')[0].trim().toLowerCase()
  if (!FILE_TYPES.test(type)) throw badRequest('bad_type', 'Pictures (PNG, JPEG, GIF, WebP), PDF, text, CSV, Word and Excel files only.')
  const bytes = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0)
  if (!bytes.length) throw badRequest('empty', 'The file is empty.')
  if (bytes.length > FILE_BYTES) throw badRequest('too_large', 'Files up to 25 MB.')
  let name = ''
  try { name = decodeURIComponent(String(req.get('x-file-name') || '')) } catch { name = '' }
  const id = 'f' + randomBytes(10).toString('hex')
  await saveFile(loop.id, { id, name: name.replace(/[\u0000-\u001f]/g, '').slice(0, 255) || null, contentType: type, body: bytes }, user.id)
  return { id, contentType: type, sizeBytes: bytes.length }
})

maint.get('/:loop/files/:id', async ({ user, params }) => {
  const loop = await scope(user, params.loop)
  if (!/^f[0-9a-f]{20}$/.test(params.id)) throw notFound('No such file.')
  const file = await readFile(loop.id, params.id)
  if (!file) throw notFound('No such file.')
  return rawReply(200, {
    'content-type': file.content_type,
    'cache-control': 'private, max-age=86400',
    /*
     * Never run as a page of this site, whatever is in it. A PDF is shown in
     * the module's preview (a frame of this site): the browser's PDF viewer
     * refuses a sandboxed document, so it gets no sandbox, but no scripts,
     * styles or anything else either.
     */
    'content-security-policy': file.content_type === 'application/pdf'
      ? "default-src 'none'; frame-ancestors 'self'"
      : "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    'content-disposition': `${/^(image\/|application\/pdf$)/.test(file.content_type) ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(file.name || params.id)}`,
    'x-content-type-options': 'nosniff',
  }, file.body)
})

/** One of the module's emails (rescheduling, NPD plans and the like), through SandMan. */
maint.post('/:loop/mail', async ({ user, params, body }) => {
  const loop = await scope(user, params.loop)
  try {
    return await sendMaintMail(loop, { event: body?.event, to: body?.to, subject: body?.subject, body: body?.body, wo: body?.wo })
  } catch (error) {
    if (error.code) throw badRequest(error.code, error.message)
    throw error
  }
})
