/**
 * The server's alert checker (services/alert-checker.js), end to end, in-process: a fake SandMan answers the
 * readings, a fake mail transport takes the emails, and the clock is ours. Covers Warning / Critical limits, the
 * deadband, "no data", the saved state across a restart, ticket days and ticket escalation.
 * Needs DL_DB_USER / DL_DB_PASSWORD.
 */
import { createServer } from 'node:http'

const SM = Number(process.env.TEST_SANDMAN_PORT) || 7105
process.env.SANDMAN_URL = `http://localhost:${SM}`
process.env.SANDMAN_SECRET = 'test-secret'
process.env.DL_SMTP_HOST = 'smtp.test.invalid'
process.env.DL_SMTP_USER = 'alerts@digitalloop.test'
process.env.DL_SMTP_PASSWORD = 'not-a-real-password'
process.env.DL_ALERT_CHECKS = '1'

let clock = Date.parse('2026-12-21T08:00:00Z')
const realNow = Date.now
Date.now = () => clock

let reading = 50 // what SandMan answers for the one reading; undefined = left out of the reply
const sandman = createServer(async (q, r) => {
  for await (const _ of q);
  r.writeHead(200, { 'content-type': 'application/json' })
  if (q.url.endsWith('/values')) {
    const values = reading === undefined ? {} : { T1: { value: reading, recordedAt: '2026-12-21 08:00:00' } }
    return r.end(JSON.stringify({ values, errors: {} }))
  }
  r.end('{"ok":true,"service":"sandman"}')
})
await new Promise(d => sandman.listen(SM, d))

const { init, close, db, now } = await import('../src/config/db.js')
const mailer = await import('../src/services/mailer.js')
const { cycle, resetAlertChecker, tagSev } = await import('../src/services/alert-checker.js')
const { forgetValues } = await import('../src/services/live-cache.js')
const { forgetHealth } = await import('../src/services/sandman.js')

let passed = 0, failed = 0
const check = (label, ok, detail) => {
  if (ok) { passed++; console.log(`  PASS  ${label}`) } else { failed++; console.log(`  FAIL  ${label} :: ${JSON.stringify(detail)?.slice(0, 400)}`) }
}

console.log('SEVERITY (the studio\'s sevAt)')
const T = { typ: 50, ll: 30, lo: 40, hi: 60, hh: 70 }
check('inside the limits is normal', tagSev(T, 50) === 0)
check('past High is Warning', tagSev(T, 62) === 2 && tagSev(T, 38) === 2)
check('past High-High is Critical', tagSev(T, 70) === 3 && tagSev(T, 25) === 3)
check('outside the valid range is not an alarm', tagSev({ ...T, alVmax: 100 }, 150) === 0)
check('the deadband moves the limit toward the optimal value', tagSev(T, 59.8, 0.03) === 2 && tagSev(T, 59.8) === 0)
check('a set-point band: off by more than the tolerance is Warning',
  tagSev({ typ: 50, alSp: 'SP', alTol: 2 }, 53, 0, () => 50) === 2 && tagSev({ typ: 50, alSp: 'SP', alTol: 2 }, 51, 0, () => 50) === 0)

await init()
const FOUNDRY = '990001', LINE = '990002', LOOP = 'dsg_altest000000000001', VER = 'ver_altest000000000001', DBN = 'altest_db'
const cleanup = async () => {
  await db.prepare('DELETE FROM design WHERE id = ?').run(LOOP)
  await db.prepare('DELETE FROM foundry_info WHERE foundry_id = ?').run(FOUNDRY)
}
await cleanup()
const t0 = now()
await db.prepare('INSERT INTO foundry_info (foundry_id, database_name, updated_at) VALUES (?, ?, ?)').run(FOUNDRY, DBN, t0)
await db.prepare(`INSERT INTO design (id, foundry_id, foundry_name, line_id, line_name, name, status, published_version_id, created_by, created_at, updated_at)
  VALUES (?, ?, 'Test foundry', ?, 'Test line', 'Alert test', 'published', ?, 'test', ?, ?)`).run(LOOP, FOUNDRY, LINE, VER, t0, t0)
const layout = {
  DOC: {
    blocks: [{ id: 'b1', type: 'muller', name: 'Muller 1', x: 0, y: 0, w: 60, h: 60, props: {}, tags: [{ id: 'T1' }] }],
    eng: { rules: [], teams: [
      { id: 'q', name: 'Quality', recips: [{ email: 'quality@plant.test', on: true }] },
      { id: 's', name: 'Shift in-charge', recips: [{ email: 'shift@plant.test', on: true }] },
      { id: 'p', name: 'Production head', recips: [{ email: 'head@plant.test', on: true }] },
    ] },
    route: { rules: [{ id: 'r1', teams: ['Quality'], on: true, sev: 1 }], set: { cleared: true, repeatMin: 30 } },
    tk: { set: { days: 1, owner: 'Quality', esc1: 'Shift in-charge', esc2: 'Production head' } },
  },
  REG: { T1: { id: 'T1', desc: 'Compactability', short: 'Compactability', unit: '%', d: 1, ...T, link: { src: 'customer', db: DBN, table: 'sand', col: 'compact' } } },
}
await db.prepare('INSERT INTO design_version (id, design_id, version, layout, created_by, created_at) VALUES (?, ?, 1, ?, ?, ?)')
  .run(VER, LOOP, JSON.stringify(layout), 'test', t0)

const outbox = []
mailer.useTransportForTests({ sendMail: async m => { outbox.push(m); return { messageId: 'x' } } })
mailer.forgetAllowed()
const step = async (value, minutes = 1) => {
  reading = value
  clock += minutes * 60_000
  forgetValues()
  forgetHealth()
  await cycle()
}
const subjects = () => outbox.map(m => m.subject)
const stateRow = async () => db.prepare('SELECT doc FROM alert_state WHERE design_id = ? AND alert_key = ?').get(LOOP, 'lim:T1')
const tickets = async () => db.prepare('SELECT * FROM alert_ticket WHERE design_id = ?').all(LOOP)

console.log('LIMITS')
await step(50)
check('a normal value raises nothing', outbox.length === 0 && !(await stateRow()), subjects())

await step(62)
const s1 = await stateRow()
check('past High: a Warning alert is on and saved', s1 && JSON.parse(s1.doc).sev === 2, s1)
check('a Warning is not emailed', !subjects().some(s => /\[(Warning|Critical)\]/.test(s)), subjects())
const tk1 = await tickets()
check('a Warning counts ticket days: a ticket opens (rule: 1 day)', tk1.length === 1 && JSON.parse(tk1[0].doc).prio === 'Medium', tk1.map(r => r.doc))
check('the ticket owner is emailed', subjects().some(s => /Ticket .* recurring/.test(s)), subjects())

await step(75)
check('past High-High: Critical is emailed once', subjects().filter(s => s.startsWith('[Critical]')).length === 1, subjects())

console.log('SAVED STATE')
resetAlertChecker() // as a restart: the in-memory state is gone
await step(75)
check('after a restart the alert carries on: no second Critical email', subjects().filter(s => s.startsWith('[Critical]')).length === 1, subjects())
check('and it is still saved as on', !!(await stateRow()))

console.log('NO DATA')
await step(undefined, 1)
await step(undefined, 3) // the reading has not come back for 4 min
check('a reading that stops arriving does not count as back to normal', !subjects().some(s => s.startsWith('[Back to normal]')) && !!(await stateRow()), subjects())

console.log('DEADBAND')
await step(59.8)
check('just inside High (within the deadband) the alert stays on', !!(await stateRow()) && !subjects().some(s => s.startsWith('[Back to normal]')), subjects())
await step(55)
check('well inside: it clears, "Back to normal" is emailed, the state row goes', subjects().some(s => s.startsWith('[Back to normal]')) && !(await stateRow()), subjects())

console.log('TICKET ESCALATION')
const before = outbox.length
await step(55, 5 * 60) // 5 h later: the Medium ticket's 4 h response time has passed
const esc1 = outbox.slice(before)
check('response time missed: the first escalation team is emailed', esc1.some(m => /not acknowledged in time/.test(m.subject) && m.to === 'shift@plant.test'), esc1.map(m => [m.subject, m.to]))
const tkDoc = JSON.parse((await tickets())[0].doc)
check('the ticket records the escalation', tkDoc.esc === 1 && tkDoc.mailedEsc === 1 && tkDoc.hist.some(h => /escalated to Shift in-charge/.test(h.text)), tkDoc)
const n1 = outbox.length
await step(55, 1)
check('it is emailed only once', outbox.length === n1, subjects().slice(n1))
await step(55, 70 * 60) // past the 72 h fix time
check('fix time missed: the second escalation team is emailed', outbox.slice(n1).some(m => /Overdue ticket/.test(m.subject) && m.to === 'head@plant.test'), subjects().slice(n1))

await cleanup()
await close()
sandman.close()
Date.now = realNow
console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
