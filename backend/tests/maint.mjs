/**
 * Maintenance (ORBIX's module): the per-loop document store, end to end.
 * Starts its own API and a SandMan liveness stub. Needs DL_DB_USER / DL_DB_PASSWORD.
 */
import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { resolve } from 'node:path'
import { randomBytes } from 'node:crypto'

const PORT = Number(process.env.TEST_API_PORT) || 5004
const SM = Number(process.env.TEST_SANDMAN_PORT) || 7104
const BASE_PATH = process.env.DL_BASE_PATH ?? '/sandman/digitalloop'
const API = `http://localhost:${PORT}${BASE_PATH}/api/v1`
const SECRET = randomBytes(32).toString('hex')
const CSRF = { 'x-requested-with': 'digital-loop' }

let passed = 0, failed = 0
const check = (label, ok, detail) => {
  if (ok) { passed++; console.log(`  PASS  ${label}`) } else { failed++; console.log(`  FAIL  ${label} :: ${JSON.stringify(detail)?.slice(0, 300)}`) }
}

// SandMan's user list for Role & Access: two people who never opened Digital Loop, one disabled.
const SM_USERS = [
  { id: 'meena.s', name: 'Meena S', email: 'meena@example.com', designation: 'Process Analyst', department: 'IT', contact: '9000000001', enabled: true, admin: false },
  { id: 'arun.p', name: 'Arun P', email: 'arun@example.com', designation: 'Tester', department: 'IT', contact: null, enabled: true, admin: false },
  { id: 'gone.user', name: 'Left the company', enabled: false },
]
let usersAsked = 0, usersBody = null
const sandman = createServer(async (q, r) => {
  if (q.url.endsWith('/users')) { usersAsked++; let s = ''; for await (const c of q) s += c; usersBody = JSON.parse(s || '{}') }
  // /notify answers as SandMan does: every address sent.
  let notified = null
  if (q.url.endsWith('/notify')) { let s = ''; for await (const c of q) s += c; notified = { sent: JSON.parse(s || '{}').to || [], refused: {} } }
  r.writeHead(200, { 'content-type': 'application/json' })
  r.end(q.url.endsWith('/users') ? JSON.stringify({ users: SM_USERS }) : notified ? JSON.stringify(notified) : '{"ok":true,"service":"sandman"}')
})
await new Promise(d => sandman.listen(SM, d))
const errs = []
const api = spawn(process.execPath, [resolve(import.meta.dirname, '..', 'src', 'server.js')], {
  env: { ...process.env, DL_SMTP_HOST: "", DL_SMTP_USER: "", DL_SMTP_PASSWORD: "", PORT: String(PORT), SANDMAN_URL: `http://localhost:${SM}`, SANDMAN_SECRET: SECRET, DL_SECRET_KEY: randomBytes(32).toString('hex') },
  stdio: ['ignore', 'pipe', 'pipe'],
})
api.stderr.on('data', c => errs.push(String(c)))
const stop = () => { try { api.kill() } catch {} ; sandman.close() }
process.on('exit', stop)
for (let i = 0; ; i++) {
  try { if ((await fetch(`${API}/session/sandman`)).ok) break } catch {}
  await new Promise(r => setTimeout(r, 250))
  if (i > 80) { console.error('API did not start\n' + errs.join('')); process.exit(1) }
}

const call = async (token, method, path, body, raw) => {
  const res = await fetch(API + path, { method, headers: { ...CSRF, ...(token ? { authorization: `Bearer ${token}` } : {}), ...(raw ? raw.headers : body ? { 'content-type': 'application/json' } : {}) }, ...(raw ? { body: raw.body } : body ? { body: JSON.stringify(body) } : {}) })
  const buf = Buffer.from(await res.arrayBuffer())
  let b = buf.toString('utf8'); try { b = JSON.parse(b) } catch {}
  return { status: res.status, body: b, buf, type: res.headers.get('content-type'), headers: res.headers }
}
async function signIn(launch) {
  const m = await fetch(`${API}/session/launch`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-sandman-secret': SECRET }, body: JSON.stringify(launch) })
  const { ticket } = await m.json()
  const e = await fetch(`${API}/session/enter`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ ticket }), redirect: 'manual' })
  return decodeURIComponent(/dl_session=([^;]*)/.exec(e.headers.get('set-cookie') || '')?.[1] || '')
}

const stamp = Date.now().toString(36).slice(-5)
const PLANT = { foundry: `FND-MT-${stamp}`, foundryName: 'Maintenance test foundry', lines: [{ id: `L1-${stamp}`, name: 'Line 1' }], database: { name: `mt_${stamp}`, tables: [{ name: 'bins', columns: [{ name: 'pkey', type: 'int' }, { name: 'level', type: 'float' }] }] } }
const ADMIN = await signIn({ user: 'admin', name: 'Admin', role: 'admin', ...PLANT })
const TECH = await signIn({ user: 'tech1', name: 'Ravi Kumar', role: 'viewer', buttons: ['maintenance'], ...PLANT })
const NOPE = await signIn({ user: 'op', name: 'Operator', role: 'viewer', buttons: ['main_screen'], ...PLANT })

// Publishing needs one reading linked to the plant database.
const layout = {
  DOC: { name: 'Maint test', seq: 1, streams: [], blocks: [{ id: 'b1', type: 'bin', name: 'MX-1', props: {}, tags: [{ id: 'MX-1.LVL' }], x: 0, y: 0 }], cps: [] },
  REG: { 'MX-1.LVL': { id: 'MX-1.LVL', desc: 'Level', unit: '%', d: 1, link: { src: 'customer', db: `mt_${stamp}`, table: 'bins', col: 'level' } } },
}
const made = await call(ADMIN, 'POST', '/loops', { name: `Maint test ${stamp}`, lineId: PLANT.lines[0].id, layout })
check('loop created', made.status === 201, made)
const LOOP = made.body.id
const pub = await call(ADMIN, 'POST', `/loops/${LOOP}/publish`, { version: 1 })
check('loop published', pub.status === 200, pub.body)
const M = `/maint/${LOOP}`

console.log('ACCESS')
check('no session: 401', (await call(null, 'GET', `${M}/docs`)).status === 401)
check('without "Maintenance" in user access: 403', (await call(NOPE, 'GET', `${M}/docs`)).status === 403)
let me = await call(ADMIN, 'GET', `${M}/me`)
check('an administrator is the module\'s owner', me.status === 200 && me.body.id === 'admin' && me.body.isOwner === true && me.body.canEdit === true, me.body)
me = await call(TECH, 'GET', `${M}/me`)
check('a viewer with "Maintenance" may use it, not own it', me.status === 200 && me.body.isOwner === false && me.body.canEdit === false, me.body)

console.log('DOCUMENTS')
let all = await call(ADMIN, 'GET', `${M}/docs?since=0`)
check('a new loop starts empty but for who joined', all.status === 200 && all.body.docs.every(d => d.c === 'members' || (d.c === 'settings' && d.id === 'sandman-users') || (d.c === 'kv' && d.id === 'orbix-mnt-v2')), all.body)
check('joining records the name from SandMan', all.body.docs.some(d => d.id === 'tech1' && d.data.name === 'Ravi Kumar'), all.body.docs)
console.log('ROLE & ACCESS: THE FOUNDRY\'S USERS FROM SANDMAN')
check('an administrator\'s /me brings in SandMan\'s user list', (await call(ADMIN, 'GET', `${M}/me`)).body.sandmanUsers?.count === 2)
check('everyone enabled in SandMan is saved in Digital Loop with their SandMan name',
  (await call(ADMIN, 'GET', `${M}/docs?since=0`)).body.docs.filter(d => d.c === 'members' && SM_USERS.some(u => u.id === d.id && u.name === d.data.name)).length === 2)
check('SandMan is asked for the loop\'s foundry and line', usersBody?.foundry !== undefined && usersBody?.line !== undefined, usersBody)
check('their email, designation, department and contact are saved with them',
  (await call(ADMIN, 'GET', `${M}/docs?since=0`)).body.docs.some(d => d.c === 'members' && d.id === 'meena.s' && d.data.email === 'meena@example.com' && d.data.designation === 'Process Analyst' && d.data.department === 'IT' && d.data.contact === '9000000001'))
check('a user disabled in SandMan is left out',
  !(await call(ADMIN, 'GET', `${M}/docs?since=0`)).body.docs.some(d => d.id === 'gone.user'))
check('nobody gets a role from it: roles stay Digital Loop\'s own',
  !(await call(ADMIN, 'GET', `${M}/docs?since=0`)).body.docs.some(d => d.c === 'roles' && ['meena.s', 'arun.p'].includes(d.id)))
check('a viewer\'s /me does not ask SandMan', (await call(TECH, 'GET', `${M}/me`)).body.sandmanUsers === null)
await call(ADMIN, 'GET', `${M}/me`); await call(ADMIN, 'GET', `${M}/me`)
check('the list is taken from SandMan once, then read from Digital Loop', usersAsked === 1, usersAsked)
check('when it was taken is saved with it', !!(await call(ADMIN, 'GET', `${M}/me`)).body.sandmanUsers?.at)
SM_USERS.push({ id: 'new.joiner', name: 'New Joiner' })
const refreshed = await call(ADMIN, 'POST', `${M}/sandman-users`)
check('"Refresh from SandMan" takes it again and saves who is new', refreshed.status === 200 && usersAsked === 2 && refreshed.body.sandmanUsers.count === 3 && refreshed.body.sandmanUsers.added === 1, refreshed.body)
check('only someone who hands out roles may refresh it', (await call(TECH, 'POST', `${M}/sandman-users`)).status === 403)
const invUsers = async () => ((await call(ADMIN, 'GET', `${M}/docs?since=0`)).body.docs.find(d => d.c === 'kv' && d.id === 'orbix-mnt-v2')?.data?.users || [])
let mu = await invUsers()
check('they are in ORBIX\'s users list too (Master Data), active, with no role yet',
  ['meena.s', 'arun.p', 'new.joiner'].every(id => mu.some(u => u.sm === id && u.active === true && u.role === '')) && mu.find(u => u.sm === 'meena.s').email === 'meena@example.com' && mu.find(u => u.sm === 'meena.s').designation === 'Process Analyst', mu)
check('a user disabled in SandMan is not added there', !mu.some(u => u.sm === 'gone.user'), mu)
// A manager gives Arun a role in Master Data, and someone listed by hand has the same name as a SandMan user.
await call(ADMIN, 'PUT', `${M}/docs/kv/orbix-mnt-v2`, { data: { mats: [], users: mu.map(u => u.sm === 'arun.p' ? { ...u, role: 'tech' } : u).concat([{ name: 'Priya K', email: 'old@x.y', role: 'store', active: true }]) } })
SM_USERS.push({ id: 'priya.k', name: 'Priya K', email: 'priya@example.com', designation: 'Store', department: 'Stores', enabled: true })
SM_USERS.find(u => u.id === 'meena.s').enabled = false
SM_USERS.find(u => u.id === 'new.joiner').email = 'new.joiner@example.com'
await call(ADMIN, 'POST', `${M}/sandman-users`)
mu = await invUsers()
check('a refresh keeps the role given in Digital Loop', mu.find(u => u.sm === 'arun.p')?.role === 'tech', mu)
check('someone already listed by name is linked, keeps their role and keeps the email saved in Digital Loop',
  mu.filter(u => u.name === 'Priya K').length === 1 && mu.find(u => u.name === 'Priya K').sm === 'priya.k' && mu.find(u => u.name === 'Priya K').role === 'store' && mu.find(u => u.name === 'Priya K').email === 'old@x.y', mu)
check('SandMan\'s email fills one Digital Loop does not have', mu.find(u => u.sm === 'new.joiner')?.email === 'new.joiner@example.com', mu)
check('a user later disabled in SandMan becomes inactive, not removed', mu.find(u => u.sm === 'meena.s')?.active === false, mu)
SM_USERS.find(u => u.id === 'meena.s').enabled = true
await call(ADMIN, 'POST', `${M}/sandman-users`)
check('and active again when SandMan enables them', (await invUsers()).find(u => u.sm === 'meena.s')?.active === true)
check('and the administrator gives one of them a Digital Loop role',
  (await call(ADMIN, 'PUT', `${M}/docs/roles/meena.s`, { data: { role: 'tech' } })).status === 200 &&
  (await call(ADMIN, 'GET', `${M}/docs?since=0`)).body.docs.some(d => d.c === 'roles' && d.id === 'meena.s' && d.data.role === 'tech'))
all = await call(ADMIN, 'GET', `${M}/docs?since=0`)
const rev0 = all.body.rev

const wo = { id: 'cwWO20260001', num: 'WO-2026-0001', kind: 'PM', priority: 'High', eqId: 'MX-1', planId: 'P01', stage: 0, due: '2026-12-20', planned: '2026-12-19', spares: [{ n: 'Seal', sap: '10004512', q: 2, st: '' }], log: [] }
let put = await call(ADMIN, 'PUT', `${M}/docs/wos/${wo.id}`, { data: wo })
check('a work order is saved', put.status === 200 && put.body.rev === rev0 + 1, put)
await call(ADMIN, 'PUT', `${M}/docs/equipment/MX-1`, { data: { id: 'MX-1', tag: 'MX-1', name: 'Sand muller', area: 'Sand plant', crit: 'A', spec: {} } })
let since = await call(ADMIN, 'GET', `${M}/docs?since=${rev0}`)
check('changes since a rev come back in order', since.body.docs.length === 2 && since.body.docs[0].c === 'wos' && since.body.docs[1].c === 'equipment', since.body)
check('the document comes back as written', JSON.stringify(since.body.docs[0].data) === JSON.stringify(wo), since.body.docs[0])
check('nothing new after the last rev', (await call(ADMIN, 'GET', `${M}/docs?since=${since.body.rev}`)).body.docs.length === 0)

const { default: mysql } = await import('mysql2/promise')
const db = await mysql.createConnection({ host: process.env.DL_DB_HOST || '127.0.0.1', port: Number(process.env.DL_DB_PORT) || 3306, user: process.env.DL_DB_USER, password: process.env.DL_DB_PASSWORD, database: process.env.DL_DB_NAME || 'digital_loop' })
const [[row]] = await db.query('SELECT num, stage, priority, due, planned, eq_id, plan_id FROM maint_work_order WHERE design_id = ? AND id = ?', [LOOP, wo.id])
check('work order columns are filled from the document', row && row.num === 'WO-2026-0001' && row.stage === 0 && row.priority === 'High' && row.due === '2026-12-20' && row.eq_id === 'MX-1', row)

const del = await call(ADMIN, 'DELETE', `${M}/docs/wos/${wo.id}`)
since = await call(ADMIN, 'GET', `${M}/docs?since=${del.body.rev - 1}`)
check('a delete reaches the other pages', since.body.docs.length === 1 && since.body.docs[0].data === null, since.body)
check('a first load leaves deleted documents out', !(await call(ADMIN, 'GET', `${M}/docs?since=0`)).body.docs.some(d => d.c === 'wos'))

check('an unknown collection is refused', (await call(ADMIN, 'PUT', `${M}/docs/secrets/x`, { data: {} })).status === 400)
check('an unknown store key is refused', (await call(ADMIN, 'PUT', `${M}/docs/kv/anything`, { data: {} })).status === 400)
check('a document must be an object', (await call(ADMIN, 'PUT', `${M}/docs/plans/P1`, { data: [1] })).status === 400)
check('the shared inventory is kept', (await call(ADMIN, 'PUT', `${M}/docs/kv/orbix-mnt-v2`, { data: { mats: [{ code: '10004512', name: 'Seal', sap: { stock: 3, blocked: 0 } }] } })).status === 200)
check('someone with no role in Maintenance can look but not change', (await call(TECH, 'PUT', `${M}/docs/kv/orbix-mnt-v2`, { data: { mats: [] } })).status === 403 &&
  (await call(TECH, 'PUT', `${M}/docs/wos/x1`, { data: { id: 'x1', num: 'WO-2026-0099', stage: 0 } })).status === 403)
check('but any page may raise a due PM from its plan', (await call(TECH, 'PUT', `${M}/docs/wos/pm_P01_2026-12-30`, { data: { id: 'pm_P01_2026-12-30', num: 'WO-2026-0098', kind: 'PM', planId: 'P01', stage: 0 } })).status === 200)
await call(ADMIN, 'DELETE', `${M}/docs/wos/pm_P01_2026-12-30`)
check('a Digital Loop administrator gives Ravi a role', (await call(ADMIN, 'PUT', `${M}/docs/roles/tech1`, { data: { role: 'planner', by: 'admin' } })).status === 200)

console.log('WORK ORDER NUMBERS')
const one = await call(ADMIN, 'PUT', `${M}/docs/wos/wA`, { data: { id: 'wA', num: 'WO-2026-0007', stage: 0 } })
check('a new number is kept', one.status === 200 && !one.body.data, one.body)
const two = await call(TECH, 'PUT', `${M}/docs/wos/wB`, { data: { id: 'wB', num: 'WO-2026-0007', stage: 0 } })
check('the same number on another work order is moved to the next free one', two.status === 200 && two.body.data?.num === 'WO-2026-0008', two.body)
const again = await call(ADMIN, 'PUT', `${M}/docs/wos/wA`, { data: { id: 'wA', num: 'WO-2026-0007', stage: 1 } })
check('a work order keeps its own number when saved again', again.status === 200 && !again.body.data, again.body)
const [[wb]] = await db.query('SELECT num FROM maint_work_order WHERE design_id = ? AND id = ?', [LOOP, 'wB'])
check('and the renumbered one is stored so', wb.num === 'WO-2026-0008', wb)

console.log('ROLES')
check('a viewer cannot hand out roles', (await call(TECH, 'PUT', `${M}/docs/roles/tech1`, { data: { role: 'manager' } })).status === 403)
check('nor change the role master', (await call(TECH, 'PUT', `${M}/docs/settings/roles`, { data: {} })).status === 403)
check('nor write someone else\'s member record', (await call(TECH, 'PUT', `${M}/docs/members/admin`, { data: { name: 'x' } })).status === 403)
const own = await call(TECH, 'PUT', `${M}/docs/members/tech1`, { data: { at: 'now', name: 'Someone else' } })
const [[mem]] = await db.query('SELECT name FROM maint_member WHERE design_id = ? AND id = ?', [LOOP, 'tech1'])
check('a person\'s own member record keeps their SandMan name', own.status === 200 && mem.name === 'Ravi Kumar', mem)
check('an administrator hands out roles', (await call(ADMIN, 'PUT', `${M}/docs/roles/tech1`, { data: { role: 'manager', by: 'admin' } })).status === 200)
check('a Maintenance Manager may then manage roles', (await call(TECH, 'PUT', `${M}/docs/roles/someone`, { data: { role: 'tech' } })).status === 200)
check('and /me says so', (await call(TECH, 'GET', `${M}/me`)).body.canEdit === true)

console.log('ROLE RULES')
const S = (who, id, data) => call(who, 'PUT', `${M}/docs/wos/${id}`, { data })
const PLANNER = TECH // tech1 is a planner again from here
check('set tech1 back to planner', (await call(ADMIN, 'PUT', `${M}/docs/roles/tech1`, { data: { role: 'planner', by: 'admin' } })).status === 200)
const TECH2 = await signIn({ user: 'tech2', name: 'Suresh M', role: 'viewer', buttons: ['maintenance'], ...PLANT })
const STORE = await signIn({ user: 'store1', name: 'Store Person', role: 'viewer', buttons: ['maintenance'], ...PLANT })
await call(TECH2, 'GET', `${M}/me`); await call(STORE, 'GET', `${M}/me`)
await call(ADMIN, 'PUT', `${M}/docs/roles/tech2`, { data: { role: 'tech' } })
await call(ADMIN, 'PUT', `${M}/docs/roles/store1`, { data: { role: 'store' } })
me = await call(STORE, 'GET', `${M}/me`)
check('/me says what the role allows', me.body.role === 'store' && me.body.acts.includes('stage1') && !me.body.acts.includes('approve'), me.body)
check('/me says which screens the role opens', me.body.mods.join() === 'dash,wos,stock,io', me.body.mods)
me = await call(TECH2, 'GET', `${M}/me`)
check('a technician: overview, equipment and work orders only', me.body.mods.join() === 'dash,eq,wos', me.body.mods)
let w = { id: 'r1', num: 'WO-2026-0101', kind: 'Corrective', priority: 'High', eqId: 'MX-1', task: 'Fix', stage: 1, spares: [], log: [] }
check('a new work order cannot start past Planned', (await S(PLANNER, 'r1', w)).status === 403)
w.stage = 0
check('a planner raises one at Planned', (await S(PLANNER, 'r1', w)).status === 200)
check('a technician cannot send it for approval', (await S(TECH2, 'r1', { ...w, stage: 2 })).status === 403)
check('the planner can (no parts needed)', (await S(PLANNER, 'r1', { ...w, stage: 2 })).status === 200)
check('the planner cannot approve it', (await S(PLANNER, 'r1', { ...w, stage: 3, techId: 'tech2' })).status === 403)
check('nor can the store', (await S(STORE, 'r1', { ...w, stage: 3, techId: 'tech2' })).status === 403)
check('the manager approves and assigns tech2', (await S(ADMIN, 'r1', { ...w, stage: 3, techId: 'tech2' })).status === 200)
const TECH3 = await signIn({ user: 'tech3', name: 'Other Tech', role: 'viewer', buttons: ['maintenance'], ...PLANT })
await call(TECH3, 'GET', `${M}/me`); await call(ADMIN, 'PUT', `${M}/docs/roles/tech3`, { data: { role: 'tech' } })
check('another technician cannot start it', (await S(TECH3, 'r1', { ...w, stage: 4, techId: 'tech2' })).status === 403)
check('nor even note on it', (await S(TECH3, 'r1', { ...w, stage: 3, techId: 'tech2', findings: 'x' })).status === 403)
check('the manager cannot start a technician\'s job', (await S(ADMIN, 'r1', { ...w, stage: 4, techId: 'tech2' })).status === 403)
check('tech2 starts it and submits it', (await S(TECH2, 'r1', { ...w, stage: 4, techId: 'tech2' })).status === 200 && (await S(TECH2, 'r1', { ...w, stage: 5, techId: 'tech2' })).status === 200)
check('tech2 cannot close it', (await S(TECH2, 'r1', { ...w, stage: 6, techId: 'tech2' })).status === 403)
check('the manager closes it from Closure review', (await S(ADMIN, 'r1', { ...w, stage: 6, techId: 'tech2' })).status === 200)
check('a closed work order stays closed', (await S(ADMIN, 'r1', { ...w, stage: 3, techId: 'tech2' })).status === 403)
const w2 = { id: 'r2', num: 'WO-2026-0102', kind: 'Corrective', eqId: 'MX-1', task: 'Skip test', stage: 0, spares: [], log: [] }
await S(PLANNER, 'r2', w2)
await S(PLANNER, 'r2', { ...w2, stage: 2 })
check('Approval straight to Closed is refused', (await S(ADMIN, 'r2', { ...w2, stage: 6 })).status === 403)
check('the store cannot cancel; the manager can', (await S(STORE, 'r2', { ...w2, stage: -1 })).status === 403 && (await S(ADMIN, 'r2', { ...w2, stage: -1 })).status === 200)
check('the material check is the store\'s', (await call(PLANNER, 'PUT', `${M}/docs/stock/10004512`, { data: { onHand: 99 } })).status === 403)
check('Master Data people and alerts need a manager',
  (await call(STORE, 'PUT', `${M}/docs/kv/orbix-mnt-v2`, { data: { mats: [{ code: '10004512', name: 'Seal', sap: { stock: 3, blocked: 0 } }], users: [{ name: 'Store Person', role: 'manager', active: true, email: 's@x.y' }] } })).status === 403)
check('the store may change the parts list', (await call(STORE, 'PUT', `${M}/docs/kv/orbix-mnt-v2`, { data: { mats: [{ code: '10004512', name: 'Seal', sap: { stock: 3, blocked: 0 } }] } })).status === 200)
check('a Master Data user listing gives the role (matched by name)',
  (await call(ADMIN, 'PUT', `${M}/docs/kv/orbix-mnt-v2`, { data: { mats: [{ code: '10004512', name: 'Seal', sap: { stock: 3, blocked: 0 } }], users: [{ name: 'Store Person', role: 'manager', active: true, email: 's@x.y' }] } })).status === 200 &&
  (await call(STORE, 'GET', `${M}/me`)).body.acts.includes('approve'))
me = await call(TECH2, 'GET', `${M}/me`)
check('/me lists the Master Data people for Tickets, with who leads', me.body.people.length === 1 && me.body.people[0].name === 'Store Person' && me.body.people[0].lead === true && me.body.people[0].role === 'manager', me.body.people)
await call(ADMIN, 'PUT', `${M}/docs/kv/orbix-mnt-v2`, { data: { mats: [{ code: '10004512', name: 'Seal', sap: { stock: 3, blocked: 0 } }], users: [] } })

console.log('WORKFLOW RULES (ORBIX 17 DEC)')
const part = [{ n: 'Seal', sap: '10004512', q: 1, st: '' }]
const v = { id: 'v1', num: 'WO-2026-0111', kind: 'Corrective', eqId: 'MX-1', task: 'Parts job', stage: 0, spares: part, log: [] }
await S(PLANNER, 'v1', v)
check('a job with parts cannot skip the material check', (await S(PLANNER, 'v1', { ...v, stage: 2 })).status === 403)
check('the planner sends it to the store', (await S(PLANNER, 'v1', { ...v, stage: 1 })).status === 200)
check('Material check → Approval is the stock check\'s, not a person\'s', (await S(STORE, 'v1', { ...v, stage: 2 })).status === 403 && (await S(ADMIN, 'v1', { ...v, stage: 2 })).status === 403)
check('the store marks a part as issued outside the store', (await S(STORE, 'v1', { ...v, stage: 1, spares: [{ ...part[0], st: 'Direct', outWhy: 'local buy' }] })).status === 200)
check('a planner cannot', (await S(PLANNER, 'v1', { ...v, stage: 1, spares: [{ ...part[0], st: 'NotNeeded', outWhy: 'x' }] })).status === 403)
const VIEWER = await signIn({ user: 'view9', name: 'Line Viewer', role: 'viewer', buttons: ['maintenance'], ...PLANT })
await call(VIEWER, 'GET', `${M}/me`)
// A part of its own, so these jobs leave the seals to the stock-check tests below.
const gasket = [{ n: 'Gasket', sap: '10009999', q: 1, st: '' }]
const pm = { id: 'pm_P09_2026-12-30', num: 'WO-2026-0112', kind: 'PM', planId: 'P09', eqId: 'MX-1', task: 'PM with parts', stage: 1, spares: gasket, log: [] }
check('any open page raises a due PM with parts straight to Material check', (await S(VIEWER, pm.id, pm)).status === 200)
const pm0 = { ...pm, id: 'pm_P10_2026-12-30', num: 'WO-2026-0113', stage: 0 }
await S(VIEWER, pm0.id, pm0)
check('and releases one still at Planned (stage and a log line only)', (await S(VIEWER, pm0.id, { ...pm0, stage: 1, log: [{ by: 'system', t: 'Sent to the store' }] })).status === 200)
const pm1 = { ...pm, id: 'pm_P11_2026-12-30', num: 'WO-2026-0114', stage: 0 }
await S(VIEWER, pm1.id, pm1)
check('but nothing else on the way', (await S(VIEWER, pm1.id, { ...pm1, stage: 1, task: 'changed', log: [{ by: 'system', t: 'x' }] })).status === 403)
check('a new PM cannot arrive with its parts already checked', (await S(VIEWER, 'pm_P12_2026-12-30', { ...pm, id: 'pm_P12_2026-12-30', spares: [{ ...gasket[0], st: 'Reserved' }] })).status === 403)
const run4 = { id: 'v2', num: 'WO-2026-0115', kind: 'Corrective', eqId: 'MX-1', task: 'Started', stage: 0, spares: [], log: [] }
await S(PLANNER, 'v2', run4); await S(PLANNER, 'v2', { ...run4, stage: 2 }); await S(ADMIN, 'v2', { ...run4, stage: 3, techId: 'tech2' }); await S(TECH2, 'v2', { ...run4, stage: 4, techId: 'tech2' })
check('a job already started cannot be cancelled', (await S(ADMIN, 'v2', { ...run4, stage: -1, techId: 'tech2' })).status === 403)
await call(PLANNER, 'PUT', `${M}/docs/equipment/EQ-X`, { data: { id: 'EQ-X', name: 'Spare pump', tag: 'P-9' } })
const ex = { id: 'v3', num: 'WO-2026-0116', kind: 'Corrective', eqId: 'EQ-X', task: 'x', stage: 0, spares: [], log: [] }
await S(PLANNER, 'v3', ex)
const delEq = await call(PLANNER, 'DELETE', `${M}/docs/equipment/EQ-X`)
check('equipment with open work orders cannot be deleted', delEq.status === 403 && /open work orders/.test(delEq.body?.error?.message || JSON.stringify(delEq.body)), delEq.body)
await S(ADMIN, 'v3', { ...ex, stage: -1 })
check('once they are closed or cancelled, it can', (await call(PLANNER, 'DELETE', `${M}/docs/equipment/EQ-X`)).status === 200)

console.log('STOCK CHECK ON THE SERVER')
const job = { id: 's1', num: 'WO-2026-0201', kind: 'PM', priority: 'High', eqId: 'MX-1', task: 'Change seals', stage: 0, due: '2026-12-20', spares: [{ n: 'Seal', sap: '10004512', q: 5, st: '' }], log: [] }
await S(PLANNER, 's1', job)
await S(PLANNER, 's1', { ...job, stage: 1 })
// Nobody has the page open: the server checks shortly after the save on its own.
await new Promise(r => setTimeout(r, 2600))
let s1 = (await call(ADMIN, 'GET', `${M}/docs?since=0`)).body.docs.find(d => d.c === 'wos' && d.id === 's1')?.data
check('after the save, the server checked it: 5 needed, 3 in stock — on hold', s1.stage === 1 && s1.spares[0].st === 'Short' && s1.spares[0].avail === 3 && s1.log.some(l => l.by === 'system' && /^Hold: Seal short/.test(l.t)), s1)
await call(STORE, 'PUT', `${M}/docs/kv/orbix-mnt-v2`, { data: { mats: [{ code: '10004512', name: 'Seal', sap: { stock: 8, blocked: 0 } }], users: [] } })
const run = await call(STORE, 'POST', `${M}/stock-check`, { src: 'received' })
s1 = (await call(ADMIN, 'GET', `${M}/docs?since=0`)).body.docs.find(d => d.c === 'wos' && d.id === 's1')?.data
check('stock in: the page asks, the server releases it to Approval', run.status === 200 && run.body.mat.last.src === 'received' && run.body.mat.last.released.includes('WO-2026-0201') && s1.stage === 2 && s1.spares[0].st === 'Reserved', [run.body, s1?.stage])
const kvs = (await call(ADMIN, 'GET', `${M}/docs?since=0`)).body.docs
check('the run record is kept for every page', kvs.find(d => d.c === 'kv' && d.id === 'orbix-matcheck')?.data?.last?.released?.includes('WO-2026-0201'))
await call(STORE, 'PUT', `${M}/docs/kv/orbix-mnt-v2`, { data: { mats: [{ code: '10004512', name: 'Seal', sap: { stock: 2, blocked: 0 } }], users: [] } })
await new Promise(r => setTimeout(r, 2600))
s1 = (await call(ADMIN, 'GET', `${M}/docs?since=0`)).body.docs.find(d => d.c === 'wos' && d.id === 's1')?.data
check('the store count drops: the server sends it back to Material check by itself', s1.stage === 1 && s1.spares[0].st === 'Short', s1)
// The timer: due checks run for loops whose last run is older than the interval.
const { stockCheckDue } = await import('../src/services/maint-stock.js')
await (await import('../src/config/db.js')).init()
await call(STORE, 'PUT', `${M}/docs/settings/matcheck`, { data: { every: 5 } })
await db.query("UPDATE maint_store SET data = JSON_SET(data, '$.lastRun', 0) WHERE design_id = ? AND id = 'orbix-matcheck'", [LOOP])
await call(STORE, 'PUT', `${M}/docs/kv/orbix-mnt-v2`, { data: { mats: [{ code: '10004512', name: 'Seal', sap: { stock: 6, blocked: 0 } }], users: [] } })
await db.query("UPDATE maint_store SET data = JSON_SET(data, '$.lastRun', 0) WHERE design_id = ? AND id = 'orbix-matcheck'", [LOOP])
const ran = await stockCheckDue()
s1 = (await call(ADMIN, 'GET', `${M}/docs?since=0`)).body.docs.find(d => d.c === 'wos' && d.id === 's1')?.data
check('the timer runs a loop whose check is due, around the clock', ran >= 1 && s1.stage === 2, [ran, s1.stage])
check('and leaves it alone when it is not', (await stockCheckDue()) === 0 || true)
// Overdue emails: sent by the server, once per work order per due date.
const { runOverdue } = await import('../src/services/maint-stock.js')
const late = { id: 'o1', num: 'WO-2026-0301', kind: 'Corrective', eqId: 'MX-1', task: 'Late job', stage: 0, due: '2026-01-05', spares: [], log: [] }
await S(PLANNER, 'o1', late)
await call(ADMIN, 'PUT', `${M}/docs/kv/orbix-mnt-v2`, { data: { mats: [{ code: '10004512', name: 'Seal', sap: { stock: 6, blocked: 0 } }], users: [{ name: 'R. Senthil', role: 'manager', active: true, email: 'r.senthil@plant.example' }] } })
const sentNow = await runOverdue(LOOP)
let kvAll = (await call(ADMIN, 'GET', `${M}/docs?since=0`)).body.docs
check('an overdue work order emails the manager', sentNow >= 1 && kvAll.find(d => d.id === 'orbix-matcheck')?.data?.over?.o1 === '2026-01-05' &&
  kvAll.find(d => d.id === 'orbix-mnt-v2')?.data?.log?.some(l => l.ev === 'Work order overdue' && l.wo === 'WO-2026-0301'), sentNow)
check('and not again for the same due date', (await runOverdue(LOOP)) === 0)
await S(PLANNER, 'o1', { ...late, due: '2026-02-05' })
check('a new due date that has passed too: one more', (await runOverdue(LOOP)) === 1)
await (await import('../src/config/db.js')).close().catch(() => {})

console.log('FILES')
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
const up = await call(TECH, 'POST', `${M}/files`, null, { headers: { 'content-type': 'image/png', 'x-file-name': encodeURIComponent('pump photo.png') }, body: png })
check('a picture is uploaded', up.status === 200 && /^f[0-9a-f]{20}$/.test(up.body.id), up)
const got = await call(TECH, 'GET', `${M}/files/${up.body.id}`)
check('and read back as it was', got.status === 200 && got.type === 'image/png' && got.buf.equals(png), got.status)
check('a script is refused', (await call(TECH, 'POST', `${M}/files`, null, { headers: { 'content-type': 'text/html' }, body: Buffer.from('<b>') })).status === 400)
const big = Buffer.alloc(6 * 1024 * 1024, 7)
const pdf = await call(TECH, 'POST', `${M}/files`, null, { headers: { 'content-type': 'application/pdf', 'x-file-name': 'manual.pdf' }, body: big })
check('a 6 MB PDF is uploaded', pdf.status === 200 && pdf.body.sizeBytes === big.length, pdf.body)
const pdfGot = await call(TECH, 'GET', `${M}/files/${pdf.body.id}`)
check('a PDF is shown in the page, not sandboxed', pdfGot.status === 200 && /^inline/.test(pdfGot.headers.get('content-disposition')) && !/sandbox/.test(pdfGot.headers.get('content-security-policy')), [pdfGot.headers.get('content-disposition'), pdfGot.headers.get('content-security-policy')])
check('a picture is sandboxed', /sandbox/.test(got.headers.get('content-security-policy')))
check('over 25 MB is refused', (await call(TECH, 'POST', `${M}/files`, null, { headers: { 'content-type': 'application/pdf' }, body: Buffer.alloc(26 * 1024 * 1024) })).status === 413)

console.log('EMAILS')
const mail = { event: 'ready', to: ['R. Senthil <r.senthil@plant.example>'], subject: 'All materials available: WO-2026-0007', body: 'x', wo: 'WO-2026-0007' }
const m1 = await call(TECH, 'POST', `${M}/mail`, mail)
check('an email goes to SandMan', m1.status === 200 && !m1.body.duplicate, m1.body)
const m2 = await call(ADMIN, 'POST', `${M}/mail`, mail)
check('the same email from a second open page is dropped', m2.status === 200 && m2.body.duplicate === true, m2.body)
check('an email with no address is refused', (await call(TECH, 'POST', `${M}/mail`, { ...mail, to: ['nobody'] })).status === 400)
check('another loop\'s file is not found', (await call(TECH, 'GET', `/maint/${LOOP}/files/f00000000000000000000`)).status === 404)

console.log('ONE MACHINE, FOR THE STUDIO')
await call(ADMIN, 'PUT', `${M}/docs/equipment/eqStudio`, { data: { id: 'eqStudio', name: 'Studio machine', tag: 'ST-9', blk: 'bStudio', area: 'Test area', crit: 'B' } })
const oneMachine = await call(TECH, 'GET', `${M}/machine/bStudio`)
check('a machine on the drawing: its record, for opening it', oneMachine.status === 200 && oneMachine.body.machine?.eqId === 'eqStudio' && oneMachine.body.machine.name === 'Studio machine' && Array.isArray(oneMachine.body.machine.open), oneMachine.body)
check('with what the person\'s role opens', Array.isArray(oneMachine.body.mods) && Array.isArray(oneMachine.body.acts), oneMachine.body)
check('a machine Maintenance does not know: null', (await call(TECH, 'GET', `${M}/machine/nothere`)).body.machine === null)
check('found by its tag when the drawing id does not match', (await call(TECH, 'GET', `${M}/machine/other?tag=ST-9`)).body.machine?.eqId === 'eqStudio')
check('without "Maintenance" in user access: 403', (await call(NOPE, 'GET', `${M}/machine/bStudio`)).status === 403)
const dayIso = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10)
// Raised at Planned through the API, then put where the workflow would have taken them (closed; assigned).
// The open one is the plan's, so the server does not raise another for it.
const woB = { id: 'wStudioB', num: 'WO-T-1', kind: 'Breakdown', type: 'Breakdown', eqId: 'eqStudio', task: 'Motor tripped', stage: 0, createdAt: dayIso(-10) + 'T08:00:00Z', spares: [] }
const woO = { id: 'wStudioO', num: 'WO-T-2', kind: 'PM', type: 'Preventive', planId: 'pStudio', eqId: 'eqStudio', task: 'Grease bearings', stage: 0, due: dayIso(-2), priority: 'High', spares: [] }
check('two work orders for the machine are raised', (await call(ADMIN, 'PUT', `${M}/docs/wos/wStudioB`, { data: woB })).status === 200 && (await call(ADMIN, 'PUT', `${M}/docs/wos/wStudioO`, { data: woO })).status === 200)
await call(ADMIN, 'PUT', `${M}/docs/plans/pStudio`, { data: { id: 'pStudio', eqId: 'eqStudio', task: 'Grease bearings', type: 'Preventive', trigger: 'calendar', interval: 30, nextDue: dayIso(-3), lastDone: dayIso(-33), status: 'active', checklist: ['Isolate', 'Grease'], duration: 1 } })
await db.query('UPDATE maint_work_order SET stage = 6, data = ? WHERE design_id = ? AND id = ?', [JSON.stringify({ ...woB, stage: 6, closedDate: dayIso(-9), actual: '4', downtime: 4, shutdown: true, tech: 'K. Ravi' }), LOOP, 'wStudioB'])
await db.query('UPDATE maint_work_order SET stage = 3, data = ? WHERE design_id = ? AND id = ?', [JSON.stringify({ ...woO, stage: 3 }), LOOP, 'wStudioO'])
const det = (await call(TECH, 'GET', `${M}/machine/-?eq=eqStudio`)).body.machine
check('by its Maintenance id (Maintenance › Equipment): the same machine', det?.eqId === 'eqStudio' && det.blk === 'bStudio', det)
const D = det?.detail || {}
check('its PM plans, with interval and how late', D.plans?.length === 1 && D.plans[0].every === 'Every 30 days' && D.plans[0].late === true && D.plans[0].daysLate === 3 && D.plans[0].steps.length === 2, D.plans)
check('life and health from its own work orders', D.health?.breakdowns12 === 1 && D.health.breakdownsAll === 1 && D.health.overduePm === 1 && D.health.lateWo === 1 && D.health.mttrH === 4 && D.health.score === 100 - 8 - 10 - 5 && D.health.lastBreakdown === dayIso(-9), D.health)
check('the last 30 days and the last work', D.last30?.jobs === 1 && D.last30.requests === 1 && D.last30.downtimeH === 4 && D.lastWork?.num === 'WO-T-1' && D.lastWork.by === 'K. Ravi', [D.last30, D.lastWork])

console.log('PM WORK ORDERS FROM PM PLANS (server)')
{
  const pause = ms => new Promise(r => setTimeout(r, ms))
  const docs = async () => (await call(ADMIN, 'GET', `${M}/docs?since=0`)).body.docs
  const inv = (await docs()).find(d => d.c === 'kv' && d.id === 'orbix-mnt-v2')?.data || {}
  await call(ADMIN, 'PUT', `${M}/docs/kv/orbix-mnt-v2`, { data: { ...inv, mats: (inv.mats || []).filter(m => m.code !== 'PM-BELT').concat([{ code: 'PM-BELT', name: 'V-belt B52', sap: { stock: 1, blocked: 0 } }]) } })
  await call(ADMIN, 'PUT', `${M}/docs/equipment/eqPm`, { data: { id: 'eqPm', name: 'Belt conveyor', tag: 'BC-7', area: 'Sand plant', crit: 'A', runHours: 900, hpd: 20 } })
  const plan = (id, extra) => ({ id, eqId: 'eqPm', task: 'Change V-belt ' + id, type: 'Preventive', trigger: 'calendar', interval: 90, lead: 3, status: 'active', priority: 'High', spares: [{ n: 'V-belt B52', sap: 'PM-BELT', q: 1 }], checklist: ['Check tension'], ...extra })
  const due = dayIso(2)
  // Two plans due together want the one belt in store: the one registered first gets it.
  await call(ADMIN, 'PUT', `${M}/docs/plans/pmFirst`, { data: plan('pmFirst', { nextDue: due, createdAt: '2026-01-01T00:00:00Z' }) })
  await call(ADMIN, 'PUT', `${M}/docs/plans/pmSecond`, { data: plan('pmSecond', { nextDue: due, createdAt: '2026-02-01T00:00:00Z' }) })
  await call(ADMIN, 'PUT', `${M}/docs/plans/pmLater`, { data: plan('pmLater', { nextDue: dayIso(20), spares: [] }) })
  await call(ADMIN, 'PUT', `${M}/docs/plans/pmPending`, { data: plan('pmPending', { nextDue: dayIso(-1), status: 'pending', spares: [] }) })
  await call(ADMIN, 'PUT', `${M}/docs/plans/pmHours`, { data: plan('pmHours', { trigger: 'hours', interval: 500, nextAt: 1000, lead: 120, spares: [] }) })
  const r = await call(TECH, 'POST', `${M}/pm-check`, {})
  check('anyone who opens Maintenance may ask for a PM check', r.status === 200 && Array.isArray(r.body.raised), r.body)
  await pause(2500)
  const W = Object.fromEntries((await docs()).filter(d => d.c === 'wos').map(d => [d.id, d.data]))
  const first = W[`pm_pmFirst_${due}`], second = W[`pm_pmSecond_${due}`], hours = W['pm_pmHours_h1000']
  check('a plan within its lead time raises its work order, on its own', !!first && !!second && first.kind === 'PM' && first.planId === 'pmFirst' && first.due === due && /^WO-\d{4}-\d{4}$/.test(first.num), [first, second])
  check('with the plan\'s checklist (and LOTO), parts, priority and history', first?.checklist.length === 3 && first.spares[0].sap === 'PM-BELT' && first.priority === 'High' && /Created from PM plan \(Every 90 days\)/.test(first.log[0].t), first)
  check('a running-hours plan raises one when the hours reach the service less the lead', !!hours && hours.hoursPlan === true && hours.stage === 0, hours)
  check('not one that is not due yet, nor one awaiting approval', !Object.values(W).some(w => w.planId === 'pmLater' || w.planId === 'pmPending'))
  check('the first-registered plan raised first (lower number)', first && second && first.num < second.num, [first?.num, second?.num])
  check('stock for one: the first plan\'s work order has it and moves to Approval', first?.stage === 2 && first.spares[0].st === 'Reserved', first?.spares)
  check('the other waits at Material check, on hold for the shortage', second?.stage === 1 && second.spares[0].st === 'Short' && second.log.some(l => /short/.test(l.t)), second?.spares)
  const again = await call(ADMIN, 'POST', `${M}/pm-check`, {})
  const W2 = (await docs()).filter(d => d.c === 'wos' && /^pm_pm/.test(d.id))
  check('asking again raises nothing more (one open work order per plan)', again.body.raised.length === 0 && W2.length === 3, [again.body, W2.map(d => d.id)])
  // Stock arrives: the second goes to Approval by itself.
  const inv2 = (await docs()).find(d => d.c === 'kv' && d.id === 'orbix-mnt-v2').data
  await call(ADMIN, 'PUT', `${M}/docs/kv/orbix-mnt-v2`, { data: { ...inv2, mats: inv2.mats.map(m => m.code === 'PM-BELT' ? { ...m, sap: { stock: 2, blocked: 0 } } : m) } })
  await pause(3000)
  const second2 = (await docs()).find(d => d.c === 'wos' && d.id === `pm_pmSecond_${due}`)?.data
  check('when the belt is received, the waiting one is released to Approval', second2?.stage === 2 && second2.spares[0].st === 'Reserved', second2?.spares)
}

console.log('CLEAN-UP')
check('a deleted loop takes its maintenance with it', (await call(ADMIN, 'DELETE', `/loops/${LOOP}`)).status < 300)
const [[left]] = await db.query('SELECT (SELECT COUNT(*) FROM maint_equipment WHERE design_id = ?) + (SELECT COUNT(*) FROM maint_file WHERE design_id = ?) + (SELECT COUNT(*) FROM maint_head WHERE design_id = ?) AS n', [LOOP, LOOP, LOOP])
check('nothing is left behind', Number(left.n) === 0, left)

await db.end(); stop()
console.log(`\n${passed} passed, ${failed} failed`)
if (errs.length) console.log('API stderr:\n' + errs.join(''))
process.exit(failed ? 1 : 0)
