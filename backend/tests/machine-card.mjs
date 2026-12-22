/**
 * Equipment QR cards, end to end.
 * Starts its own API and a SandMan liveness stub. Needs DL_DB_USER / DL_DB_PASSWORD.
 */
import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { resolve } from 'node:path'
import { randomBytes } from 'node:crypto'
import mysql from 'mysql2/promise'

const PORT = Number(process.env.TEST_API_PORT) || 5003
const SM = Number(process.env.TEST_SANDMAN_PORT) || 7103
const BASE_PATH = process.env.DL_BASE_PATH ?? '/sandman/digitalloop'
const ROOT = `http://localhost:${PORT}${BASE_PATH}`
const API = `${ROOT}/api/v1`
const SECRET = randomBytes(32).toString('hex')
const CSRF = { 'x-requested-with': 'digital-loop' }

let passed = 0, failed = 0
const check = (label, ok, detail) => {
  if (ok) { passed++; console.log(`  PASS  ${label}`) } else { failed++; console.log(`  FAIL  ${label} :: ${JSON.stringify(detail)?.slice(0, 300)}`) }
}

const sandman = createServer((q, r) => { r.writeHead(200, { 'content-type': 'application/json' }); r.end('{"ok":true,"service":"sandman"}') })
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

const call = async (token, method, path, body, base = API) => {
  const res = await fetch(base + path, { method, headers: { ...CSRF, ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) })
  const t = await res.text(); let b = t; try { b = JSON.parse(t) } catch {}
  return { status: res.status, body: b, type: res.headers.get('content-type') }
}
async function signIn(launch) {
  const m = await fetch(`${API}/session/launch`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-sandman-secret': SECRET }, body: JSON.stringify(launch) })
  const { ticket } = await m.json()
  const e = await fetch(`${API}/session/enter`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ ticket }), redirect: 'manual' })
  return decodeURIComponent(/dl_session=([^;]*)/.exec(e.headers.get('set-cookie') || '')?.[1] || '')
}

const stamp = Date.now().toString(36).slice(-5)
const PLANT = { foundry: `FND-MC-${stamp}`, foundryName: 'Card test foundry', lines: [{ id: `L1-${stamp}`, name: 'Line 1' }], database: { name: `mc_${stamp}`, tables: [{ name: 'bins', columns: [{ name: 'pkey', type: 'int' }, { name: 'bentonite', type: 'float' }] }] } }
const ADMIN = await signIn({ user: 'admin', name: 'Admin', role: 'admin', ...PLANT })
const VIEW = await signIn({ user: 'op', name: 'Operator', role: 'viewer', ...PLANT })

const layout = {
  DOC: {
    name: 'Card test', seq: 3, streams: [],
    blocks: [
      { id: 'b1', type: 'bin', name: 'BEN-BIN', props: { desc: 'Bentonite additive bin' }, tags: [{ id: 'BEN-BIN.ACT' }], x: 0, y: 0 },
      { id: 'b2', type: 'bin', name: 'NS-BIN', props: { desc: 'New sand bin' }, tags: [], x: 100, y: 0 },
    ],
    cps: [{ id: 'cp_sp', name: 'Sand preparation', blocks: ['b1', 'b2'] }],
  },
  REG: { 'BEN-BIN.ACT': { id: 'BEN-BIN.ACT', desc: 'Ben Act Kg', unit: 'kg', d: 1, typ: 20, link: { src: 'customer', db: `mc_${stamp}`, table: 'bins', col: 'bentonite' }, ll: 14, lo: 15, hi: 28, hh: 30 } },
}
const made = await call(ADMIN, 'POST', '/loops', { name: `Card test ${stamp}`, lineId: PLANT.lines[0].id, layout })
check('loop created', made.status === 201, made)
const LOOP = made.body.id
const pub = await call(ADMIN, 'POST', `/loops/${LOOP}/publish`, { version: 1 }); check('loop published', pub.status === 200, pub)

console.log('EQUIPMENT / QR')
const proposed = randomBytes(16).toString('base64url')
let eq = await call(ADMIN, 'PUT', `/equipment/${LOOP}`, { items: [
  { key: 'b1', name: 'BEN-BIN', type: 'bin', desc: 'Bentonite additive bin', token: proposed },
  { key: 'b2', name: 'NS-BIN', type: 'bin', desc: 'New sand bin', token: proposed }, // same token proposed twice
] })
check('equipment registered', eq.status === 200 && eq.body.cards.length === 2, eq)
const t1 = eq.body.cards.find(c => c.key === 'b1')?.token, t2 = eq.body.cards.find(c => c.key === 'b2')?.token
check('the studio\'s proposed token is kept', t1 === proposed, t1)
check('a duplicate token is replaced, never shared', t2 && t2 !== t1 && /^[A-Za-z0-9_-]{16,64}$/.test(t2), t2)
eq = await call(ADMIN, 'PUT', `/equipment/${LOOP}`, { items: [{ key: 'b1', name: 'BEN-BIN', type: 'bin', desc: 'x' }, { key: 'b2', name: 'NS-BIN', type: 'bin' }] })
check('tokens never change on re-sync', eq.body.cards.find(c => c.key === 'b1').token === t1)
check('an operator cannot write the register', (await call(VIEW, 'PUT', `/equipment/${LOOP}`, { items: [] })).status === 403)
check('no session cannot read the register', (await call(null, 'GET', `/equipment?loopId=${LOOP}`)).status === 401)

console.log('MACHINE PAGE (no session)')
const page = await fetch(`${ROOT}/m/${t1}`)
const html = await page.text()
// The page's <base> is wherever this service is mounted — DL_BASE_PATH, which may be empty (served at the root).
check('/m/<token> serves the phone page', page.status === 200 && html.includes(`<base href="${BASE_PATH}/">`) && /viewport/.test(html), page.status)
let card = await call(null, 'GET', `/m/${t1}`)
check('card opens with no session', card.status === 200 && card.body.machine.tag === 'BEN-BIN', card)
check('card lists the reading with limits', card.body.readings[0]?.limits.hh === 30 && card.body.readings[0].value === null, card.body.readings)
check('card carries the SOP area only when one exists', card.body.sop === null, card.body.sop)
check('unknown token is 404', (await call(null, 'GET', '/m/aaaaaaaaaaaaaaaaaaaaaa')).status === 404)
check('malformed token is 404', (await call(null, 'GET', '/m/short')).status === 404)

const db = await mysql.createConnection({ host: '127.0.0.1', user: process.env.DL_DB_USER, password: process.env.DL_DB_PASSWORD, database: process.env.DL_DB_NAME || 'digital_loop' })
await db.query('INSERT INTO tag_reading (design_id, tag_id, num_value, read_at) VALUES (?,?,?,?)', [LOOP, 'BEN-BIN.ACT', 31.5, new Date().toISOString()])
card = await call(null, 'GET', `/m/${t1}`)
check('last real value shows with severity', card.body.readings[0].value === 31.5 && card.body.readings[0].severity === 3 && card.body.machine.status === 'alarm', card.body.readings[0])

check('no maintenance on the card while Maintenance has no record of the machine', card.body.maintenance === null && !('team' in card.body) && !('asset' in card.body), card.body.maintenance)
check('phone writes are gone', (await call(null, 'POST', `/m/${t1}/request`, { task: 'x', reportedBy: 'R' })).status === 404)

console.log('MAINTENANCE ON THE CARD')
const M = `/maint/${LOOP}/docs`
await call(ADMIN, 'PUT', `${M}/equipment/BEN-BIN`, { data: { id: 'BEN-BIN', tag: 'BEN-BIN', name: 'Bentonite bin', area: 'Sand plant', crit: 'B', blk: 'b1', runHours: 1200 } })
// Work orders part-way through: nobody may save one straight into a later stage, so they go in through the store, as the server's own steps do.
const store = await import('../src/services/maint-store.js')
await (await import('../src/config/db.js')).init()
await store.writeDoc(LOOP, 'wos', 'w1', { id: 'w1', num: 'WO-2026-0001', eqId: 'BEN-BIN', task: 'Clean the bin', stage: 1, priority: 'High', due: '2020-01-01', spares: [{ n: 'Liner', sap: '1', q: 1, st: 'Short' }] }, 'test')
await store.writeDoc(LOOP, 'wos', 'w2', { id: 'w2', num: 'WO-2026-0002', eqId: 'BEN-BIN', task: 'Old job', stage: 6, closedDate: '2026-11-01' }, 'test')
await call(ADMIN, 'PUT', `${M}/plans/p1`, { data: { id: 'p1', eqId: 'BEN-BIN', task: 'Inspect liner', status: 'active', trigger: 'calendar', nextDue: '2099-01-01' } })
await call(ADMIN, 'PUT', `${M}/plans/p2`, { data: { id: 'p2', eqId: 'BEN-BIN', task: 'Paused plan', status: 'paused', trigger: 'calendar', nextDue: '2099-01-01' } })
card = await call(null, 'GET', `/m/${t1}`)
const mt = card.body.maintenance
check('the card shows the machine\'s maintenance (found by its block)', mt && mt.name === 'Bentonite bin' && mt.criticality === 'B' && mt.runHours === 1200, mt)
check('open work orders, late and waiting for parts', mt.open.length === 1 && mt.open[0].num === 'WO-2026-0001' && mt.open[0].stage === 'Material check' && mt.open[0].late && mt.open[0].shortOfParts, mt.open)
check('active plans only, with their next date', mt.next.length === 1 && mt.next[0].task === 'Inspect liner' && mt.next[0].due === '2099-01-01', mt.next)
check('the last job done', mt.lastDone?.num === 'WO-2026-0002' && mt.lastDone.date === '2026-11-01', mt.lastDone)
check('another machine\'s sticker shows none of it', (await call(null, 'GET', `/m/${t2}`)).body.maintenance === null)

console.log('RETIRING')
await call(ADMIN, 'PUT', `/equipment/${LOOP}`, { items: [{ key: 'b1', name: 'BEN-BIN', type: 'bin' }] })
const gone = await call(null, 'GET', `/m/${t2}`)
check('a removed machine\'s sticker says so', gone.status === 200 && gone.body.machine.retired === true, gone.body.machine)
check('a live machine is marked as saved in the loop', card.body.machine.saved === true && card.body.machine.retired === false, card.body.machine)
check('a deleted loop takes its cards with it', (await call(ADMIN, 'DELETE', `/loops/${LOOP}`)).status < 300 && (await call(null, 'GET', `/m/${t1}`)).status === 404)

await db.end(); await (await import('../src/config/db.js')).close().catch(() => {}); stop()
console.log(`\n${passed} passed, ${failed} failed`)
if (errs.length) console.log('API stderr:\n' + errs.join(''))
process.exit(failed ? 1 : 0)
