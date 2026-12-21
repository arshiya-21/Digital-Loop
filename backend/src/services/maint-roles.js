import { forbidden } from '../utils/errors.js'
import { readIn } from './maint-store.js'

/**
 * MAINTENANCE ROLES — what each person may change, checked by the server.
 *
 * The module (sandman/orbix/mnt.html) decides in the page who may release,
 * approve, close or update stock (its `can()`), and hides the buttons for
 * everyone else. That only holds people who use the page as it is. These are
 * the same rules, applied to every write that reaches the server, so nobody
 * can skip a step by calling the API: close a work order nobody approved,
 * hand themselves a role, or start a job assigned to someone else.
 *
 * A person's role is found exactly as the page finds it:
 *   1. Master Data › Users (the shared inventory's `users`), matched by name;
 *   2. otherwise the module's own role record (`roles/<user id>`);
 *   3. otherwise a Digital Loop administrator acts as Maintenance Manager.
 * What a role may do is the role master (`roleCfg` in the shared inventory)
 * when there is one, else the module's four built-in roles.
 *
 * The stock check (maint-stock.js) is the system, not a person: it writes
 * through the store directly and is not held to these rules.
 */

/** The module's built-in roles (ORBIX's RM_DEF): what each may do. */
/**
 * The module's screens a role can be given (ORBIX's RM_MODS), and Master Data
 * ('masters'). ORBIX's role master (legacy.html's roleCfg) opens Users & alerts
 * with its 'admin' page; here that is 'users'.
 */
export const MODS = ['dash', 'eq', 'plans', 'wos', 'stock', 'io', 'users', 'masters']
export const DEFAULT_ROLES = [
  { id: 'planner', name: 'Planner', mods: ['dash', 'eq', 'plans', 'wos', 'stock', 'io'], acts: ['eq', 'stage0', 'meter'] },
  { id: 'store', name: 'Store', mods: ['dash', 'wos', 'stock', 'io'], acts: ['stage1', 'stock'] },
  { id: 'manager', name: 'Maint. Manager', mods: MODS, acts: ['eq', 'stage0', 'stock', 'approve', 'assign', 'close', 'meter', 'admin'] },
  { id: 'tech', name: 'Technician', mods: ['dash', 'eq', 'wos'], acts: ['work', 'meter'] },
]
/** The module's role ids and the names ORBIX Master Data gives the same roles. */
export const ALIAS = { planner: 'Maintenance Engineer', store: 'Store Manager', manager: 'Maintenance Manager', tech: 'Technician' }

export function roleList(inventory) {
  return Array.isArray(inventory?.roleCfg) && inventory.roleCfg.length
    ? inventory.roleCfg.map(r => ({ id: String(r.name), mods: Array.isArray(r.mods) ? r.mods : [], acts: Array.isArray(r.acts) ? r.acts : [] }))
    : DEFAULT_ROLES
}

export function roleDef(list, id) {
  if (!id) return null
  return list.find(r => r.id === id) || list.find(r => r.id === ALIAS[id]) || null
}

/**
 * This person's role in the loop's maintenance, and what it lets them do.
 * `runner` is the database or the write's transaction.
 */
export async function whoIs(runner, loopId, user) {
  const inventory = await readIn(runner, loopId, 'kv', 'orbix-mnt-v2')
  const list = roleList(inventory)
  let role = ''
  const listed = (Array.isArray(inventory?.users) ? inventory.users : [])
    .find(u => u && u.name === user.name && u.active !== false)
  if (listed && roleDef(list, listed.role)) role = roleDef(list, listed.role).id
  if (!role) {
    const own = await readIn(runner, loopId, 'roles', user.id)
    if (own?.role) role = roleDef(list, own.role)?.id || String(own.role)
  }
  if (!role && user.role === 'admin') role = roleDef(list, 'manager')?.id || 'manager'
  const def = roleDef(list, role)
  const acts = new Set(def?.acts || [])
  // The screens they may open, as the page decides (roleMod): every one with no role (to look) or as "Admin".
  const own = new Set(def?.mods || [])
  if (own.has('admin')) own.add('users')
  // A Digital Loop administrator owns the loop: they always reach users and roles.
  if (user.role === 'admin') own.add('users')
  const mods = !def || def.id === 'Admin' ? [...MODS] : MODS.filter(m => own.has(m))
  return { role, acts, mods, admin: user.role === 'admin', inventory }
}

/**
 * The people of the loop's maintenance (active Master Data users): name, role,
 * and whether they lead (approve or close work orders) or are the store —
 * what Tickets needs to know who may act on which ticket.
 */
export function people(inventory) {
  const list = roleList(inventory)
  return (Array.isArray(inventory?.users) ? inventory.users : [])
    .filter(u => u && u.active !== false && String(u.name || '').trim())
    .map(u => {
      const def = roleDef(list, u.role)
      const acts = new Set(def?.acts || [])
      return {
        name: String(u.name).trim(),
        role: def?.id || String(u.role || ''),
        label: def?.name || ALIAS[def?.id] || String(u.role || ''),
        lead: def?.id === 'Admin' || acts.has('approve') || acts.has('close'),
        store: !acts.has('approve') && (acts.has('stage1') || acts.has('stock')) && !acts.has('work'),
      }
    })
}

/** Whether this person may manage users and roles. A Digital Loop administrator always may. */
export const mayManage = who => who.admin || who.acts.has('admin')

const any = (who, ...acts) => acts.some(a => who.acts.has(a))
const refuse = message => { throw forbidden(message) }
const OTHER_ROLE = 'This step is for another role in Maintenance.'

/** Whether a work order is assigned to this person (lead technician or crew). */
const assigned = (w, userId) => !!w && (w.techId === userId || (Array.isArray(w.crew) && w.crew.includes(userId)))

/** Only a technician: may work on their own jobs and nothing else. */
const techOnly = who => who.acts.has('work') && !any(who, 'eq', 'stage0', 'stage1', 'stock', 'approve', 'assign', 'close', 'admin')

/** Which spare-part lines changed their material-check status. */
function sparesStatusChanged(before, after) {
  const a = Array.isArray(before?.spares) ? before.spares : []
  const b = Array.isArray(after?.spares) ? after.spares : []
  const n = Math.min(a.length, b.length)
  for (let i = 0; i < n; i++) if ((a[i]?.st || '') !== (b[i]?.st || '')) return true
  return b.slice(n).some(sp => sp && sp.st && sp.st !== '')
}

/**
 * A work order's move from one stage to another, and who may make it — the
 * page's own buttons (A.stage, approveWO, rejectWO, skipWO, sendBack, closeWO
 * and the material check). 0 Planned · 1 Material check · 2 Approval ·
 * 3 Assigned · 4 In progress · 5 Closure review · 6 Closed · -1 Cancelled.
 */
function checkStage(who, userId, before, after) {
  const from = before.stage, to = after.stage
  if (from === to) return
  if (!Number.isInteger(to)) refuse('A work order needs a stage.')
  if (from >= 6 || from < 0) refuse('A closed or cancelled work order cannot be reopened.')
  // Rejected at Approval, or skipped / cancelled before work starts.
  if (to < 0) return (any(who, 'approve') && from <= 3) || refuse(from > 3 ? 'A job already started cannot be cancelled.' : OTHER_ROLE)
  if (from === 0 && to === 1) return any(who, 'stage0') || refuse(OTHER_ROLE)
  // Straight to Approval only without parts: parts go through the material check.
  if (from === 0 && to === 2) {
    if (hasParts(after)) refuse('This job needs parts: send it to the store for a material check.')
    return any(who, 'stage0') || refuse(OTHER_ROLE)
  }
  // Material check → Approval is made by the stock check alone, once every part is reserved or resolved.
  if (from === 1 && to === 2) refuse('A work order moves to Approval by itself when all its parts are reserved.')
  // Back to Material check when the store no longer holds the parts.
  if (from >= 2 && from <= 3 && to === 1) return any(who, 'stage1', 'stock') || refuse(OTHER_ROLE)
  if (from === 2 && to === 3) return any(who, 'approve') || refuse(OTHER_ROLE)
  if ((from === 3 && to === 4) || (from === 4 && to === 5)) {
    return (who.acts.has('work') && assigned(before, userId)) || refuse('Only the technician this job is assigned to can start or submit it.')
  }
  if (from === 5 && (to === 6 || to === 4)) return any(who, 'close') || refuse(OTHER_ROLE)
  refuse(`A work order cannot move from stage ${from} to stage ${to}.`)
}

const hasParts = w => Array.isArray(w?.spares) && w.spares.length > 0
const untouchedParts = w => (w.spares || []).every(sp => !sp?.st)

/**
 * A PM work order with parts that any open page sends to the store on its
 * own (ORBIX's generate(), 17 Dec): only the stage and a log line change.
 */
function autoRelease(before, after) {
  if (before.kind !== 'PM' || before.stage !== 0 || after.stage !== 1 || !hasParts(before)) return false
  const { stage: s0, log: l0, ...rest0 } = before
  const { stage: s1, log: l1, ...rest1 } = after
  const log0 = Array.isArray(l0) ? l0 : [], log1 = Array.isArray(l1) ? l1 : []
  return same(rest0, rest1) && log1.length === log0.length + 1 && same(log0, log1.slice(0, log0.length))
}

function checkWorkOrder(who, user, id, before, after) {
  if (after === null) return any(who, 'approve', 'admin') || refuse('Deleting work orders needs Maintenance Manager.')
  if (!before) {
    // New ones start at Planned: raised by hand, or made from a PM plan when it falls due (any open page does that).
    // A PM one with parts starts at Material check, with its parts not yet checked.
    const pm = String(id).startsWith('pm_') && after.kind === 'PM'
    const start = pm && hasParts(after) ? [0, 1] : [0]
    if (!start.includes(after.stage)) refuse('A new work order starts at Planned.')
    if (after.stage === 1 && !untouchedParts(after)) refuse('Material check is for the store.')
    if (who.role || pm) return
    return refuse(OTHER_ROLE)
  }
  if (autoRelease(before, after)) return
  if (!who.role) refuse('You have view-only access to Maintenance.')
  if (techOnly(who) && !assigned(before, user.id)) refuse('Technicians can only change jobs assigned to them.')
  checkStage(who, user.id, before, after)
  if (sparesStatusChanged(before, after) && !any(who, 'stage1', 'stock')) refuse('Material check is for the store.')
  // Reassigning a technician.
  if (before.stage === 3 && after.stage === 3 && (before.techId !== after.techId || before.tech !== after.tech) && !any(who, 'assign', 'approve')) {
    refuse(OTHER_ROLE)
  }
}

/** Fields of the shared inventory that decide who may do what, or who gets emailed. */
const PEOPLE_FIELDS = ['roleCfg', 'users', 'events']
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

/**
 * Throws (403) unless this person may make this change. `before` is the
 * document as stored (null when new), `after` what they send (null to delete).
 */
export function checkWrite(who, user, c, id, before, after) {
  switch (c) {
    case 'members':
      return id === user.id || mayManage(who) || refuse('Changing users and roles needs "Manage users and roles" in Maintenance.')
    case 'roles':
      return mayManage(who) || refuse('Changing users and roles needs "Manage users and roles" in Maintenance.')
    case 'settings':
      if (id === 'roles') return mayManage(who) || refuse('Changing users and roles needs "Manage users and roles" in Maintenance.')
      if (id === 'matcheck') return any(who, 'stock', 'stage1', 'admin') || refuse('The stock check is set by the store.')
      return who.role ? undefined : refuse('You have view-only access to Maintenance.')
    case 'kv':
      if (id === 'orbix-matcheck') return
      if (PEOPLE_FIELDS.some(k => !same(before?.[k], after?.[k])) && !mayManage(who)) {
        refuse('Master Data users, roles and email alerts need "Manage users and roles" in Maintenance.')
      }
      return who.role ? undefined : refuse('You have view-only access to Maintenance.')
    case 'stock':
      return any(who, 'stock', 'stage1') || refuse('Store stock is updated by the store.')
    case 'equipment':
      if (after === null) return any(who, 'eq') || refuse(OTHER_ROLE)
      return any(who, 'eq', 'meter', 'close') || refuse(OTHER_ROLE)
    case 'plans':
      if (after === null) return any(who, 'eq') || refuse(OTHER_ROLE)
      return any(who, 'eq', 'approve', 'close') || refuse(OTHER_ROLE)
    case 'wos':
      return checkWorkOrder(who, user, id, before, after)
    default:
      return refuse(OTHER_ROLE)
  }
}
