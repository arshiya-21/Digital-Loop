/**
 * Digital Loop's own outgoing mail (services/mailer.js): who may be emailed,
 * what is sent, what is refused and why. Runs in-process with a fake mail
 * transport — nothing leaves the machine. Needs DL_DB_USER / DL_DB_PASSWORD.
 */
process.env.DL_SMTP_HOST = 'smtp.test.invalid'
process.env.DL_SMTP_PORT = '465'
process.env.DL_SMTP_USER = 'alerts@digitalloop.test'
process.env.DL_SMTP_PASSWORD = 'not-a-real-password'

const { config } = await import('../src/config/index.js')
const { init, close, db, now } = await import('../src/config/db.js')
const mailer = await import('../src/services/mailer.js')

let passed = 0, failed = 0
const check = (label, ok, detail) => {
  if (ok) { passed++; console.log(`  PASS  ${label}`) } else { failed++; console.log(`  FAIL  ${label} :: ${JSON.stringify(detail)?.slice(0, 300)}`) }
}

await init()
const FOUNDRY = 'mailtest-f', LINE = 'mailtest-l', LOOP = 'dsg_mailtest00000000001', VER = 'ver_mailtest00000000001'
const cleanup = async () => {
  await db.prepare('DELETE FROM design WHERE id = ?').run(LOOP)
}
await cleanup()

const t = now()
await db.prepare(`INSERT INTO design (id, foundry_id, foundry_name, line_id, line_name, name, status, published_version_id, created_by, created_at, updated_at)
  VALUES (?, ?, 'Test foundry', ?, 'Test line', 'Mail test', 'published', ?, 'test', ?, ?)`).run(LOOP, FOUNDRY, LINE, VER, t, t)
const layout = { DOC: { blocks: [], eng: { teams: [
  { id: 't1', name: 'Quality', recips: [{ email: 'Quality.Lead@plant.test', on: true }] },
  { id: 't2', name: 'Shift', email: 'shift@plant.test, night@plant.test' },
] } }, REG: {} }
await db.prepare('INSERT INTO design_version (id, design_id, version, layout, created_by, created_at) VALUES (?, ?, 1, ?, ?, ?)')
  .run(VER, LOOP, JSON.stringify(layout), 'test', t)
await db.prepare(`INSERT INTO maint_store (design_id, id, data, rev, deleted, updated_by, updated_at) VALUES (?, 'orbix-mnt-v2', ?, 1, 0, 'test', ?)`)
  .run(LOOP, JSON.stringify({
    users: [{ name: 'Vedank Paliwal', email: 'vedank@plant.test', role: 'tech', active: true }, { name: 'No Mail', email: '', active: true }],
    events: [{ k: 'asg', to: ['Technician (assigned)'], mails: ['Extra@Outside.test'] }],
  }), t)

console.log('WHO MAY BE EMAILED')
mailer.forgetAllowed()
const allowed = await mailer.allowedRecipients(FOUNDRY, LINE)
check('Master Data users are allowed', allowed.has('vedank@plant.test'), [...allowed])
check('an email alert\'s extra address is allowed, lower-cased', allowed.has('extra@outside.test'), [...allowed])
check('alert team recipients and listed team emails are allowed', ['quality.lead@plant.test', 'shift@plant.test', 'night@plant.test'].every(e => allowed.has(e)), [...allowed])
check('another line has none of them', (await mailer.allowedRecipients(FOUNDRY, 'other-line')).size === 0)

console.log('SENDING')
const outbox = []
mailer.useTransportForTests({ sendMail: async m => { outbox.push(m); return { messageId: 'x' } } })
const r = await mailer.sendMail({ foundry: FOUNDRY, line: LINE, to: ['VEDANK@plant.test', 'quality.lead@plant.test', 'stranger@else.test', 'not an email'], subject: 'WO-1 assigned\r\nBcc: x@y.z', text: 'Bearing <check>' })
check('allowed addresses are sent, each its own email', r.via === 'Digital Loop' && r.sent.length === 2 && outbox.length === 2 && outbox.every(m => !Array.isArray(m.to)), r)
check('an address outside the line\'s setup is refused, with the reason', r.refused['stranger@else.test'] === "not in this line's Digital Loop setup", r.refused)
check('a value that is not an address is refused', r.refused['not an email'] === 'not an email address', r.refused)
check('the From is Digital Loop\'s account', outbox[0].from === config.smtp.from && config.smtp.from === 'alerts@digitalloop.test', outbox[0].from)
check('a subject cannot carry a header', !/[\r\n]/.test(outbox[0].subject), outbox[0].subject)
check('the HTML part escapes the text', outbox[0].html.includes('&lt;check&gt;') && outbox[0].text.startsWith('Bearing <check>'), outbox[0].html)

console.log('WHEN THE MAIL SERVER FAILS')
mailer.useTransportForTests({ sendMail: async () => { throw Object.assign(new Error('550 mailbox unavailable'), { code: 'EENVELOPE', response: '550 mailbox unavailable' }) } })
const bounced = await mailer.sendMail({ foundry: FOUNDRY, line: LINE, to: ['vedank@plant.test'], subject: 's', text: 't' })
check('a refusal by the mail server is reported per address', bounced.sent.length === 0 && /did not accept it: 550/.test(bounced.refused['vedank@plant.test']), bounced)
mailer.useTransportForTests({ sendMail: async () => { throw Object.assign(new Error('Invalid login'), { code: 'EAUTH' }) } })
let down = null
try { await mailer.sendMail({ foundry: FOUNDRY, line: LINE, to: ['vedank@plant.test', 'shift@plant.test'], subject: 's', text: 't' }) } catch (error) { down = error }
check('a mail server that cannot be used is a 503, so callers retry', down?.status === 503 && /Invalid login/.test(down.message), down?.message)

console.log('MAINTENANCE')
const { sendMaintMail } = await import('../src/services/maint-mail.js')
mailer.useTransportForTests({ sendMail: async () => { throw Object.assign(new Error('Invalid login'), { code: 'EAUTH' }) } })
const loop = { id: LOOP, foundry_id: FOUNDRY, line_id: LINE }
const mail = { event: 'asg', to: ['Vedank Paliwal <vedank@plant.test>'], subject: 'WO-9 assigned to you', body: 'Go', wo: 'WO-9' }
const first = await sendMaintMail(loop, mail)
mailer.useTransportForTests({ sendMail: async () => ({ messageId: 'ok' }) })
const again = await sendMaintMail(loop, mail)
check('an email that failed can be sent again at once (not held as a duplicate)', !!first.error && !again.duplicate && again.sent[0] === 'vedank@plant.test', { first, again })
check('one that went out is not sent twice', (await sendMaintMail(loop, mail)).duplicate === true)

console.log('TEST EMAIL (Administration)')
const sentTest = []
mailer.useTransportForTests({ sendMail: async m => { sentTest.push(m); return { messageId: 't' } } })
const tm = await mailer.sendTestMail({ foundry: FOUNDRY, line: LINE, to: 'Someone@Anywhere.test', by: 'Plant Admin' })
check('a test email goes to any address, not only the line\'s setup', tm.sent[0] === 'someone@anywhere.test' && tm.via === 'Digital Loop', tm)
check('its text is the server\'s own, naming who asked', sentTest[0]?.subject === 'Digital Loop test email' && /Requested by : Plant Admin/.test(sentTest[0].text), sentTest[0])
check('a bad address is refused, not sent', (await mailer.sendTestMail({ foundry: FOUNDRY, line: LINE, to: 'nope' })).refused.nope === 'not an email address' && sentTest.length === 1)
mailer.useTransportForTests({ sendMail: async () => { throw Object.assign(new Error('Invalid login'), { code: 'EAUTH', response: '535 Authentication Failed' }) } })
const tf = await mailer.sendTestMail({ foundry: FOUNDRY, line: LINE, to: 'someone@anywhere.test' })
check('a failed test says the mail server\'s reason instead of throwing', tf.sent.length === 0 && /535 Authentication Failed/.test(tf.refused['someone@anywhere.test']), tf)
check('the status names Digital Loop and the account, never the password', (s => s.via === 'Digital Loop' && s.from === 'alerts@digitalloop.test' && !JSON.stringify(s).includes('not-a-real-password'))(mailer.mailStatus()), mailer.mailStatus())

mailer.useTransportForTests(null)
await cleanup()
await close().catch(() => {})
console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
