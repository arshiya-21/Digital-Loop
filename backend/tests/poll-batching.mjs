/**
 * The poll reads a table once, not once per reading — and reads it correctly.
 *
 * `latestValues` used to ask for each reading on its own, in a loop over one
 * connection: a loop with 128 readings sent 128 statements and waited for each
 * before sending the next. Beside the server that is milliseconds; through an
 * SSH tunnel to a plant at 40 ms round trip it is five seconds of every poll,
 * and the canvas fills a reading at a time while somebody watches.
 *
 * Readings that agree on table, ordering and row filter are now one statement
 * selecting many columns. That is a real saving and a real risk: a grouping
 * mistake hands readings each other's values, silently, and a chart of the
 * wrong column still looks like a chart. So this checks both halves — how many
 * statements went out, and that every reading got its own number.
 *
 * Needs a MySQL to write a fixture into, which `api-test.mjs` deliberately does
 * not use, so it lives in its own file. Without credentials it says so and
 * stops rather than passing silently.
 *
 *     DL_DB_USER=… DL_DB_PASSWORD=… node tests/poll-batching.mjs
 */
import mysql from 'mysql2/promise'
import { seal, sealingAvailable } from '../src/services/secrets.js'
import { latestValues, newestShape } from '../src/services/db-connect.js'

let passed = 0
let failed = 0

function check(label, condition, detail) {
  if (condition) {
    passed += 1
    console.log(`  PASS  ${label}`)
    return
  }
  failed += 1
  console.log(`  FAIL  ${label}${detail === undefined ? '' : ` :: ${JSON.stringify(detail)}`}`)
}

if (!process.env.DL_DB_USER) {
  console.error('This test needs a MySQL account: set DL_DB_USER and DL_DB_PASSWORD.')
  process.exit(1)
}
if (!sealingAvailable()) {
  console.error('This test needs DL_SECRET_KEY, which is how a stored password is sealed.')
  process.exit(1)
}

const cfg = {
  host: process.env.DL_DB_HOST || '127.0.0.1',
  port: Number(process.env.DL_DB_PORT) || 3306,
  user: process.env.DL_DB_USER,
  password: process.env.DL_DB_PASSWORD || '',
  database: process.env.DL_DB_NAME || 'digital_loop',
}

const db = await mysql.createConnection(cfg)

/*
 * Named to sort first. The catalogue is capped at a few thousand columns and
 * stops where it stops, so a fixture late in the alphabet on a database with
 * a hundred tables is a fixture the schema read never reaches.
 */
const WIDE = 'aaa_poll_wide'
const NARROW = 'aaa_poll_narrow'
const COLUMNS = 20

const HIST = 'aaa_poll_hist'
const drop = async () => {
  await db.query(`DROP TABLE IF EXISTS ${HIST}`)
  await db.query(`DROP TABLE IF EXISTS ${WIDE}`)
  await db.query(`DROP TABLE IF EXISTS ${NARROW}`)
}

await drop()
await db.query(
  `CREATE TABLE ${WIDE} (pkey INT AUTO_INCREMENT PRIMARY KEY, ts DATETIME, line VARCHAR(8), ` +
  Array.from({ length: COLUMNS }, (_, i) => `c${i} DOUBLE`).join(', ') + ')')
await db.query(`CREATE TABLE ${NARROW} (pkey INT AUTO_INCREMENT PRIMARY KEY, ts DATETIME, gcs DOUBLE)`)

/*
 * Two lines of rows, five each, with values far apart.
 *
 * The row filter is the part most likely to be got wrong by grouping — a
 * reading filtered to L2 joining the unfiltered group would answer with L1's
 * number and look perfectly reasonable. Nine hundred apart, it would not.
 */
for (const [line, base] of [['L1', 100], ['L2', 900]]) {
  for (let r = 0; r < 5; r += 1) {
    await db.query(
      `INSERT INTO ${WIDE} (ts, line, ` +
      Array.from({ length: COLUMNS }, (_, i) => `c${i}`).join(', ') +
      `) VALUES (DATE_ADD(NOW(), INTERVAL ${r} SECOND), ?, ` +
      Array.from({ length: COLUMNS }, () => '?').join(', ') + ')',
      [line, ...Array.from({ length: COLUMNS }, (_, i) => base + i + r)])
  }
}
await db.query(`INSERT INTO ${NARROW} (ts, gcs) VALUES (NOW(), 7.77)`)

const connection = {
  id: 'poll-batching',
  engine: 'mysql',
  host: cfg.host,
  port: cfg.port,
  username: cfg.user,
  password: seal(cfg.password),
  database_name: cfg.database,
  tunnel_host: null,
  label: 'poll-batching',
}

const readings = [
  // Twenty on one table, newest row, no filter: the group this exists for.
  ...Array.from({ length: COLUMNS }, (_, i) =>
    ({ id: `T${i}`, table: WIDE, column: `c${i}`, timeColumn: 'ts' })),
  // The same table, filtered to the other line — a group of its own.
  { id: 'F0', table: WIDE, column: 'c0', timeColumn: 'ts', keyColumn: 'line', keyOp: '=', keyValue: 'L2' },
  { id: 'F1', table: WIDE, column: 'c1', timeColumn: 'ts', keyColumn: 'line', keyOp: '=', keyValue: 'L2' },
  // A second table.
  { id: 'G', table: NARROW, column: 'gcs', timeColumn: 'ts' },
  // A written statement, which answers for itself and nothing else.
  { id: 'Q', sql: `SELECT gcs, ts FROM ${NARROW} ORDER BY ts DESC LIMIT 1` },
  // The same column as T0, under a second reading: the aliases must not clash.
  { id: 'D1', table: WIDE, column: 'c0', timeColumn: 'ts' },
  /*
   * Written statements of the plain shape Preview data saves. Each one is the
   * table and column it names, so it joins that table's statement instead of
   * being a statement — and a two-thousand-row fetch — of its own.
   */
  { id: 'W3', sql: `SELECT \`c3\` AS \`W3\`, \`ts\` AS \`datetime\` FROM \`${WIDE}\` ORDER BY \`datetime\` DESC LIMIT 2000` },
  { id: 'WF', sql: `SELECT \`c2\`, \`ts\` FROM \`${WIDE}\` WHERE \`line\` = 'L2' ORDER BY \`ts\` DESC LIMIT 2000` },
  // Not the plain shape — an expression — so it still runs as written.
  { id: 'X', sql: `SELECT c5 * 2, ts FROM ${WIDE} ORDER BY ts DESC LIMIT 2000` },
]

/** The newest row is the fifth, so every value carries `+ 4`. */
const expected = { G: 7.77, Q: 7.77, F0: 904, F1: 905, D1: 104, W3: 107, WF: 906, X: 218 }
for (let i = 0; i < COLUMNS; i += 1) expected[`T${i}`] = 100 + i + 4

const statements = async () => {
  const [[status]] = await db.query("SHOW GLOBAL STATUS LIKE 'Com_select'")
  return Number(status.Value)
}

// Once to warm the schema cache, which is a read of its own and not the
// subject — see `schemaFor`.
await latestValues(connection, readings)

const before = await statements()
const answer = await latestValues(connection, readings)
// Less the `SHOW GLOBAL STATUS` this very line runs.
const sent = (await statements()) - before - 1

const wrong = Object.entries(expected).filter(([id, want]) =>
  Math.abs(Number(answer.values[id]?.value) - want) > 1e-9)

check('every reading gets its own value', wrong.length === 0,
  wrong.map(([id, want]) => ({ id, want, got: answer.values[id]?.value })))
check('and none of them reports an error', Object.keys(answer.errors).length === 0, answer.errors)

/*
 * Four statements for twenty-eight readings: the unfiltered wide table (with
 * W3 folded in), the wide table filtered to L2 (with WF), the narrow table
 * (with Q folded in), and X, which is not the plain shape. Asserted as an
 * upper bound — a future grouping may do better, and the point is that it
 * never goes back to one per reading.
 */
check(`twenty-eight readings cost four statements, not twenty-eight (sent ${sent})`,
  sent > 0 && sent <= 4, sent)

/*
 * A row filter is never grouped away.
 *
 * Checked separately from the values above because this is the mistake that
 * would be invisible on a plant: L2's readings answering with L1's numbers is
 * a chart of the wrong line, drawn confidently.
 */
check('a filtered reading keeps its own filter',
  Number(answer.values.F0?.value) === 904 && Number(answer.values.F1?.value) === 905,
  { F0: answer.values.F0?.value, F1: answer.values.F1?.value })

/* --------------------- the badge and the chart agree about "newest" ---*/

/*
 * A reading whose "Newest by" is a merged date and time.
 *
 * This read used only the first half of the pair, so `ORDER BY \`date\` DESC
 * LIMIT 1` found the newest *day* and then whichever row of that day the
 * engine felt like — while the chart ordered by the two read as one moment
 * and found the actual newest. Two different rows for one reading.
 *
 * On the plant that showed as a chart with thirty-nine records beside a
 * value that was blank, because the row the badge landed on had nothing in
 * that column. The fixture below is that shape exactly: the last row of the
 * day carries the reading, an earlier one of the same day is empty.
 */
const PAIRED = 'aaa_poll_paired'
await db.query(`DROP TABLE IF EXISTS ${PAIRED}`)
await db.query(`CREATE TABLE ${PAIRED} (
  pkey INT AUTO_INCREMENT PRIMARY KEY, bentonite_actual DOUBLE,
  \`date\` DATE, \`time\` TIME)`)

/*
 * Inserted newest-first, so a database returning rows in storage order hands
 * back the empty one — which is what made this show up at all.
 */
await db.query(`INSERT INTO ${PAIRED} (bentonite_actual, \`date\`, \`time\`) VALUES
  (NULL, '2026-10-28', '08:00:00'),
  (17.5, '2026-10-28', '12:00:00'),
  (18.5, '2026-10-28', '23:59:23'),
  (99.9, '2026-10-27', '23:59:59')`)

const pairedReading = {
  id: 'P',
  table: PAIRED,
  column: 'bentonite_actual',
  timeColumn: 'date',
  timeColumn2: 'time',
}

const paired = await latestValues(connection, [pairedReading])
check('a reading ordered by a date and a time finds the newest moment',
  Math.abs(Number(paired.values.P?.value) - 18.5) < 1e-9,
  { got: paired.values.P?.value, want: 18.5, error: paired.errors.P })

/*
 * And it reports the moment, not midnight. A date half on its own would say
 * "Recorded 00:00" beside a value taken at ten to midnight.
 */
check('and reports the time of day with it',
  /23:59:23/.test(String(paired.values.P?.recordedAt || '')),
  paired.values.P?.recordedAt)

await db.query(`DROP TABLE IF EXISTS ${PAIRED}`)

/* ------------------------------- the connection is kept, not remade ---*/

/*
 * Reads reuse a connection instead of opening one each time.
 *
 * Every read used to connect and disconnect. Beside the server that is a few
 * milliseconds; through an SSH tunnel to a plant it is a TCP connect and a
 * multi-step handshake before a byte of the query is sent, on every poll and
 * every chart — and then torn down so the next read can do it again.
 *
 * Counted rather than timed, because a count is the same on every machine:
 * MySQL's `Connections` status is how many times anything has connected, so
 * a run of reads that adds none to it is a run that reused what it had.
 */
const connections = async () => {
  const [[status]] = await db.query("SHOW GLOBAL STATUS LIKE 'Connections'")
  return Number(status.Value)
}

// One read first, so the pool is open — the first read does pay a handshake.
await latestValues(connection, readings)

const openedBefore = await connections()
for (let i = 0; i < 5; i += 1) await latestValues(connection, readings)
// Less the two `SHOW GLOBAL STATUS` calls, which are this test's own.
const opened = (await connections()) - openedBefore - 1

check(`five more polls open no new connections (opened ${opened})`, opened <= 0, opened)

/*
 * And the values are still right after all that reuse — a connection handed
 * on in a bad state would show up here as the wrong numbers rather than as
 * an error.
 */
const reused = await latestValues(connection, readings)
const stillWrong = Object.entries(expected).filter(([id, want]) =>
  Math.abs(Number(reused.values[id]?.value) - want) > 1e-9)
check('and a reused connection still answers correctly', stillWrong.length === 0, stillWrong)

/*
 * A historian's "newest row of one address" statements, many of them: answered
 * by one combined statement (newestShape / newestOfKeys), each with its own
 * value and time, exactly as its own statement would answer.
 */
console.log('\nNEWEST ROW OF EACH KEY, COMBINED')
await db.query(`CREATE TABLE ${HIST} (mmid INT AUTO_INCREMENT PRIMARY KEY, entered DATETIME, address VARCHAR(45), string2 VARCHAR(45), KEY idx_address_mmid (address, mmid))`)
const ADDR = ['I1.0', 'I1.1', 'IW700', 'Q2.3', "O'Brien"]
for (let r = 0; r < 4; r += 1) {
  for (const [k, a] of ADDR.entries()) {
    await db.query(`INSERT INTO ${HIST} (entered, address, string2) VALUES (DATE_ADD('2026-12-18 10:00:00', INTERVAL ? MINUTE), ?, ?)`,
      [r * 10 + k, a, a === 'IW700' ? String(1000 * (r + 1)) : (r % 2 ? 'TRUE' : 'FALSE') + k])
  }
}
// One address that only ever had an older reading than the others' newest: still its own newest.
await db.query(`INSERT INTO ${HIST} (entered, address, string2) VALUES ('2026-12-18 09:00:00', 'LATE', 'solo')`)
const lit = a => a.replace(/'/g, "''")
const hist = [
  ...ADDR.filter(a => a !== 'IW700').map((a, i) => ({ id: `H${i}`, sql: `SELECT string2 AS value, entered AS recorded_at FROM ${HIST} WHERE address = '${lit(a)}' ORDER BY mmid DESC LIMIT 1;` })),
  { id: 'HX', sql: `SELECT ROUND(CAST(string2 AS DECIMAL(10,2)) / 27648 * 100, 1) AS value, entered AS recorded_at FROM ${HIST} WHERE address = 'IW700' ORDER BY mmid DESC LIMIT 1` },
  { id: 'HL', sql: `SELECT string2 AS value, entered AS recorded_at FROM ${HIST} WHERE address = 'LATE' ORDER BY mmid DESC LIMIT 1` },
  { id: 'HN', sql: `SELECT string2 AS value, entered AS recorded_at FROM ${HIST} WHERE address = 'NOPE' ORDER BY mmid DESC LIMIT 1` },
  // Not the plain shape: left to its own statement.
  { id: 'HC', sql: `SELECT COUNT(*) AS value, MAX(entered) AS recorded_at FROM ${HIST} WHERE address = 'I1.0' ORDER BY mmid DESC LIMIT 1` },
]
const want = {}
for (const h of hist) {
  const [rows] = await db.query(h.sql)
  want[h.id] = rows[0] ? { value: rows[0].value, at: rows[0].recorded_at } : null
}
const got = await latestValues(connection, hist)
const wrongH = hist.filter(h => {
  const w = want[h.id], g = got.values[h.id]
  if (!w) return g !== null || !got.errors[h.id]
  const wv = Number.isFinite(Number(w.value)) && String(w.value).trim() !== '' ? Number(w.value) : String(w.value)
  return !g || String(g.value) !== String(wv) || new Date(g.recordedAt).getTime() !== new Date(w.at).getTime()
}).map(h => [h.id, want[h.id], got.values[h.id], got.errors[h.id]])
check('every reading answers as its own statement would (value and time)', wrongH.length === 0, wrongH)
check('an address with no rows says so', got.values.HN === null && /no rows/.test(got.errors.HN || ''), [got.values.HN, got.errors.HN])
check('the combined ones go in one statement (2 here: combined + the COUNT)', got.timing.queries === 2, got.timing)
check('the plain shape is recognised, with its expression and key', !!newestShape(hist[0].sql) && newestShape(hist[4].sql)?.keyValue === 'IW700' && newestShape(hist[3].sql)?.keyValue === "O'Brien")
check('anything else keeps its own statement', [
  `SELECT COUNT(*) AS value, entered AS recorded_at FROM t WHERE a = 'x' ORDER BY id DESC LIMIT 1`,
  `SELECT (SELECT 1) AS value, entered AS recorded_at FROM t WHERE a = 'x' ORDER BY id DESC LIMIT 1`,
  `SELECT v AS value, entered AS recorded_at FROM t WHERE a = 'x' ORDER BY id ASC LIMIT 1`,
  `SELECT v AS value, entered AS recorded_at FROM t WHERE a = 'x' AND b = 1 ORDER BY id DESC LIMIT 1`,
  `SELECT v AS value, entered AS recorded_at FROM t WHERE a = 'x' ORDER BY id DESC LIMIT 2`,
  `SELECT v AS value, entered AS recorded_at FROM t WHERE a = 'x\\' ORDER BY id DESC LIMIT 1`,
  `SELECT v AS value, entered AS recorded_at FROM t JOIN u ON 1 WHERE a = 'x' ORDER BY id DESC LIMIT 1`,
  `SELECT v AS value, entered AS recorded_at FROM t WHERE a = 'x' ORDER BY id DESC LIMIT 1; DROP TABLE t`,
].every(s => newestShape(s) === null))

await drop()
await db.end()

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
