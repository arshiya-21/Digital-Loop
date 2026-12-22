import { api, ApiError } from './api.mjs'
import { peek } from './studio.mjs'
import { isAdmin } from './session.mjs'

/**
 * Real readings, in place of the studio's simulated ones.
 *
 * The studio invents a plausible number for every reading so a loop can be
 * drawn and demonstrated before anything is connected. That is the right
 * default and it stays: a reading nobody has linked to a column still moves,
 * and is marked **Demo** so nobody mistakes it for the plant.
 *
 * A reading that *is* linked to the foundry's database is taken over here. The
 * drawing does not change — same equipment, same positions, same limits — only
 * where the number comes from:
 *
 *     linked     the last record SandMan read, marked Live, with its own
 *                date and time
 *     unlinked   the simulation, marked Demo
 *     stale      the last real record, kept on screen and marked grey,
 *                because SandMan is not answering
 *
 * **The browser never talks to SandMan.** It asks this service for one loop's
 * values; the service decides from the session and the stored layout which
 * columns that means, and asks SandMan itself. Nothing here sends a foundry, a
 * line, a table or a column, and there is no endpoint that would accept one.
 *
 * ## Reaching into the studio
 *
 * `VAL` and `REG` are declared `const` at the top level of a classic script.
 * That does not put them on `window` — but it does put them in the global
 * lexical environment, which anything evaluated in global scope can see. So
 * `new Function('return VAL')()` reaches them, and the handful of functions
 * this needs to wrap (`simTick`, `ccData`, `chipFor`, `liveText`) are ordinary
 * top-level declarations and therefore on `window` already.
 *
 * That is the whole of the coupling, and it is deliberately all in this file:
 * the studio is vendored and replaced wholesale on every drop, so nothing of
 * ours is spliced into it.
 */

/**
 * How often to ask SandMan whether anything changed: every thirty seconds.
 *
 * Nothing here reads every second — that is the studio's simulation, which
 * ticks at 1 Hz because it is drawing a plausible curve.
 *
 * A poll that finds the same record does nothing: no history point, no redraw.
 * And a loop with no linked readings is not polled at all. So the cost of the
 * shorter interval is one small request per open studio, which is what makes
 * it affordable — the thing that used to be expensive was asking about loops
 * that had nothing to ask about.
 *
 * **This is deliberately the same as the server's cache window**
 * (`sandman.valuesCacheMs`). The cache is what makes many open studios cost
 * one read of the foundry's database; a poll faster than the cache would be
 * served the same bytes again, and a slower one would let the entry expire
 * unused. If one is changed the other should change with it.
 */
const POLL_MS = 30_000

/** The studio's name for "linked to the foundry's own database". */
const CUSTOMER = 'customer'

const VAL = () => peek('VAL')
const REG = () => peek('REG')

/* ------------------------------------------------------------- the state ---*/

/** The loop being watched, or null when nothing is open. */
let loopId = null

/**
 * The demo loop (index.mjs › showDemo) is not stored, so it has no id. Its
 * readings are read by the server from the demo file itself — see
 * GET /live/demo-values — and it has no stored history or charts to ask for.
 */
export const DEMO_LOOP = 'demo'
const stored = () => !!loopId && loopId !== DEMO_LOOP
let timer = null

/**
 * tagId → the last record seen, plus the moment it was recorded.
 *
 * `stamp` is what decides whether a poll brought something new. Without it
 * every poll would push the same record onto the history again and a chart of
 * one lab result an hour would look like a reading every thirty seconds.
 */
const records = new Map()

/** True when the last poll could not reach SandMan. */
let stale = false

/**
 * Whether *this* reading is a last-known one, rather than the whole loop.
 *
 * `stale` means SandMan did not answer, and it arrives as one flag for the
 * loop — but a loop holds readings from two places. A reading on a database
 * registered here is read by this service directly and knows nothing about
 * SandMan, so when SandMan is down it is still live and still correct.
 *
 * Marking those stale too put "Last known reading — SandMan is not answering"
 * under a bentonite value that its own database had just answered for in
 * under a second. The reading was fine; the label was about something else
 * entirely, and it is the kind of label that sends somebody to check a
 * database that was never involved.
 *
 * `conn_…` on the link is how a reading says this service does the reading.
 */
const staleFor = id =>
  stale && !/^conn_/.test(String((REG() || {})[id]?.link?.src || ''))
/** Why the readings are not live, when they are not. */
let reason = ''

/** Per-tag problems SandMan reported — "unknown column" and the like. */
const problems = new Map()

/**
 * Is this reading one we are driving?
 *
 * The link decides it, not whether a poll has happened yet. Asking "have we a
 * record for it" meant a reading linked to the foundry's database said **Not
 * linked** until the first value arrived — and said it for good if the column
 * never answered. That is the one thing the chip must never get wrong: it sent
 * people back to re-link a reading that was already linked.
 *
 * `records` and `problems` stay in the test as well, so a reading SandMan
 * answered for is still counted as ours even if the document has since been
 * edited underneath it.
 */
/**
 * A source this service reads: the foundry's own database, or one registered
 * here. Both are answered by `/live/values`, so both are ours to drive.
 */
const readable = source => source === CUSTOMER || /^conn_/.test(String(source || ''))
const linkedToPlant = id => readable((REG() || {})[id]?.link?.src)
const isLinked = id => linkedToPlant(id) || records.has(id) || problems.has(id)

/** Every reading in the open document that points at the foundry's database. */
function linkedIds() {
  const reg = REG() || {}
  return Object.keys(reg).filter(id => readable(reg[id]?.link?.src))
}

/* ------------------------------------------------- when a record arrives ---*/

/**
 * The moment a record was taken, in milliseconds.
 *
 * `date` + `time` is what the plant recorded and what an operator recognises.
 * `recordedAt` is the fallback for a table that keeps only a timestamp. A
 * record with neither is placed at "now", because a point with no time at all
 * cannot go on a chart.
 */
function momentOf(record) {
  if (record.date) {
    const stamp = Date.parse(`${record.date}T${record.time || '00:00:00'}`)
    if (Number.isFinite(stamp)) return stamp
  }
  const fallback = Date.parse(record.recordedAt || '')
  return Number.isFinite(fallback) ? fallback : Date.now()
}

/** A record's identity, for telling a new reading from the same one again. */
const stampOf = record =>
  `${record.date || ''}|${record.time || ''}|${record.recordedAt || ''}|${record.value}`

/**
 * Write one record into the studio's value store.
 *
 * `v` is what everything on the canvas reads; `x` is the simulation's target,
 * set to the same thing so that if this reading is ever unlinked it carries on
 * from the real value rather than jumping.
 *
 * The history is only appended to when the record actually changed. The first
 * real record also clears whatever the simulation had seeded, so a chart of a
 * linked reading contains plant data and nothing else.
 */
/*
 * Text readings changed in this batch of records.
 *
 * `setTagText` redraws the whole plant for every reading it is given, and the
 * first answer changes every text reading at once: on a real line that was a
 * 3-second freeze, enough for the browser's "Page not responding". The texts
 * are set as they arrive and the plant is redrawn once, by `flushText`.
 */
let textMoved = false
const setText = (id, text) => {
  const reg = peek('REG')
  if (reg?.[id]) { reg[id].txt = text; textMoved = true; return }
  window.setTagText?.(id, text)
}
function flushText() {
  if (!textMoved) return
  textMoved = false
  try { window.renderAll?.() } catch { /* the studio redraws on its own timer too */ }
}

function writeRecord(id, record) {
  const values = VAL()
  if (!values) return false

  const previous = records.get(id)
  const stamp = stampOf(record)
  // The same record again. Nothing to write, nothing to redraw — which is the
  // usual case, because a poll is far faster than the plant records.
  if (previous && previous.stamp === stamp) return false

  window.ensureVal?.(id)
  const slot = values[id]
  if (!slot) return false

  const number = typeof record.value === 'number' && Number.isFinite(record.value)
    ? record.value
    : null

  /*
   * A text column — a pattern name, a batch number, a grade.
   *
   * As of v9.40 the studio has a tag type for these and one place that draws
   * them (`tagTxt`), reached through `setTagText`. Using it means a text
   * reading appears on the drawing, in Properties and on the value widgets
   * exactly like any other; writing the string onto `VAL` by hand, as this
   * did before that existed, put it somewhere nothing looked at.
   *
   * It is still not a point on a chart, and must not become NaN on one.
   */
  if (number === null) {
    const text = record.value == null ? '' : String(record.value)
    if (typeof window.setTagText === 'function') setText(id, text)
    else slot.text = text
    // A pattern name is not a point on a chart. Anything the simulation left
    // in this reading's history before the first record arrived is not one
    // either, so the series goes rather than being charted as if it were.
    slot.h = []
  } else {
    // Back to a number: clear any text this reading was showing, or the
    // studio would keep drawing the old string over the new value.
    delete slot.text
    if (peek('REG')?.[id]?.txt) setText(id, '')
    slot.v = number
    slot.x = number
    // The simulation seeded 300 invented points. The first real record is
    // where this reading's history actually begins.
    if (!previous) slot.h = []
    slot.h.push({ t: momentOf(record), v: number })
    if (slot.h.length > 900) slot.h.shift()
  }

  // seenAt: when this browser saw the record change — the clock the NO DATA
  // alarm goes by, because the plant's own time can be in another time zone.
  records.set(id, { ...record, stamp, at: momentOf(record), seenAt: Date.now() })
  return true
}

/** When the newest record arrived, for "last changed" as against "last asked". */
let lastChangeAt = null
/** When SandMan was last asked, whatever the answer was. */
let lastCheckAt = null

/* --------------------------------------------------------------- polling ---*/

/*
 * One poll out at a time.
 *
 * A read of the plant's database can take longer than the gap between asks —
 * the timer, coming back to the tab and a just-saved link all ask — and each
 * ask used to start its own read while the last was still out, so they piled
 * up on the same slow database. An ask that arrives mid-poll now waits for it
 * and asks once more when it is done, so whatever prompted it (a new link, a
 * different loop) is still answered — just not twice at once.
 */
/*
 * The last readings, kept in this browser for the next time the loop opens.
 *
 * A reload used to show "–" in every reading until the first answer came back
 * (a second or two on a busy plant database). The last good answer for each
 * loop is kept here and drawn the moment the loop opens — marked as the last
 * reading, not a live one — and the first poll replaces it.
 */
const KEEP_KEY = id => `dl-live-last:${id}`
const KEEP_MAX_AGE = 24 * 3600_000
function keepForNextTime(id, values) {
  if (!id || !values) return
  try { localStorage.setItem(KEEP_KEY(id), JSON.stringify({ at: Date.now(), values })) } catch { /* full or private: nothing kept */ }
}
let restoring = 0
function restoreLastReadings(id, tries = 0) {
  clearTimeout(restoring)
  if (!id || id === DEMO_LOOP || loopId !== id || lastCheckAt) return
  let kept = null
  try { kept = JSON.parse(localStorage.getItem(KEEP_KEY(id)) || 'null') } catch { kept = null }
  if (!kept?.values || Date.now() - kept.at > KEEP_MAX_AGE) return
  // The drawing is still being built: try again in a moment.
  if (!VAL() || !Object.keys(VAL()).length) {
    if (tries < 40) restoring = setTimeout(() => restoreLastReadings(id, tries + 1), 150)
    return
  }
  let any = false
  for (const [tag, record] of Object.entries(kept.values)) if (record && writeRecord(tag, record)) any = true
  flushText()
  if (!any) return
  stale = true
  reason = `Showing the last reading from ${new Date(kept.at).toLocaleTimeString('en-GB')} while the plant is read.`
  refreshChrome()
}

let polling = null
let pollAgain = false
function pollOnce() {
  if (polling) {
    pollAgain = true
    return polling
  }
  polling = pollNow().finally(() => {
    polling = null
    if (pollAgain) {
      pollAgain = false
      pollOnce()
    }
  })
  return polling
}

async function pollNow() {
  if (!loopId) return

  /*
   * Nobody is looking.
   *
   * A studio in a background tab, or on a terminal whose screen has gone to
   * sleep, does not need the plant's numbers — and will ask for them the
   * moment it comes back, because `visibilitychange` polls immediately. This
   * is what stops a forgotten tab reading the foundry's database all night.
   */
  if (document.visibilityState === 'hidden') return

  const wasStale = stale
  let changed = false

  try {
    const answer = await api.get(loopId === DEMO_LOOP
      ? '/live/demo-values'
      : `/live/values?loopId=${encodeURIComponent(loopId)}`)
    lastCheckAt = Date.now()
    stale = !!answer.stale
    reason = stale ? 'SandMan is not answering — showing the last reading.' : ''

    const hadProblems = problems.size
    problems.clear()
    for (const [id, why] of Object.entries(answer.errors || {})) problems.set(id, why)
    /*
     * Linked here, but the server was not asked about it.
     *
     * The server reads the stored layout, so a link that has not been saved
     * is not in it — and without this the reading would say "Reading…" for
     * ever, waiting for an answer nobody is going to give.
     */
    const answered = { ...(answer.values || {}), ...(answer.errors || {}) }
    for (const id of linkedIds()) {
      if (!(id in answered)) problems.set(id, 'Not read yet — this link is not in the saved loop. Save, then wait a moment.')
    }
    if (hadProblems !== problems.size) changed = true

    for (const [id, record] of Object.entries(answer.values || {})) {
      // `null` means the line has no record for that column yet. The reading
      // is still linked — it is simply empty, which is not the same as demo.
      if (record) {
        if (writeRecord(id, record)) changed = true
      } else if (!records.has(id)) {
        records.set(id, null)
        changed = true
      }
    }
    flushText()

    if (changed) lastChangeAt = Date.now()
    if (!stale && loopId !== DEMO_LOOP) keepForNextTime(loopId, answer.values)
  } catch (error) {
    /*
     * A 503 is SandMan being unreachable, which is expected and handled: keep
     * the last real values and mark them stale. Anything else is this service
     * failing, which is also no reason to put invented numbers on a plant
     * screen — so the readings stay where they are either way.
     */
    lastCheckAt = Date.now()
    stale = true
    reason = error instanceof ApiError && error.status === 503
      ? 'SandMan is not answering — showing the last reading.'
      : `Live readings are unavailable: ${error.message}`
  }

  /*
   * Redraw only when something is actually different.
   *
   * Most polls find the same record as the last one — a lab result changes per
   * shift, not per minute — and redrawing every badge on the canvas to show
   * the same numbers is work nobody asked for. Going stale, or coming back
   * from stale, is a change worth showing even when no value moved.
   */
  if (changed || stale !== wasStale) refreshChrome()

  /*
   * An open chart follows the plant, instead of being a photograph.
   *
   * The records behind a trend are read once, when it opens, and the window
   * is drawn from them for as long as it stays open — so a chart left on a
   * screen stops at the minute it was opened while the value above it goes
   * on moving. On a shop floor that is worse than no chart: it reads as the
   * process having gone flat.
   *
   * Re-read on the poll that found something new, and only then. A poll that
   * finds the same record it had last time has nothing to add to the chart
   * either, and this is a query against the plant's database.
   */
  const open = changed ? peek('trendTag') : null
  if (open && charts.has(open)) readTheWindow(open)
}

/**
 * Start or stop the timer according to whether there is anything to ask about.
 *
 * **A loop with no linked readings is not polled at all.** Every poll costs the
 * server a read of the design and a parse of its layout to discover the same
 * nothing, and a loop still being drawn can sit open for hours — a hundred
 * requests an evening, each one answered "no linked readings". There is no
 * reason to ask SandMan about a loop that names none of its columns.
 *
 * Called again whenever the document changes, so linking the first reading
 * starts the polling and unlinking the last one stops it.
 */
function schedule() {
  clearInterval(timer)
  timer = null
  if (!loopId) return

  if (!linkedIds().length) {
    // Nothing is linked. Drop anything held from a previous document so the
    // chips do not keep claiming readings this loop does not have.
    records.clear()
    problems.clear()
    return
  }

  pollOnce()
  timer = setInterval(pollOnce, POLL_MS)
}

/** Which loop is open, for anything that needs to name it in a request. */
export const watching = () => loopId

/** Start watching a loop. Safe to call again for the same one. */
export function start(id) {
  if (loopId === id && timer) return
  stop()
  loopId = id || null
  if (!loopId) return
  lastCheckAt = null
  restoreLastReadings(loopId)
  schedule()
}

/** Stop watching, and forget what was read. */
export function stop() {
  clearInterval(timer)
  clearTimeout(soon)
  timer = null
  loopId = null
  records.clear()
  problems.clear()
  stale = false
  reason = ''
}

/* ---------------------------------------------- keeping the simulation off ---
 *
 * `simTick` runs every second and rewrites every reading in `REG`, history
 * included. A linked reading has to survive that, and the tidiest way to do it
 * without touching the studio's source is to let the tick run and then put the
 * real values back — the alternative, a filtered copy of the tick, is a copy
 * of a function that changes with every drop.
 */

function guardSimulation() {
  const original = window.simTick
  if (typeof original !== 'function' || original.__dlGuarded) return

  const guarded = function simTickWithLiveReadings(...args) {
    const values = VAL() || {}
    const held = []
    for (const id of records.keys()) {
      const slot = values[id]
      if (slot) held.push([id, slot.v, slot.x, slot.h.length, slot.text])
    }

    original.apply(this, args)

    for (const [id, v, x, depth, text] of held) {
      const slot = values[id]
      if (!slot) continue
      slot.v = v
      slot.x = x
      if (text === undefined) delete slot.text
      else slot.text = text
      // The tick pushed a simulated point onto every reading's history.
      if (slot.h.length > depth) slot.h.length = depth
    }
  }

  guarded.__dlGuarded = true
  guarded.original = original
  window.simTick = guarded
}

/**
 * Re-decide whether to poll whenever the document changes.
 *
 * `changed()` is what the studio calls after every edit — it redraws and
 * persists. Linking the first reading to the foundry's database therefore
 * starts the polling within a moment, and unlinking the last one stops it,
 * without the integration having to watch for either specifically.
 *
 * Debounced, because an edit can call `changed()` several times in a row and
 * re-deciding is only worth doing once they have settled.
 */
function followDocumentChanges() {
  const original = window.changed
  if (typeof original !== 'function' || original.__dlLive) return

  let queued = null
  const replaced = function changedThenReconsiderPolling(...args) {
    const result = original.apply(this, args)
    clearTimeout(queued)
    queued = setTimeout(() => {
      // Only when the answer would actually differ: `schedule()` restarts the
      // timer, and restarting it on every keystroke would reset the minute.
      const wanted = linkedIds().length > 0
      if (wanted !== !!timer) schedule()
      else if (timer && linkedIds().some(id => !records.has(id))) askSoon()
    }, 400)
    return result
  }

  replaced.__dlLive = true
  replaced.original = original
  window.changed = replaced
}

/**
 * A reading was just linked: ask once it has been stored, not at the next tick.
 *
 * The server reads the stored layout, and Properties stores a link a moment
 * after it is chosen — so asking straight away would find the old layout, and
 * waiting for the timer left the new reading saying nothing for up to thirty
 * seconds. A few seconds covers the store.
 */
let soon = null
function askSoon() {
  clearTimeout(soon)
  soon = setTimeout(pollOnce, 4000)
}

/** Ask again as soon as somebody comes back to the tab. */
function pollWhenVisibleAgain() {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && timer) pollOnce()
  })
}

/* ------------------------------------------------ the source of a reading ---
 *
 * The studio ships three demo data sources — a PLC gateway, a production SQL
 * server and a LIMS — hardcoded in `08-data-links.js`, with a hardcoded schema
 * behind them. They connect to nothing, and they come back with every drop.
 *
 * They are replaced, not merely hidden, by the databases that actually exist:
 * see `databases.mjs`. What is left here is the labelling — saying which of
 * those a reading is actually getting a number from.
 */

/**
 * The source menu offers the data sources, and nothing else.
 *
 * Two of the studio's own entries are taken out of the rendered markup:
 *
 *   Add or manage data sources…   its panel adds a server by typing a host
 *                                 into the browser, which is not how a
 *                                 database gets registered here: Digital Loop
 *                                 holds the password and dials out itself, so
 *                                 one is added through the API, by an
 *                                 administrator, and the credential never
 *                                 reaches the page. Leaving the option would
 *                                 offer a second way that quietly does
 *                                 something else.
 *   ★ Customer default · <db>     a fixed entry for the database named in
 *                                 SandMan's launch, written into the menu
 *                                 whether or not it is one of the plant's data
 *                                 sources. The Data sources page lists the
 *                                 databases somebody registered; this menu now
 *                                 lists the same ones, so what a reading may be
 *                                 linked to is one list in both places rather
 *                                 than a list plus a hardcoded extra.
 *
 * **Unless a reading is already linked to it.** Then the option stays, marked
 * selected, because taking it away would show that reading as reading from
 * something else — and the first change to any other field on the card would
 * save that lie. The entry disappears from every reading that is not already
 * using it, which is what "don't offer it" means.
 *
 * Done to the markup rather than by rewriting `srcOptions`, because
 * reimplementing that function means reimplementing it again after every drop.
 */
const MANAGE = /<option value="__manage">[^<]*<\/option>/
const CUSTOMER_OPTION = /<option value="customer"\s*([^>]*)>[^<]*<\/option>/

function hideSourceManagement() {
  const original = window.srcOptions
  if (typeof original !== 'function' || original.__dlOnlyCustomer) return

  const replaced = function srcOptionsWithoutManage(...args) {
    return String(original.apply(this, args))
      .replace(MANAGE, '')
      .replace(CUSTOMER_OPTION, (whole, attributes) =>
        /selected/.test(attributes) ? whole : '')
  }

  replaced.__dlOnlyCustomer = true
  replaced.original = original
  window.srcOptions = replaced
}

/* ------------------------------------------------ no number without data ---
 *
 * The studio invents a value for every reading so a loop can be demonstrated
 * before anything is connected. On a plant screen that is the one thing that
 * must never happen: nobody can tell a simulated 2.6 % from a measured one,
 * and they will act on either.
 *
 * So a reading shows a number only when there is a record behind it. Until a
 * column has been chosen it shows its name and a dash — honest, and also the
 * clearest possible prompt that the reading still needs linking.
 *
 * `val()` is the single function every display goes through: the drawing, the
 * value widgets, Properties, the tag tables, the alarm list and the publish
 * view all end at it. So this is one override rather than a dozen, and `fmtN`
 * already renders null as an em dash, so nothing downstream has to change.
 */

/** Is there a real record behind this reading right now? */
const hasRecord = id => !!records.get(id)

function showNothingWithoutData() {
  const original = window.val
  if (typeof original !== 'function' || original.__dlRealOnly) return

  const replaced = function valFromThePlantOnly(id) {
    // A replayed shift answers from that shift's records, whether or not the
    // reading has a live one today.
    if (hasRecord(id) || replayHas(id)) return original.call(this, id)
    /*
     * Null, not zero — zero is a measurement.
     *
     * `tagSev` already treats null as "nothing to judge" and returns normal,
     * so an unlinked reading cannot raise an alarm either. That is right:
     * there is nothing to raise one about.
     */
    return null
  }

  replaced.__dlRealOnly = true
  replaced.original = original
  window.val = replaced
}

/* ----------------------------------------------------- saying which is which ---*/

/** The record behind a reading, for a tooltip or a card. */
export function recordFor(id) {
  return records.get(id) || null
}

/** "12 Feb 2026 14:03 · shift A", or '' when there is nothing to say. */
function recordText(id) {
  const record = records.get(id)
  if (!record) return problems.get(id) ? `Not read: ${problems.get(id)}` : ''

  const when = record.date
    ? `${record.date}${record.time ? ' ' + record.time : ''}`
    : (record.recordedAt || '').replace('T', ' ')
  const shift = record.shift ? ` · shift ${record.shift}` : ''
  const prefix = staleFor(id) ? 'Last reading ' : 'Recorded '
  return when ? `${prefix}${when}${shift}` : ''
}

/**
 * The chip in the inspector: Live, Stale, No record, or the studio's own.
 *
 * The studio says "Linked" for anything with a link, which was true when every
 * link was to a simulated source. It is now the difference between a number
 * from the plant and a number from a random walk, so it is worth being exact.
 */
function markChips() {
  const original = window.chipFor
  if (typeof original !== 'function' || original.__dlLive) return

  const replaced = function chipForWithLiveReadings(tag) {
    const id = tag?.id
    if (id && isLinked(id)) {
      const title = recordText(id)
      const attr = title ? ` title="${title.replaceAll('"', '&quot;')}"` : ''
      if (problems.has(id)) return `<span class="ix-chip err"${attr}>Not read</span>`
      if (staleFor(id)) return `<span class="ix-chip stale"${attr}><i></i>Stale</span>`
      if (!records.has(id)) return `<span class="ix-chip wait"${attr}>Reading…</span>`
      if (!records.get(id)) return `<span class="ix-chip wait"${attr}>No record</span>`
      return `<span class="ix-chip live"${attr}><i></i>Live</span>`
    }
    /*
     * Linked, but to something this service does not read.
     *
     * Registered databases used to be here too — "Not read yet", because
     * nothing fetched them. They are read now, so they go through the branch
     * above with every other real reading, and what is left is a source that
     * cannot produce a number at all:
     *
     *   a shipped demo server   invented, and always will be
     *   nothing at all          the source is gone; the link points nowhere
     *
     * Both show a simulated number. Saying "Linked" for either would be the
     * confident green pill on a random walk that this feature exists to
     * remove.
     */
    const source = tag?.link?.src
    if (source && !readable(source)) {
      const resolve = peek('SRC')
      const known = typeof resolve === 'function' ? resolve(source) : null
      const name = known ? String(known.name).replaceAll('"', '&quot;') : ''

      if (!known) {
        return '<span class="ix-chip demo" title="Linked to a data source that ' +
          'no longer exists. The value shown is simulated.">Not connected</span>'
      }
      return `<span class="ix-chip demo" title="Linked to ${name}, one of the ` +
        'studio\'s demonstration sources. The value shown is simulated.">Demo</span>'
    }

    /*
     * Unlinked.
     *
     * The studio's own chip says "Demo", which was true when it invented a
     * number for every reading. It no longer does: an unlinked reading shows
     * a dash. "Not linked" is what is actually the matter, and it says what
     * to do about it.
     */
    return '<span class="ix-chip wait" title="This reading is not linked to a ' +
      'column yet, so there is no value to show. Add it from a database ' +
      'above.">Not linked</span>'
  }

  replaced.__dlLive = true
  replaced.original = original
  window.chipFor = replaced
}

/**
 * The record's time on every badge, and on the inspector's status line.
 *
 * `liveText` is the studio's own refresh of everything showing a value, so it
 * is the one place that runs whenever any of them is redrawn.
 */
function markBadges() {
  const original = window.liveText
  if (typeof original !== 'function' || original.__dlLive) return

  const replaced = function liveTextWithRecordTimes(...args) {
    original.apply(this, args)
    decorate()
  }

  replaced.__dlLive = true
  replaced.original = original
  window.liveText = replaced
}

/** Put the record time on the badges, and correct the inspector's wording. */
function decorate() {
  hideTrendOnText()
  for (const el of document.querySelectorAll('[data-live]')) {
    const id = el.dataset.live
    if (!isLinked(id)) continue
    const text = recordText(id)
    if (text) el.title = text
    el.classList.toggle('dl-stale', staleFor(id))
  }

  /*
   * The inspector says "● Live from <source>" for anything linked. For a
   * reading we are driving it can say something truer: where it came from and
   * when it was recorded.
   */
  for (const card of document.querySelectorAll('.ix-card[data-tid]')) {
    const id = card.dataset.tid
    const status = card.querySelector('.ix-status')
    if (!status || !isLinked(id)) continue

    const problem = problems.get(id)
    const text = recordText(id)

    /*
     * Say where it is reading from, in that database's own terms.
     *
     * The foundry's database is read per line, because that is how SandMan
     * scopes it — so "the line has no record" is the right thing to say about
     * one. A database somebody registered here has no line and no foundry in
     * it: this service asks for the newest row of a table, full stop. Telling
     * somebody the *line* has no record for a column in their own historian
     * sends them looking for a scoping rule that is not there.
     */
    const where = (REG() || {})[id]?.link?.src
    const ours = typeof where === 'string' && where.startsWith('conn_')
    const from = ours
      ? (typeof peek('SRC') === 'function' ? peek('SRC')(where)?.name : null) || 'the database'
      : 'the foundry database'

    const replayNote = () => {
      if (replayed.loading) return '● Replay — reading this shift\'s records…'
      if (replayed.failed) return `● Replay — ${replayed.failed}`
      const list = replayed.series.get(id)
      if (list?.length) return `● Replay — ${list.length} records from ${from} in this shift`
      return `● Replay — ${replayed.errors.get(id) || 'no record in this shift'}`
    }
    const replayHasData = replaying() && !!replayed.series.get(id)?.length

    status.textContent = replaying()
      ? replayNote()
      : problem
        ? `● ${problem}`
        : stale
          ? `● ${text || 'Last known reading'} — SandMan is not answering`
          : records.get(id)
            ? `● Live from ${from} · ${text}`
            /*
             * Not answered yet is not the same as answered with nothing. A
             * database across the internet takes seconds to answer, and
             * saying "no row" in the meantime sent people to check a table
             * that was full.
             */
            : !records.has(id)
              ? `● Reading from ${from}…`
              : ours
              ? `● Linked — ${from} has no row for this column yet`
              : '● Linked — the line has no record for this column yet'
    status.classList.toggle('dl-stale', replaying() ? !replayHasData : (stale || !!problem))
  }
}

/**
 * Is the studio replaying history rather than showing now?
 *
 * `RP` is the studio's replay state. While it is set, every reading on the
 * canvas comes from `histVal` — which is still the simulation, for linked
 * readings as much as for demo ones. Nothing here feeds it, so the honest
 * thing is to say so rather than let a replayed number look like a plant
 * record that happens to be old.
 */
const replaying = () => !!peek('RP')

/** Redraw whatever is showing a value, after a poll changed things. */
function refreshChrome() {
  try {
    window.liveText?.()
    /*
     * And the badges on the drawing.
     *
     * `liveText` refreshes the panels; the canvas redraws itself on the
     * studio's own timer, but only while it is simulating. In Design nothing
     * asked it to, so a reading that had just started answering kept showing
     * its unit until the mode changed — see `nameOnTheCanvas` in naming.mjs,
     * which is what puts the value there in the first place.
     */
    window.liveCanvas?.(true)
  } catch {
    // The studio redraws on its own timer too; a failed decoration is not
    // worth taking the page down for.
  }
}

/* ----------------------------------------------------------- the charts ---*/

/** tagId → what the service returned for it, while its chart is open. */
const charts = new Map()

/** Names and driver messages go into markup here; neither is ours to trust. */
const escapeHtml = value =>
  String(value ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))

/**
 * The span two timestamps cover, in words somebody reads at a glance.
 *
 * The day is dropped from the second when both fall on it, which is the usual
 * case — a shift's records say "16 Oct 05:45 → 12:23" rather than printing the
 * date twice.
 */
function when(from, to) {
  const start = from ? new Date(from) : null
  const end = to ? new Date(to) : null
  if (!start || Number.isNaN(start.getTime())) return ''

  const day = date => date.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
  const clock = date => date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: false })

  if (!end || Number.isNaN(end.getTime())) return `${day(start)} ${clock(start)}`
  return day(start) === day(end)
    ? `${day(start)} ${clock(start)} → ${clock(end)}`
    : `${day(start)} ${clock(start)} → ${day(end)} ${clock(end)}`
}

/** Which chart the trend modal is showing. */
let chartView = 'imr'

/**
 * The points the control chart is drawn from.
 *
 * For a simulated reading this stays the studio's own: the last N seconds of
 * the random walk. For a linked one it is the records SandMan returned, which
 * are real, far apart in time, and not a window of seconds — so the window
 * control does not apply to them and every returned point is used.
 */
/**
 * How many records stand in for an hour, where the records carry no time.
 *
 * A number had to be picked, and this one says: a sand line produces roughly a
 * reading a minute. It only decides how much of the run each window button
 * shows — 2 h is 120 records, a day is the lot.
 */
const ONE_HOUR_MS = 3_600_000
const RECORDS_PER_HOUR = 60

function useRealChartData() {
  const original = window.ccData
  if (typeof original !== 'function' || original.__dlLive) return

  const replaced = function ccDataFromPlantRecords() {
    const id = peek('trendTag')
    const loaded = id && charts.get(id)
    /*
     * No records, no chart. The studio's own answer is the last N seconds of
     * its simulation, which on a reading nobody has linked is a chart of
     * invented numbers — the same lie as an invented value, drawn with a
     * trend line and control limits to make it look considered.
     */
    if (!loaded) return hasRecord(id) ? original.call(this) : []

    const points = (loaded.series || [])
      .map(point => ({ t: momentOf(point), v: Number(point.value) }))
      .filter(point => Number.isFinite(point.v))

    /*
     * A window of the records, ending at the newest one.
     *
     * A plant record arrives once a batch or once a shift, and the last one
     * may be hours old. Cutting from `Date.now()` would empty the chart
     * whenever the line was quiet, which reads as "no data" rather than "no
     * data since lunchtime" — so the window ends at the newest record there
     * is.
     */
    const window_ = Number(peek('TR')?.win) * 1000
    if (!points.length || !Number.isFinite(window_) || window_ <= 0) return points

    const end = points[points.length - 1].t
    const inside = points.filter(point => point.t > end - window_ && point.t <= end)

    /*
     * A window is only a window if the records are spread through time.
     *
     * Plenty of plant columns are ordered by a date with no time of day —
     * `Det` on the RTC table is one — so every record taken on a given day
     * carries the same instant. Two hundred readings then sit on two or three
     * points, and asking for "the last two hours" of them returns whatever
     * landed on the single newest instant, or nothing. The chart came up with
     * one point and the panel said "Collecting data…" over two hundred
     * records that had already arrived.
     *
     * So when the window cannot separate them, the records themselves are the
     * series — the last `window_` seconds' worth by count rather than by
     * clock, which is what an I-MR chart is really about: the last N
     * observations in the order they were taken. The window control still
     * means something — a longer window shows more of them.
     */
    if (inside.length >= 2) return inside

    const distinct = new Set(points.map(point => point.t)).size
    if (distinct < points.length / 2) {
      const upTo = points.filter(point => point.t <= end)
      const take = Math.max(2, Math.round(window_ / ONE_HOUR_MS * RECORDS_PER_HOUR))
      return (upTo.length ? upTo : points).slice(-take)
    }

    // Never an empty chart when there are records: a window narrower than the
    // gap between two readings would otherwise hide every one of them.
    if (inside.length) return inside
    const before = points.filter(point => point.t <= end)
    return before.length ? before.slice(-1) : points.slice(0, 1)
  }

  replaced.__dlLive = true
  replaced.original = original
  window.ccData = replaced
}

/**
 * Take the moving range chart out of the trend window.
 *
 * An I-MR pair is two charts: the readings themselves, and the gap between
 * each one and the last. The second is a statistician's tool for judging
 * whether the control limits on the first can be trusted — useful when you are
 * setting the limits, noise on the screen when you are reading a sand line.
 *
 * The title and the canvas are hidden rather than removed, because the studio
 * redraws into both: `ccCanvas` returns null for anything under 20 px wide, so
 * a hidden canvas is skipped without the drawing code having to know.
 *
 * Keyed on the heading's own text rather than on its position, because it is
 * a bare `.cc-title` with no id, and "the title before #trM" is not something
 * a stylesheet can say.
 */
function hideMovingRange() {
  const canvas = document.getElementById('trM')
  if (!canvas) return
  canvas.classList.add('dl-hidden')

  for (const title of document.querySelectorAll('.cc-title')) {
    if (/^moving range/i.test(title.textContent.trim())) title.classList.add('dl-hidden')
  }
}

/* ------------------------------------------------- the chart's time window ---*/

/**
 * Hours, not minutes — and only as many as still read well.
 *
 * The studio offers 2, 5 and 15 minutes, which suits a reading that arrives
 * every second from a simulation. A plant record arrives once a batch or once
 * a shift, so a fifteen-minute window is almost always empty — which is what
 * "Collecting data… · Points 0" was saying.
 *
 * The other end was just as wrong. Eight hours of batch records is two hundred
 * markers shoulder to shoulder: still offered, because a shift is a thing
 * people want to see, but not what a chart opens on. It opens on two hours,
 * and reaching the rest of them is what the wider buttons are for.
 */

/** The four windows every chart offers: a run, half a shift, a shift, a day. */
const HOURS = [
  [7_200, '2 h'],
  [14_400, '4 h'],
  [28_800, '8 h'],
  [86_400, '1 day'],
]

/** One day: the window every chart opens on, counted back from the newest record when today has none. */
const DEFAULT_WINDOW = 86_400

/**
 * The window is the read: the chart asks for the span on the buttons.
 *
 * Reading a day at a time and cutting the window out of it here was tried —
 * it turns four window buttons into one read, and it gave the strip that used
 * to sit under the chart somewhere to slide to. It was rejected: the
 * statement in Preview data then says `>= '21 Oct 17:03' … LIMIT 2000` under
 * a chart labelled two hours, and a statement that does not describe the
 * chart above it is the thing this whole path was fixed to stop. The strip is
 * gone with it.
 *
 * So the window decides, and nothing else: 2 h opens, pressing 4 h / 8 h /
 * 1 day reads that span, and no row limit is sent — the window is what bounds
 * the read, which is exactly what the statement says.
 */

/**
 * The same four windows on every chart, opening on two hours.
 *
 * A run, half a shift, a shift, a day. They were built from how often each
 * column recorded, so one reading offered 2/4/8 h and the next offered weeks
 * — accurate, and four different charts to learn. One set everywhere is worth
 * more than a set fitted to each: a sparse reading now shows a flat stretch
 * and a point or two, which is the truth about that reading.
 */
function windowsFor() {
  return { offered: HOURS, opens: DEFAULT_WINDOW }
}

/** Put the window back in range, whatever it was left on. */
function defaultWindow() {
  const TR = peek('TR')
  if (!TR) return
  if (!Number.isFinite(TR.win) || TR.win < 60) TR.win = DEFAULT_WINDOW
}


function useDayWindows() {
  const segment = document.getElementById('trWin')
  const TR = peek('TR')
  if (!segment || !TR) return

  const was = TR.win
  defaultWindow()

  const { offered, opens } = windowsFor()

  /*
   * Two hours, every time a trend is opened.
   *
   * Not the narrowest window that holds the records, which is what it used to
   * be: that made the chart open differently for every reading, so nobody
   * could tell a quiet line from a short history. Two hours is what a chart
   * means now, and the buttons move from there.
   */
  TR.win = opens

  segment.innerHTML = offered.map(([seconds, label]) =>
    `<button data-w="${seconds}" class="${TR.win === seconds ? 'on' : ''}">${label}</button>`
  ).join('')

  // The studio binds each button individually, so replacing them means
  // binding the new ones.
  for (const button of segment.querySelectorAll('button')) {
    button.onclick = () => {
      TR.win = Number(button.dataset.w)
      markWindowButtons()
      /*
       * A redraw, not a read. The two thousand records in hand already reach
       * further back than the widest button, so every window is cut from them
       * — see `CHART_RECORDS`.
       */
      window.drawTrend?.()
    }
  }

  // The first draw used whatever the window was before this corrected it.
  if (was !== TR.win) window.drawTrend?.()
}

/** Light the button that matches the window, or none when a grip set it. */
function markWindowButtons() {
  const TR = peek('TR')
  for (const button of document.querySelectorAll('#trWin button')) {
    button.classList.toggle('on', Number(button.dataset.w) === TR?.win)
  }
}

/* ----------------------------------------- what the chart draws, and when ---*/

/**
 * The window on the buttons is read, and all of it is drawn.
 *
 * There was a strip under the chart for a while — the whole run behind the
 * window, with a half-hour selection you could drag across it. It is gone, and
 * with it the split between "what was read" and "what is drawn": those are one
 * number again. Pressing 2 h reads two hours and draws two hours, and the
 * statement in Preview data is a description of the chart above it with
 * nothing left over.
 *
 * What the strip bought was reaching records older than the window without
 * widening it, and that is what the window buttons are for.
 */

/**
 * Keep the chart's own touches applied on every redraw.
 *
 * The studio redraws on hover, on every control and on each poll, and each of
 * those rebuilds what these change.
 */
function keepTheChartOurs() {
  const original = window.drawTrend
  if (typeof original !== 'function' || original.__dlLive) return

  const replaced = function drawTrendThenOurs() {
    const answer = original.apply(this, arguments)
    try {
      hideViolations()
    } catch {
      /* The chart is drawn either way. */
    }
    return answer
  }

  replaced.__dlLive = true
  replaced.original = original
  window.drawTrend = replaced
}

/**
 * Fetch the records behind the live panel's readings, once per opening.
 *
 * The sparkline wants a run of values and the poll only supplies one point
 * per *new* record, so a panel opened at the start of a shift draws nothing
 * beside readings that are plainly live. The same records the trend window
 * reads answer it, so they are read once when the panel opens and kept.
 *
 * One read per reading on the panel, and only for readings that have none in
 * hand — a dozen round trips at most, once, rather than a dozen every second.
 * The panel is capped at twelve readings, which is what bounds this.
 */
let panelSeeded = new Set()

async function seedPanelHistory() {
  const monitor = window.mpTags
  if (typeof monitor !== 'function' || !loopId) return

  let wanted = []
  try {
    wanted = monitor()
  } catch {
    return
  }

  for (const id of wanted) {
    if (panelSeeded.has(id) || charts.has(id) || !isLinked(id)) continue
    panelSeeded.add(id)
    // Not awaited in turn: a dozen readings would otherwise be a dozen waits
    // end to end, and each one only has to land before the next repaint.
    // The window is named rather than read off `TR`, which is still the
    // studio's five minutes until a trend has been opened.
    readTheWindow(id)
  }
}

/** Follow the panel in and out, and read its records when it opens. */
function watchThePanel() {
  let wasOpen = false
  new MutationObserver(() => {
    const open = document.body.classList.contains('mpon')
    if (open && !wasOpen) seedPanelHistory()
    if (!open) panelSeeded = new Set()
    wasOpen = open
  }).observe(document.body, { attributes: true, attributeFilter: ['class'] })
}

/** The loaded records of one reading, as points. */
function seriesPoints(id) {
  const loaded = id && charts.get(id)
  if (!loaded) return []
  return (loaded.series || [])
    .map(point => ({ t: momentOf(point), v: Number(point.value) }))
    .filter(point => Number.isFinite(point.v) && Number.isFinite(point.t))
    .sort((a, b) => a.t - b.t)
}

/**
 * Until somebody sets limits, the chart is measured against the plant.
 *
 * `spec()` makes up a standard deviation when none was configured:
 *
 *     sd = Math.max(Math.abs(opt) * 0.02, …)
 *
 * — two percent of the optimal value. On a reading carrying `typ: 12.5` from
 * a design somebody drew, that is σ = 0.25, so ±3σ spans 11.75 to 13.25. The
 * column's own records run 11.5 to 25.0 with a spread of 5.84, so **every**
 * point lands outside: two hundred rule violations, every marker red, the
 * whole plot filled with the beyond-3σ wash. The chart was not showing the
 * process going wrong — it was showing an invented limit being wrong.
 *
 * So while the limits are not configured, the control band comes from the
 * records: centre on the process mean, σ from the data. The moment somebody
 * enters real limits the chart measures against those instead, which is what
 * a control chart is for.
 *
 * The two selectors are set rather than hidden — they say which it is, and
 * they still work.
 */
function measureAgainstTheData(id) {
  const TR = peek('TR')
  const reg = REG() || {}
  const readSpec = peek('spec')
  const tag = reg[id]
  if (!TR || !tag || typeof readSpec !== 'function') return

  let configured = false
  try {
    configured = !!readSpec(tag).cfg
  } catch {
    return
  }
  if (configured) return

  TR.basis = 'win'
  TR.sig = 'sd'

  const centre = document.getElementById('trBasis')
  if (centre) centre.value = 'win'
  const sigma = document.getElementById('trSig')
  if (sigma) sigma.value = 'sd'
}

/**
 * A window where nothing moved still needs a scale to be drawn against.
 *
 * A set point sits at 25.0 for hours. Over such a window the standard
 * deviation is exactly zero, and the studio's floor for that is
 * `|typ| × 1e-6` — so ±1σ, ±2σ, ±3σ and the centre line all land on the same
 * pixel and print seven labels reading "25.0" on top of one another. That is
 * the chart saying "no variation" in the least legible way available.
 *
 * When the window is flat but the reading is not, the band comes from the
 * whole run of records instead: a real spread, measured from real data, so
 * the flat stretch is drawn as what it is — a steady line inside the scale
 * the reading normally moves in. "σ used" and "σ of data" are separate cells
 * in the stats, so the chart still says which number it drew with.
 */
function spreadOfTheWholeRun(id) {
  const values = seriesPoints(id).map(point => point.v)
  if (values.length < 2) return 0
  const mean = values.reduce((total, value) => total + value, 0) / values.length
  const variance = values.reduce((total, value) => total + (value - mean) ** 2, 0) / (values.length - 1)
  return Math.sqrt(variance)
}

function useARealSpread() {
  const original = window.ccStats
  if (typeof original !== 'function' || original.__dlLive) return

  const replaced = function ccStatsWithASpreadToDrawAgainst(points, tag) {
    const stats = original.call(this, points, tag)
    const TR = peek('TR')
    // Configured limits are the operator's own and are never second-guessed;
    // neither is a window that has variation of its own to be drawn against.
    if (!TR || TR.sig === 'cfg' || !(stats.sdw >= 0) || stats.sdw > 0) return stats

    const spread = spreadOfTheWholeRun(peek('trendTag'))
    if (!(spread > 0)) return stats

    return { ...stats, sigma: spread, ucl: stats.cl + 3 * spread, lcl: stats.cl - 3 * spread }
  }

  replaced.__dlLive = true
  replaced.original = original
  window.ccStats = replaced
}

/* ------------------------------------------------- a reading that blinks ---*/

/**
 * A reading can be set to blink on the drawing, at a rate of its own.
 *
 * A sand line's screen is ninety labels of small text, and an operator walking
 * past needs the two or three that matter today to catch the eye from across
 * the shop floor — the bentonite that is drifting, the moisture nobody has
 * looked at since the shift change. That is not an alarm: it is somebody
 * saying "watch this one", and it belongs to the reading rather than to a
 * limit being crossed.
 *
 * Kept as `blink` on the tag — seconds for a whole on-off cycle — so it
 * travels with the loop and arrives on the operator's screen with everything
 * else that was saved.
 *
 * ## Why a stylesheet rather than a style on the element
 *
 * The labels are rebuilt from a template string on every tick — see
 * `tagsSVG` — so an inline style set on one survives until the next poll and
 * no longer. A rule keyed on `[data-tag]` is matched again each time the
 * element is recreated, so the blink is unbroken and the canvas code needs to
 * know nothing about it.
 */
const BLINK_MIN = 0.4
const BLINK_MAX = 60

/** The blink set on a reading, in seconds, or null for none. */
export function blinkOf(tag) {
  const seconds = Number(tag?.blink)
  return Number.isFinite(seconds) && seconds > 0
    ? Math.min(BLINK_MAX, Math.max(BLINK_MIN, seconds))
    : null
}

/** What the stylesheet was last written for, so a tick costs one comparison. */
let blinkSignature = ''

export function paintBlinks() {
  const reg = REG() || {}
  const blinking = Object.entries(reg)
    .map(([id, tag]) => [id, blinkOf(tag)])
    .filter(([, seconds]) => seconds)

  const signature = blinking.map(([id, seconds]) => `${id}@${seconds}`).join('|')
  if (signature === blinkSignature) return
  blinkSignature = signature

  let sheet = document.getElementById('dlBlink')
  if (!sheet) {
    sheet = document.createElement('style')
    sheet.id = 'dlBlink'
    document.head.append(sheet)
  }

  /*
   * The value blinks, not the label it is written on.
   *
   * A canvas label reads `Coal dust actual 3.5`, and blinking the whole thing
   * took the name of the reading off the screen every other second — on a
   * drawing of ninety labels, where the name is how you know which one is
   * flashing at you. The number is the part that is being watched.
   *
   * `.tv` is the value's own element, added to the studio's `tagsSVG`; the
   * card in the panel has `.ix-val` for the same thing.
   */
  sheet.textContent = blinking.length
    ? '@keyframes dl-blink { 0%, 49% { opacity: 1 } 50%, 100% { opacity: .2 } }\n' +
      blinking.map(([id, seconds]) =>
        `.tagb[data-tag="${cssString(id)}"] .tv, ` +
        `.ix-card[data-tid="${cssString(id)}"] > summary .ix-val ` +
        `{ animation: dl-blink ${seconds}s steps(1, end) infinite }`).join('\n')
    : ''
}

/**
 * A tag id inside a CSS attribute selector.
 *
 * Ids here are `BEN-BIN.BENTONITE_LEVEL_PCT` and the like — dots, dashes and
 * whatever somebody typed — so the quotes and backslashes are escaped rather
 * than trusted. `CSS.escape` escapes an identifier, which is not what a quoted
 * string needs.
 */
const cssString = id => String(id).replace(/[\\"]/g, match => '\\' + match)

function keepBlinksPainted() {
  const original = window.liveCanvas
  if (typeof original !== 'function' || original.__dlBlink) return

  const replaced = function liveCanvasThenBlinks() {
    const answer = original.apply(this, arguments)
    try {
      paintBlinks()
    } catch {
      /* The canvas is drawn either way. */
    }
    return answer
  }

  replaced.__dlBlink = true
  replaced.original = original
  window.liveCanvas = replaced
}

/* -------------------------------------------------------- one colour ---*/

/**
 * The markers in one colour, and no rule violations.
 *
 * The studio colours each point by the zone it is in — amber past ±1σ, orange
 * past ±2σ — and red for every point the Western Electric rules flag. On a set
 * point that genuinely holds at 25.0 for an hour that painted sixty markers
 * red and lit the legend's "Rule violation", because eight points in a row on
 * one side of a centre line **computed from those same points** is a rule, and
 * on a flat set point it is a certainty. The chart was shouting about its own
 * arithmetic.
 *
 * So the series is drawn in one blue, the colour of the line it sits on, and
 * the violation marking is gone: no red dots, no rules panel, no violation
 * count. The zone bands behind it are the studio's own and are left alone —
 * they are the scale, and they say where a point is without shouting.
 */
const BLUE = ['#1f6feb', '#1f6feb', '#1f6feb', '#1f6feb']

function readInBlue() {
  const markers = peek('PTC')
  if (Array.isArray(markers)) markers.splice(0, markers.length, ...BLUE)

  const original = window.ccRules
  if (typeof original !== 'function' || original.__dlLive) return

  // Nothing flagged: the markers then take their colour from the zone they are
  // in, which is now blue all the way out.
  const replaced = function noRulesToMark(stats) {
    return (stats?.vs || []).map(() => 0)
  }

  replaced.__dlLive = true
  replaced.original = original
  window.ccRules = replaced
}

/**
 * Take the rest of the violation furniture off the window.
 *
 * The flags are already empty, so the rules panel would read "In control" for
 * ever and the count would be a permanent zero — both of them answers to a
 * question this chart no longer asks. The legend's red dot goes with them.
 *
 * Run after each draw, because the studio rebuilds the stats every time.
 */
function hideViolations() {
  for (const entry of document.querySelectorAll('.cc-leg span')) {
    if (/rule violation/i.test(entry.textContent || '')) entry.classList.add('dl-hidden')
  }

  document.getElementById('trRules')?.classList.add('dl-hidden')

  for (const cell of document.querySelectorAll('#trStats div')) {
    const label = cell.querySelector('span')?.textContent || ''
    if (/^rule violations/i.test(label.trim())) cell.classList.add('dl-hidden')
  }
}

/**
 * Fetch the chart for a linked reading when its trend window opens.
 *
 * The modal is built by the studio and drawn a frame later, so this loads in
 * the background and redraws when the answer arrives rather than holding the
 * window shut.
 */
/** Column types the studio's catalogue uses for anything that is not a number. */
/* The column's declared type is no longer consulted — see `isTextReading`. */

/**
 * Is this reading text rather than a measurement?
 *
 * Two answers, in this order, and nothing else:
 *
 *   the value   once there is one, what it actually is decides. A number kept
 *               in a VARCHAR — `"12.5"` — arrives as a number, because the
 *               server converts text that is wholly numeric, and charts like
 *               any other.
 *   the tag     before that, what the tag was declared to be. "Number
 *               (measured value)" in Edit tag means a number; a pattern name
 *               or a status list means text.
 *
 * **The column's own type used to get the last word, and it was wrong.** A
 * reading declared a measured number, pointed at a column the schema calls
 * `varchar`, was called text — so the trend answered "This reading is text, so
 * it has no chart" about a tag whose Value type says Number, with limits, a
 * σ and a unit set on it. Plant columns are `varchar` all the time; a SCADA
 * dump writes every column as text and means none of it. A guess about the
 * schema has no business overruling something somebody stated.
 *
 * What a genuinely textual column costs now is one empty chart, which says
 * what it found — see `recentValues`. That is a far better failure than
 * refusing to chart a column of numbers.
 */
export function isTextReading(id) {
  const tag = (REG() || {})[id]
  if (!tag) return false

  const record = records.get(id)
  if (record && record.value != null) return typeof record.value !== 'number'

  const textTag = peek('tagIsText')
  return typeof textTag === 'function' ? !!textTag(tag) : false
}

/** Take the Trend button off a text reading's card in the inspector. */
function hideTrendOnText() {
  for (const card of document.querySelectorAll('.ix-card[data-tid]')) {
    const button = card.querySelector('[data-ixa="trend"]')
    if (button) button.hidden = isTextReading(card.dataset.tid)
  }
}

/**
 * The statement behind a reading's chart, read if it is not already in hand.
 *
 * Preview data opens on what the chart ran, and the chart may not have run
 * yet — it is loaded when a trend opens, and the preview can be reached
 * before that answer lands. Asking `/live/preview` instead is what used to
 * fill the box with the badge's `… LIMIT 1`, which is a different query about
 * a different question.
 */
async function fetchTheChartsStatement(id) {
  if (!stored() || !isLinked(id)) return null

  try {
    const answer = await api.get(
      `/live/chart?loopId=${encodeURIComponent(loopId)}&tag=${encodeURIComponent(id)}` +
      `&points=${CHART_RECORDS}`)
    charts.set(id, answer)
    return answer?.query || null
  } catch (error) {
    // A refusal carries the statement it refused on, which is the one wanted.
    return error?.detail?.query || null
  }
}

/**
 * Read the window the chart is showing, and redraw on what comes back.
 *
 * Called when a trend opens and again whenever the window changes, because
 * the window *is* the query: 8 h is not 2 h with more of the same records
 * drawn, it is a different `WHERE`. Cutting a wider window out of records
 * already in hand would show whatever the first read happened to bring back
 * and label it eight hours.
 *
 * `settle` is for the first read only: the window buttons and the control
 * limits are drawn before any record arrives, so they are set again once the
 * data is in hand. On a later read they are already right, and redoing them
 * would snap the window back to two hours — which is the button that was just
 * pressed being undone.
 */
/**
 * The newest records a chart may need, in one read.
 *
 * Two thousand of them, with no time bound, and every window button cuts its
 * own span out of what came back — see `ccDataFromPlantRecords`, which cuts
 * from the newest record rather than from the clock.
 *
 * One read instead of four. The window used to be the query, which is the
 * tidier statement and four round trips to the plant to look at one shift
 * four ways; on a database down an SSH tunnel that is four scans and four
 * waits for an answer the first read already contained.
 *
 * What it costs is that the statement says `LIMIT 2000` rather than a span,
 * so the two hours on the chart are cut here and not by the database. Preview
 * data says so rather than leaving somebody to work it out from a statement
 * that does not mention hours.
 */
const CHART_RECORDS = 2000

function readTheWindow(id, { settle = false } = {}) {
  if (!stored() || !isLinked(id)) return

  return api.get(`/live/chart?loopId=${encodeURIComponent(loopId)}&tag=${encodeURIComponent(id)}` +
    `&points=${CHART_RECORDS}`)
    .then(answer => {
      charts.set(id, answer)
      if (peek('trendTag') !== id) return
      addChartSwitch(id)
      if (settle) {
        useDayWindows()
        measureAgainstTheData(id)
      }
      window.drawTrend?.()
    })
    .catch(error => {
      charts.set(id, {
        series: [], processControl: null, failed: error.message,
        /*
         * The statement the refusal came with — see `chart_unreadable` in
         * routes/live.js. A chart that refused itself is the one somebody
         * most wants to open Preview data on, and an empty box there would
         * make them retype a query the server already knows.
         */
        failedQuery: error?.detail?.query || null,
      })
      if (peek('trendTag') === id) addChartSwitch(id)
    })
}

function loadChartsOnOpen() {
  const original = window.openTrend
  if (typeof original !== 'function' || original.__dlLive) return

  const replaced = function openTrendWithPlantRecords(id) {
    // A pattern name or a batch code has no trend, no mean and no σ.
    if (isTextReading(id)) {
      window.toast?.('This reading is text, so it has no chart.')
      return
    }
    chartView = 'imr'
    original.call(this, id)
    hideMovingRange()
    useDayWindows()
    if (!stored() || !isLinked(id)) return

    addChartSwitch(id)
    readTheWindow(id, { settle: true })
  }

  replaced.__dlLive = true
  replaced.original = original
  window.openTrend = replaced
}

/**
 * The two views, and the panel the second one draws into.
 *
 * "Individuals" is the studio's own I-MR chart, now over real points.
 * "Process control" is SandMan's calculation, drawn exactly as returned —
 * its subgroups, its limits. Recomputing it here would mean two charts that
 * are meant to be the same drifting apart without anyone noticing.
 */
function addChartSwitch(id) {
  const title = document.querySelector('.cc-title')
  if (!title) return

  let bar = document.getElementById('dlChartSwitch')
  if (!bar) {
    bar = document.createElement('div')
    bar.id = 'dlChartSwitch'
    bar.className = 'cc-ctl dl-chart-switch'
    title.parentNode.insertBefore(bar, title)
  }

  const loaded = charts.get(id)
  /*
   * What is drawn, out of what was read.
   *
   * These are two numbers now — the window button says what was read, the
   * strip under the chart says how much of it is on screen — and printing
   * only the second made the chart look like it had lost records. "12 of 33"
   * says plainly that the rest are a drag away.
   */
  const read = loaded?.series?.length || 0
  const drawn = (() => {
    try {
      return typeof window.ccData === 'function' ? window.ccData().length : read
    } catch {
      return read
    }
  })()

  /*
   * Readable, not machine-readable.
   *
   * These were printed as they arrived — `2026-10-16T00:15:14.000Z` twice,
   * either side of the word "to" — which is thirty characters of timestamp
   * saying what "16 Oct 05:45 → 12:23" says in twenty, in a bar that also
   * has to hold the chart's own controls.
   */
  const range = when(loaded?.dateFrom, loaded?.dateTo)

  /*
   * Where these records came from, and whether the second chart applies.
   *
   * The Process Control chart is SandMan's own calculation. A reading on a
   * database registered here has no such thing — so the tab is offered but
   * says why it is empty, rather than letting "Could not be loaded" imply
   * something went wrong when nothing did.
   */
  const from = loaded?.source || null

  /*
   * The second chart is offered only where there is a second chart.
   *
   * Process Control is SandMan's own calculation, with its own subgroups and
   * limits. A reading on a database registered here has no such thing, so the
   * tab sat there permanently empty, explaining itself in a tooltip nobody
   * opens — a control that cannot do anything, beside a chart that can.
   *
   * In its place, for an administrator, the statement these records came
   * from: the one thing that answers "why does this chart look wrong", and
   * the one thing they can change to fix it.
   */
  /*
   * Decided from the link, not from the answer.
   *
   * This used to be `!loaded?.source`, which is only known once the records
   * are back — and a *failed* fetch carries no source at all. So the reading
   * whose chart had just refused itself ("that column holds no values") was
   * the one reading with no Preview button on it, which is precisely the one
   * somebody needs to open the statement for. It is also missing for the
   * second or two before any fetch returns, which reads as a button that
   * comes and goes.
   *
   * `conn_…` on the link means this service does the reading, which is true
   * the moment the trend opens.
   */
  const sandmansOwn = !/^conn_/.test(String((REG() || {})[id]?.link?.src || ''))

  bar.innerHTML = `
    <span class="note">Chart</span>
    <div class="seg" id="dlChartSeg">
      <button data-cv="imr" class="${chartView === 'imr' ? 'on' : ''}">Individuals (I-MR)</button>
      ${sandmansOwn
        ? `<button data-cv="pc" class="${chartView === 'pc' ? 'on' : ''}">Process Control (SandMan)</button>`
        : ''}
    </div>
    <span class="note">${loaded
      ? loaded.failed
        ? escapeHtml(loaded.failed)
        : `${drawn < read ? `${drawn} of ${read}` : read} record${read === 1 ? '' : 's'}${
            range ? ' · ' + range : ''
          }${from ? ` · from ${escapeHtml(from)}` : ''}`
      : 'Loading the records…'}</span>
    ${replaying()
      ? '<span class="note dl-stale">Replay is simulated — these charts are the real records.</span>'
      : ''}`

  for (const button of bar.querySelectorAll('[data-cv]')) {
    button.onclick = () => {
      chartView = button.dataset.cv
      addChartSwitch(id)
      showView(id)
    }
  }
  // The tab may have gone while it was the one showing.
  if (chartView === 'pc' && !sandmansOwn) chartView = 'imr'
  offerThePreview(id, sandmansOwn)
  showView(id)
}

/**
 * Preview data, where Copy data (CSV) was.
 *
 * That button is at the foot of the trend window, which is where somebody
 * looking at a chart that is wrong puts their hand — and what it did there was
 * fail: the studio copies through `navigator.clipboard`, which a page inside
 * SandMan's iframe is not permitted to use, so it answered "Copy is blocked
 * here" and nothing else happened.
 *
 * So the foot of the window now opens the records instead: the statement they
 * came from, the rows themselves, and a copy that works — see `previewData`.
 * Copying is not taken away, it is moved to where the data it copies is.
 *
 * Only for an administrator, and only where this service runs the read. Where
 * SandMan does, there is no statement of ours to show and the studio's own
 * button is left exactly as it was.
 */
function offerThePreview(id, sandmansOwn) {
  const csv = document.getElementById('trCsv')
  if (!csv || !isAdmin() || sandmansOwn) return
  if (csv.dataset.dlPreview) return
  csv.dataset.dlPreview = '1'

  // A clone, to drop the studio's own click handler — see `captureButtons`.
  const button = csv.cloneNode(true)
  button.textContent = 'Preview data'
  button.title = 'The statement these records came from, and the rows it returns'
  csv.replaceWith(button)
  button.onclick = () => previewData(id)
}

/**
 * The statement behind this chart, and a way to try another one.
 *
 * "Why does this chart look wrong" is nearly always a question about the
 * query: the wrong column, ordered by something that is not a time, a row
 * filter matching nothing. Showing the statement answers it, and letting an
 * administrator edit and run it turns a support conversation into a thing
 * they fix themselves.
 *
 * It runs through `/live/preview`, which is the same fence every other typed
 * statement goes through — administrators only, one SELECT, read-only, capped
 * and timed out, and only against a database their own foundry registered.
 * Running one here changes nothing about the reading; adopting it is still
 * done on the reading's own card.
 */
async function previewData(id) {
  const open = window.openModal
  const close = window.closeModal
  if (!open || !close) return

  const tag = (REG() || {})[id]
  const link = tag?.link || {}
  const loop = watching()
  let loaded = charts.get(id)

  open(
    /*
     * Scrollable, because the modal is taller than the window on a laptop.
     * The statement, the buttons and two hundred rows do not fit in 600px,
     * and what fell off the bottom was the rows — the thing being previewed.
     */
    `<div id="dlQueryBox" style="max-height:72vh;overflow:auto">
 <h3>Preview data — ${escapeHtml(id)}</h3>
 <div class="note">The statement these records came from — the newest ${CHART_RECORDS} of them. The chart cuts its 2 h / 4 h / 8 h / 1 day out of these, back from the newest record rather than from the clock.</div>
 <textarea id="dlQuerySql" class="mono" rows="4" spellcheck="false"
   style="width:100%;margin-top:10px" placeholder="Loading the statement…"></textarea>
 <div class="mact" style="justify-content:flex-start;margin-top:8px;gap:8px">
   <button type="button" class="ib pri" id="dlQueryRun">Run</button>
   <button type="button" class="ib" id="dlQueryUse" title="Save this statement on the reading and draw the chart from it">Use for this reading</button>
   <button type="button" class="ib" id="dlQueryCopy">Download as CSV</button>
   <label class="note" style="margin-left:12px">Decimals
     <select id="dlQueryDp" style="margin-left:4px">
       ${[0, 1, 2, 3, 4].map(n => `<option>${n}</option>`).join('')}
     </select></label>
   <button type="button" class="ib" id="dlQueryClose" style="margin-left:auto">Back</button>
 </div>
 <p class="note" id="dlQuerySays" style="margin-top:10px"></p>
 <div id="dlQueryRows" class="dl-query-rows"></div></div>`,
    'lg'
  )

  const sql = document.getElementById('dlQuerySql')
  const says = document.getElementById('dlQuerySays')
  const rows = document.getElementById('dlQueryRows')
  /*
   * Back goes back to the chart, not out of everything.
   *
   * This modal opened from the trend window and took its place, so closing it
   * left the canvas — two steps from where somebody was, when they asked for
   * one. Reopening the trend on the same reading is what "back" means here.
   */
  document.getElementById('dlQueryClose').onclick = () => {
    close()
    window.openTrend?.(id)
  }

  const tell = (text, tone = '') => {
    says.textContent = text
    says.className = `note ${tone}`
  }

  /*
   * The records as CSV, headed by the columns the database knows.
   *
   * It used to say `recordedAt,value` — two names that appear nowhere in the
   * plant's schema, invented on the way through this service. Pasted beside a
   * Workbench result they matched nothing. The server now reports what it
   * selected, and these are those names.
   */
  const named = loaded?.columns || []
  /*
   * How many decimals the rows show, and how a moment is written.
   *
   * `34.79999923706055` is a float's exact value and nobody's measurement —
   * the reading is two decimals at most and the rest is the binary. The
   * reading's own Decimals setting says how many it is shown to everywhere
   * else; this follows it, defaulting to two, and the box above the table
   * changes it for a look without changing the reading.
   *
   * `2026-10-22T00:00:00` is ISO, which is for machines. `2026-10-22
   * 00:00:00` is the same moment written the way the plant's own tools write
   * it, which is what somebody is comparing it against.
   */
  let decimals = Number((REG() || {})[id]?.d)
  if (!Number.isFinite(decimals)) decimals = 2

  const figure = value =>
    (typeof value === 'number' && Number.isFinite(value) ? value.toFixed(decimals) : value)
  const written = at => String(at ?? '').replace('T', ' ').replace(/\.\d+Z?$/, '').replace(/Z$/, '')

  const asCsv = () =>
    [named.filter(Boolean).join(',') || 'value,at']
      .concat((loaded?.series || []).map(point =>
        `${figure(point.value) ?? ''},${written(point.recordedAt)}`))
      .join('\n')

  /*
   * The rows as a table, which is what rows are.
   *
   * They were a read-only textarea of CSV — a format for a machine, shown to
   * a person, with the columns lining up only by luck of character width. A
   * table has headings that stay put and cells that align, which is the whole
   * reason anybody opens this.
   */
  const asTable = (heads, body) => {
    const cell = value => `<td>${escapeHtml(value ?? '')}</td>`
    return `<table class="dl-rows">
 <thead><tr>${heads.map(head => `<th>${escapeHtml(head)}</th>`).join('')}</tr></thead>
 <tbody>${body.map(line => `<tr>${line.map(cell).join('')}</tr>`).join('')}</tbody>
 </table>`
  }

  const showChartRows = () => {
    const heads = named.filter(Boolean).length ? named.filter(Boolean) : ['value', 'at']
    const body = (loaded?.series || []).map(point => [figure(point.value), written(point.recordedAt)])
    rows.innerHTML = body.length
      ? asTable(heads, body)
      : '<p class="note">No rows.</p>'
  }

  showChartRows()

  /*
   * Changing the decimals redraws the rows and nothing else.
   *
   * It is a way of looking at the numbers, not a change to the reading — the
   * reading's own Decimals setting is in its card and this does not touch it.
   */
  const places = document.getElementById('dlQueryDp')
  places.value = String(decimals)
  places.onchange = () => {
    decimals = Number(places.value) || 0
    showChartRows()
  }

  const chartPoints = loaded?.series?.length || 0

  /*
   * A file, not the clipboard.
   *
   * Copying was the wrong shape twice over. `navigator.clipboard` is not
   * permitted inside SandMan's iframe, so the studio's own button answered
   * "Copy is blocked here" — and the fallback, selecting the text and asking
   * for Ctrl+C, is an instruction rather than a thing the button did. Two
   * hundred rows are going into a spreadsheet anyway, and a file is what a
   * spreadsheet opens.
   *
   * The blob is revoked after the click: an object URL held open keeps the
   * whole CSV in memory for as long as the page lives.
   */
  document.getElementById('dlQueryCopy').onclick = () => {
    const text = asCsv()
    if (!text.trim()) { tell('There is nothing to download yet.'); return }

    // `BENTONITE_WEIGHT_KG_22-10-2026.csv` — the tag, then the day, the way
    // the plant writes a date.
    const today = new Date()
    const two = number => String(number).padStart(2, '0')
    const when = `${two(today.getDate())}-${two(today.getMonth() + 1)}-${today.getFullYear()}`
    const file = `${String(id).replace(/[^A-Za-z0-9_.-]+/g, '_')}_${when}.csv`
    const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }))

    const link = document.createElement('a')
    link.href = url
    link.download = file
    document.body.append(link)
    link.click()
    link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 10_000)

    tell(`${text.split('\n').length - 1} row(s) downloaded as ${file}.`)
  }

  /*
   * It opens on the statement the **chart** ran, not the one the badge ran.
   *
   * These are different queries and only one of them is the subject: the badge
   * asks for a single newest row (`… LIMIT 1`), the chart asks for the last
   * two hundred in order. Showing the first while somebody is looking at an
   * empty chart left them editing a statement that was never the one failing.
   *
   * It is carried on the chart's own answer, and on its refusal — which is
   * exactly when it is wanted.
   *
   * Where no chart has been read yet, the chart is read — it is **not** filled
   * in from `/live/preview`, which answers for the badge. That fallback is how
   * `SELECT \`coal_dust_actual\`, \`created_on\` FROM … ORDER BY \`created_on\`
   * DESC LIMIT 1` came to be sitting in this box over a chart holding one
   * record: the box showed the badge's query, somebody read `LIMIT 1` and
   * quite rightly asked why a chart was being limited to a row.
   */
  const chartQuery = loaded?.query || loaded?.failedQuery || null
  if (chartQuery) sql.value = chartQuery
  else fetchTheChartsStatement(id).then(found => {
    // Only if nothing has been typed in the meantime.
    if (found && !sql.value.trim()) sql.value = found
  })

  const ask = async statement => {
    tell('Running…')
    try {
      const answer = await api.post('/live/preview', {
        loopId: loop,
        source: link.src,
        ...(statement ? { sql: statement } : { table: link.table, column: link.col }),
      })

      if (answer.error) {
        tell(`${answer.via || 'The database'} refused it: ${answer.error}`, 'dl-stale')
        return
      }

      /*
       * The value, read as a value — not as the JSON it arrived in.
       *
       * This printed the record itself: `answered {"value":34.70000076293945,
       * "recordedAt":null} in 919 ms`. Three things wrong with that in one
       * line — a field name nobody asked about, fifteen decimal places of
       * float noise on a reading set to two, and `recordedAt: null` reading as
       * a fault when it only means that query selected no timestamp.
       *
       * So: the number at the reading's own precision, with its unit, and the
       * moment beside it when there is one.
       */
      const record = answer.value && typeof answer.value === 'object' ? answer.value : null
      const value = record ? record.value : answer.value
      const when = record?.recordedAt || [record?.date, record?.time].filter(Boolean).join(' ')
      const empty = value === null || value === undefined
      tell(
        `${answer.via || 'The database'} answered ` +
        (empty ? 'an empty cell' : `${figure(value)}${tag?.unit ? ` ${tag.unit}` : ''}`) +
        `${when ? ` · recorded ${when}` : ''} in ${answer.tookMs} ms. ` +
        (empty
          ? 'Which is why this chart has no points.'
          : `The chart below holds ${chartPoints} record(s).`)
      )
      /*
       * A written statement answers with one value — put it above the chart's
       * rows rather than replacing them, so what was asked and what the chart
       * is drawing can be read against each other.
       */
      if (statement) {
        if (Array.isArray(answer.rows) && answer.rows.length) {
          // Every row the statement returns, newest first.
          const heads = named.filter(Boolean).length ? named.filter(Boolean) : ['value', 'at']
          rows.innerHTML = asTable(heads, answer.rows.slice().reverse()
            .map(r => [figure(r.value), written(r.at)]))
          tell(`${answer.via || 'The database'} returned ${answer.rows.length} row(s) in ${answer.tookMs} ms.`)
        } else {
          rows.innerHTML = asTable(['answer'], [[figure(value)]]) +
            (answer.rowsError ? `<p class="note">${escapeHtml(answer.rowsError)}</p>` : '')
        }
      }
    } catch (error) {
      tell(error.message, 'dl-stale')
    }
  }

  document.getElementById('dlQueryRun').onclick = () => ask(sql.value.trim())

  /*
   * Keep this statement, and draw the chart from it.
   *
   * Run answers "what does this give me"; this answers "then read it from
   * now on". They are deliberately two buttons: editing a statement to look
   * at something is the common case, and a reading that silently changed
   * what it reads because somebody tried a query is a reading nobody can
   * trust afterwards.
   *
   * It is checked before it is kept — a statement that returns nothing is
   * not something to leave a reading pointed at — and the chart is re-read
   * through the ordinary path, so what appears is what the reading will show
   * on every poll from here, not a preview of it.
   */
  document.getElementById('dlQueryUse').onclick = async () => {
    const statement = sql.value.trim()
    if (!statement) { tell('Write a statement first.', 'dl-stale'); return }

    const reg = REG() || {}
    const tagNow = reg[id]
    if (!tagNow?.link) { tell('This reading has no data link to change.', 'dl-stale'); return }

    tell('Checking it…')
    try {
      const answer = await api.post('/live/preview', { loopId: loop, source: link.src, sql: statement })
      const record = answer?.value
      const value = record && typeof record === 'object' ? record.value : record
      if (value === null || value === undefined) {
        tell(`${answer?.error || 'That statement returned nothing'} — the reading is unchanged.`, 'dl-stale')
        return
      }

      tagNow.link.sql = statement
      // A written statement names its own columns; the table and column it
      // used to read are no longer what this reading is.
      delete tagNow.link.table
      delete tagNow.link.col
      /*
       * The studio's own save, which this integration points at the server —
       * see `persistToServer` in properties.mjs. Called directly rather than
       * through that module's debounced `persist`, because importing it here
       * would close a cycle: properties.mjs already imports from this file.
       */
      window.save?.()

      // Drawn again through the reading's own path, so the chart is what the
      // poll will show rather than a preview of it.
      charts.delete(id)
      await readTheWindow(id)
      // The rows below were the old chart's; show the ones just read.
      loaded = charts.get(id)
      showChartRows()
      tell(`Saved. This reading runs your statement from now on, and the chart is drawn from it (${loaded?.series?.length || 0} record(s)).`)
    } catch (error) {
      tell(`${error.message} — the reading is unchanged.`, 'dl-stale')
    }
  }

  // Opens by showing what the chart itself ran.
  ask(null)
}

/** Swap between the studio's canvases and ours. */
function showView(id) {
  const own = chartView === 'pc'
  for (const node of document.querySelectorAll('.cc-title, #trC, #trM, #trStats, #trDist, #trRules')) {
    node.classList.toggle('dl-hidden', own)
  }

  let panel = document.getElementById('dlPcPanel')
  if (!own) {
    panel?.classList.add('dl-hidden')
    // The loop above un-hid everything, the moving range chart included. It
    // is not part of this view either, so it goes back away.
    hideMovingRange()
    window.drawTrend?.()
    return
  }

  if (!panel) {
    panel = document.createElement('div')
    panel.id = 'dlPcPanel'
    document.getElementById('dlChartSwitch')?.insertAdjacentElement('afterend', panel)
  }
  panel.classList.remove('dl-hidden')
  drawProcessControl(panel, charts.get(id))
}

/**
 * SandMan's Process Control Chart: the mean chart and the range chart.
 *
 * Both are drawn from the arrays it returned, against the limits it returned.
 * Nothing is recalculated and nothing is re-centred.
 */
function drawProcessControl(panel, loaded) {
  const pc = loaded?.processControl
  if (!pc) {
    panel.innerHTML = `<p class="note dl-pc-empty">${loaded?.failed
      ? 'The chart could not be loaded from SandMan.'
      : 'Not enough shift data (SandMan needs more than 30 shift averages).'}</p>`
    return
  }

  panel.innerHTML = `
    <div class="cc-title">Process control — mean${
      pc.shiftAverages ? ` · ${pc.shiftAverages} shift averages` : ''}</div>
    <canvas id="dlPcMean" class="cc-cv" style="height:250px"></canvas>
    <div class="cc-title">Process control — range</div>
    <canvas id="dlPcRange" class="cc-cv" style="height:160px"></canvas>`

  plot(document.getElementById('dlPcMean'), pc.MEAN, ['UCL', 'CL', 'LCL'])
  plot(document.getElementById('dlPcRange'), pc.RANGE, ['UCL', 'R̄', 'LCL'])
}

/** Fit a canvas to its box at the screen's pixel density. */
function sized(canvas) {
  if (!canvas) return null
  const box = canvas.getBoundingClientRect()
  if (box.width < 10) return null
  const ratio = window.devicePixelRatio || 1
  canvas.width = Math.round(box.width * ratio)
  canvas.height = Math.round(box.height * ratio)
  const c = canvas.getContext('2d')
  c.setTransform(ratio, 0, 0, ratio, 0, 0)
  return { c, W: box.width, H: box.height }
}

const cssVar = name =>
  getComputedStyle(document.documentElement).getPropertyValue(name).trim() || '#64748b'

/** One of SandMan's two charts: the points, and its three limit lines. */
function plot(canvas, chart, labels) {
  const surface = sized(canvas)
  if (!surface || !chart) return
  const { c, W, H } = surface

  const ys = (chart.y || []).map(Number).filter(Number.isFinite)
  const limits = (chart.limits || []).map(Number).filter(Number.isFinite)
  if (!ys.length) {
    c.fillStyle = cssVar('--muted')
    c.font = '12px IBM Plex Sans, system-ui, sans-serif'
    c.fillText('No points for this chart.', 12, 24)
    return
  }

  const left = 64
  const right = 58
  const top = 12
  const bottom = 28
  const lo = Math.min(...ys, ...limits)
  const hi = Math.max(...ys, ...limits)
  const pad = (hi - lo) * 0.08 || 1
  const min = lo - pad
  const max = hi + pad
  const x = i => left + (ys.length === 1 ? (W - left - right) / 2 : (i * (W - left - right)) / (ys.length - 1))
  const y = v => top + ((max - v) / (max - min)) * (H - top - bottom)

  c.clearRect(0, 0, W, H)
  c.font = '11px IBM Plex Mono, monospace'

  // The limits first, so the series is drawn over them.
  const colours = ['#d93636', '#1f9d55', '#d93636']
  limits.forEach((limit, i) => {
    c.strokeStyle = colours[i] || cssVar('--line')
    c.setLineDash(i === 1 ? [] : [6, 4])
    c.beginPath()
    c.moveTo(left, y(limit))
    c.lineTo(W - right, y(limit))
    c.stroke()
    c.setLineDash([])
    c.fillStyle = colours[i] || cssVar('--muted')
    c.fillText(`${labels[i]} ${limit.toFixed(3)}`, W - right + 4, y(limit) + 3)
  })

  c.strokeStyle = cssVar('--line')
  c.beginPath()
  c.moveTo(left, H - bottom)
  c.lineTo(W - right, H - bottom)
  c.stroke()

  c.fillStyle = cssVar('--muted')
  c.fillText(max.toFixed(3), 6, y(max) + 10)
  c.fillText(min.toFixed(3), 6, y(min))

  c.strokeStyle = '#1f6feb'
  c.lineWidth = 1.5
  c.beginPath()
  ys.forEach((value, i) => (i ? c.lineTo(x(i), y(value)) : c.moveTo(x(i), y(value))))
  c.stroke()
  c.lineWidth = 1

  c.fillStyle = '#1f6feb'
  ys.forEach((value, i) => {
    c.beginPath()
    c.arc(x(i), y(value), 2.5, 0, Math.PI * 2)
    c.fill()
  })

  // A handful of subgroup labels, not one per point: SandMan returns hours.
  const names = chart.n || []
  const step = Math.max(1, Math.ceil(ys.length / 6))
  c.fillStyle = cssVar('--muted')
  for (let i = 0; i < ys.length; i += step) {
    const label = String(names[i] || i + 1)
    c.fillText(label, Math.min(x(i) - 24, W - right - 48), H - bottom + 16)
  }
}

/* -------------------------------------------------------------- starting ---*/

/**
 * Wrap everything once, at boot.
 *
 * Separate from `start()` because the wrappers must be in place before the
 * first loop opens — `simTick` runs from the moment the studio does — and
 * because wrapping twice would stack the guards.
 */
/**
 * A standard deviation is not something to be stopped for.
 *
 * The studio's Edit tag dialog marks σ required and refuses to save without
 * one: "Enter a standard deviation greater than 0". On a reading that has just
 * been pointed at a plant column, nobody knows it yet — it is a property of
 * the data, not a decision — so naming a reading meant inventing a number to
 * get past a dialog, and an invented σ draws control bands that look
 * considered and are not.
 *
 * It is only used to place the ±1σ / ±2σ / ±3σ bands, and the trend window
 * already offers "From data — std. deviation" as the alternative. So when the
 * field is left empty this fills it the way the studio fills it elsewhere:
 * from the records if there are any, otherwise from the spec width, where
 * Min to Max is the classic six σ. Both are derived, and the hint under the
 * field says which was used rather than leaving a number nobody recognises.
 */
function sigmaIsNotRequired() {
  const original = window.tagForm
  if (typeof original !== 'function' || original.__dlSoftSigma) return

  const replaced = function tagFormWithOptionalSigma(id, block) {
    const answer = original.call(this, id, block)
    try {
      relaxTheSigmaField(id)
    } catch (error) {
      // The dialog is the studio's and works either way.
      console.error('Relaxing the standard deviation failed:', error)
    }
    return answer
  }

  replaced.__dlSoftSigma = true
  replaced.original = original
  window.tagForm = replaced
}

function relaxTheSigmaField(id) {
  const box = document.getElementById('mbox')
  const sigma = document.getElementById('fSd')
  if (!box || !sigma) return

  // The asterisks say "you cannot save without this", which is no longer true.
  for (const label of box.querySelectorAll('label, .fld > label, h4, .note')) {
    if (/^(Std dev \(σ\)|Optimal|Process specification)\s*\*$/.test(label.textContent.trim())) {
      label.textContent = label.textContent.replace(/\s*\*$/, '')
    }
  }

  let hint = sigma.parentElement?.querySelector('.dl-sigma-note')
  if (!hint) {
    hint = document.createElement('div')
    hint.className = 'note dl-sigma-note'
    sigma.parentElement?.append(hint)
  }
  hint.textContent = 'Optional — worked out from the records if left empty.'

  /*
   * Filled in the capture phase, before the studio's own handler reads it.
   *
   * The dialog's Save is wired with `onclick`; this listens on the way down,
   * so by the time that handler asks for the field there is a number in it.
   */
  const save = [...box.querySelectorAll('button')].find(b => /^Save (tag|reading)$/.test(b.textContent.trim()))
  if (!save || save.dataset.dlSoftSigma) return
  save.dataset.dlSoftSigma = '1'

  save.addEventListener('click', () => {
    if (Number(sigma.value) > 0) return
    const derived = sigmaFor(id)
    if (derived > 0) {
      sigma.value = String(derived)
      hint.textContent = `Worked out as ${derived} — change it if you know better.`
    }
  }, true)
}

/** σ from the reading's own records, or from the spec width, or nothing. */
function sigmaFor(id) {
  const points = (peek('VAL')?.[id]?.h || []).map(point => point.v).filter(Number.isFinite)
  if (points.length >= 2) {
    const mean = points.reduce((sum, v) => sum + v, 0) / points.length
    const variance = points.reduce((sum, v) => sum + (v - mean) ** 2, 0) / (points.length - 1)
    const spread = Math.sqrt(variance)
    if (spread > 0) return Number(spread.toPrecision(3))
  }

  // Min to Max is six σ, which is what a specification means.
  const min = Number(document.getElementById('fMin')?.value)
  const max = Number(document.getElementById('fMax')?.value)
  if (Number.isFinite(min) && Number.isFinite(max) && max > min) {
    return Number(((max - min) / 6).toPrecision(3))
  }

  /*
   * Nothing to work from: a tenth of the optimal, which is a placeholder and
   * is admitted to be one in the hint. Better than a dialog that cannot be
   * left, and the bands it draws are visibly nominal rather than wrong.
   */
  const optimal = Math.abs(Number(document.getElementById('fTyp')?.value))
  return Number.isFinite(optimal) && optimal > 0 ? Number((optimal / 10).toPrecision(3)) : 1
}

/**
 * Decimals for every reading, and the arithmetic, in the Data tab.
 *
 * Decimals is a per-reading setting in its own card, which is right for one
 * reading and wrong for a hundred: a plant wanting two decimals everywhere had
 * to open a hundred cards. This sets them all at once, where the other things
 * that apply to the whole loop already live.
 *
 * The formulas stand beside it rather than behind a button, and rather than
 * under the chart where they were first put: they are reference, read once and
 * then known, and a panel that repeats them under every chart is in the way of
 * the figures it is explaining.
 */
function figuresInTheDataTab() {
  const panel = document.querySelector('[data-rp="data"]')
  if (!panel || panel.querySelector('#dlFigures')) return

  const group = document.createElement('div')
  group.className = 'grp'
  group.id = 'dlFigures'
  group.setAttribute('role', 'group')
  group.setAttribute('aria-label', 'Figures')
  group.innerHTML =
    '<div class="gi">' +
    '<div class="rcol"><label class="mlbl">Decimals' +
    '<select id="dlAllDecimals" title="How many decimals every reading shows">' +
    '<option value="">—</option>' +
    [0, 1, 2, 3, 4].map(n => `<option value="${n}">${n}</option>`).join('') +
    '</select></label></div>' +
    '<div class="dl-formulas">' +
    '<div><code>mean = Σx / n</code></div>' +
    '<div><code>σ = √( Σ(x − mean)² / (n − 1) )</code></div>' +
    '<div><code>CL = mean   ·   bands = CL ± kσ</code></div>' +
    '<div><code>Cp = (Max − Min) / 6σ</code></div>' +
    '<div><code>Cpk = min(Max − mean, mean − Min) / 3σ</code></div>' +
    '<div class="note">σ <b>used</b> is the reading\'s configured σ; σ <b>of data</b> is what the ' +
    'window holds. σ of 0 means every reading is identical — Cp and Cpk then divide by nothing.</div>' +
    '</div></div><span class="gl">Figures</span>'

  panel.append(group)

  const places = group.querySelector('#dlAllDecimals')

  // Blank unless every reading already agrees, because "2" on a loop that is
  // a mixture would be a claim rather than a setting.
  const readings = Object.values(REG() || {})
  const agreed = new Set(readings.map(tag => tag.d ?? 1))
  places.value = agreed.size === 1 ? String([...agreed][0]) : ''

  places.onchange = () => {
    if (places.value === '') return
    const decimals = Number(places.value)
    for (const tag of Object.values(REG() || {})) tag.d = decimals
    window.renderAll?.()
    window.liveCanvas?.(true)
    window.toast?.(`Every reading now shows ${decimals} decimal${decimals === 1 ? '' : 's'}.`)
    onDecimalsChanged?.()
  }
}

/** Told when the loop-wide decimals change, so the document can be stored. */
let onDecimalsChanged = null

/* ------------------------------------------- traceability: a past shift ---*/

/**
 * The plant's own records behind a replayed shift.
 *
 * Traceability replays a past shift on the canvas, and every value it shows
 * comes from the studio's `histVal(id, t)` — which was the simulation, for
 * linked readings as much as for demo ones. Each data label already has its
 * query (its table and column, or a statement of its own), so the replay asks
 * the server for every label's records across the shift being replayed —
 * `/live/history`, one statement per table — and `histVal` answers from those:
 * the label shows the last record taken at or before the moment on the
 * timeline, exactly as the live view shows the newest one.
 *
 * Before the first record of the shift, or while the records are on their way,
 * a linked label shows nothing — never a simulated number in its place.
 */
const replayed = {
  /** `loopId|from|to` of the window in hand, or being read. */
  key: '',
  /** tagId → [{ t, v }] oldest first, numbers only. */
  series: new Map(),
  /** tagId → why it has no records for this window. */
  errors: new Map(),
  loading: false,
  failed: '',
}

const two = n => String(n).padStart(2, '0')
/** A moment as the plant's rows write it: local wall-clock, no zone. */
const wallClock = ms => {
  const d = new Date(ms)
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ` +
    `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`
}

/** The last record at or before `t`, by binary search; null before the first. */
function recordAt(list, t) {
  let lo = 0
  let hi = list.length - 1
  let found = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (list[mid].t <= t) { found = mid; lo = mid + 1 } else hi = mid - 1
  }
  return found < 0 ? null : list[found].v
}

/** Does the replay hold a record for this reading at the moment on the timeline? */
const replayHas = id => !!peek('RP') && replayed.series.has(id)

async function readTheShift(key, from, to) {
  replayed.key = key
  replayed.series = new Map()
  replayed.errors = new Map()
  replayed.loading = true
  replayed.failed = ''
  markChips()

  try {
    const answer = await api.get(
      `/live/history?loopId=${encodeURIComponent(loopId)}` +
      `&from=${encodeURIComponent(wallClock(from))}&to=${encodeURIComponent(wallClock(to))}`)
    if (replayed.key !== key) return
    for (const [id, points] of Object.entries(answer?.series || {})) {
      const list = []
      for (const [at, value] of points) {
        const t = Date.parse(at)
        // Numbers only: a replayed text reading has no position on a gauge.
        if (Number.isFinite(t) && typeof value === 'number' && Number.isFinite(value)) list.push({ t, v: value })
      }
      replayed.series.set(id, list)
    }
    for (const [id, why] of Object.entries(answer?.errors || {})) replayed.errors.set(id, why)
    const found = [...replayed.series.values()].filter(list => list.length).length
    window.toast?.(found
      ? `Traceability · plant records for ${found} reading${found === 1 ? '' : 's'}`
      : 'Traceability · no plant records in this shift for the linked readings')
  } catch (error) {
    if (replayed.key !== key) return
    replayed.failed = error?.message || 'The shift\'s records could not be read.'
    window.toast?.(`Traceability · ${replayed.failed}`)
  } finally {
    if (replayed.key === key) replayed.loading = false
  }

  /*
   * Redrawn from the records: the alarm lane and the events are worked out
   * from `histVal` when the replay opens, so they are worked out again now
   * that it answers with the plant's values; then the canvas, at the moment
   * the timeline is on.
   */
  const RP = peek('RP')
  if (!RP || replayed.key !== key) return
  try {
    window.buildReplayIndex?.()
    window.rpSet?.(RP.T, 'panel')
  } catch { /* the studio redraws on its own timer as well */ }
  markChips()
}

/** Watch for the replay opening, changing shift and closing. */
function followTheReplay() {
  const RP = peek('RP')
  if (!RP || !stored()) {
    if (replayed.key) {
      replayed.key = ''
      replayed.series = new Map()
      replayed.errors = new Map()
      replayed.failed = ''
    }
    return
  }
  // The whole shift, not just the part up to now: a shift still running is
  // read to its end, and the records not yet written simply are not there.
  const from = RP.sh?.t0 ?? RP.t0
  const to = Math.min(RP.sh?.t1 ?? RP.t1, Date.now())
  const key = `${loopId}|${from}|${to - (to % 60_000)}`
  if (key !== replayed.key && to > from) readTheShift(key, from, to)
}

function feedTheReplay() {
  const original = window.histVal
  if (typeof original !== 'function' || original.__dlPlant) return

  const replaced = function histValFromThePlant(id, t) {
    if (!isLinked(id)) return original.call(this, id, t)
    const list = replayed.series.get(id)
    return list ? recordAt(list, t) : null
  }
  replaced.__dlPlant = true
  replaced.original = original
  window.histVal = replaced

  setInterval(followTheReplay, 500)
}

/**
 * The replay's shifts are the plant's, from the backend — the same start times
 * Production uses — rather than the studio's own six-to-two-to-ten. Until the
 * answer lands, the studio's defaults are the plant's already.
 */
function useThePlantsShifts() {
  api.get('/traceability/shifts')
    .then(answer => {
      if (typeof window.setShiftStarts === 'function') window.setShiftStarts(answer?.starts)
    })
    .catch(() => {})
}

export function install({ onDecimals } = {}) {
  if (typeof onDecimals === 'function') onDecimalsChanged = onDecimals
  useThePlantsShifts()
  feedTheReplay()
  figuresInTheDataTab()
  sigmaIsNotRequired()
  /*
   * One handle on the console, for the question this module exists to answer.
   *
   * "The chart says Collecting data… over records that are plainly there" is
   * not answerable from the screen: what matters is whether the fetch ran,
   * what it returned and why it failed, all of which live in this module's
   * own variables. `window.dlLive()` prints them.
   */
  window.dlLive = status

  /*
   * The recent records of a reading, for the live panel's sparkline.
   *
   * `VAL[id].h` only grows when the plant writes a *new* record — see
   * `writeRecord`, which drops a repeat of the one it already has. A reading
   * the plant stamps every few minutes therefore has one point for the first
   * few minutes of a shift and no line beside it, which is the state the
   * bentonite readings were in: a live value and an empty box.
   *
   * The records are already fetched for the trend, so they are lent to the
   * panel rather than polled for again. `seedPanelHistory` is what puts them
   * in hand; this is only the seam the panel reads them through.
   */
  window.dlHistory = id => seriesPoints(id)
  /*
   * For the studio's NO DATA alarm (27zp-no-data.js):
   *  · dlRecordSeen — when this browser last saw a *new* record for the
   *    reading (ms), or null before the first one. Our own clock, so a plant
   *    database on another time zone cannot make a fresh reading look old.
   *  · dlRecordWhen — the record's own date and time as the plant wrote it,
   *    for the alarm text ("last record 2026-11-13 14:20:53").
   */
  window.dlRecordSeen = id => records.get(id)?.seenAt ?? null
  // the moment the plant wrote the newest record (ms, read as local time) — only for "older than a day",
  // where a database on another time zone cannot change the answer
  window.dlRecordAt = id => records.get(id)?.at ?? null
  window.dlRecordWhen = id => {
    const record = records.get(id)
    if (!record) return ''
    return record.date
      ? `${record.date}${record.time ? ' ' + record.time : ''}`
      : String(record.recordedAt || '').replace('T', ' ').replace(/\.\d+Z?$|Z$/, '')
  }
  watchThePanel()

  showNothingWithoutData()
  hideSourceManagement()
  guardSimulation()
  markChips()
  markBadges()
  useRealChartData()
  useARealSpread()
  readInBlue()
  keepTheChartOurs()
  keepBlinksPainted()
  loadChartsOnOpen()
  // Before any chart opens, so the first one drawn is already a window wide.
  defaultWindow()
  followDocumentChanges()
  pollWhenVisibleAgain()

  /*
   * A seam for the browser tests, and for looking at this from a console.
   *
   * It exposes what is already on the page — which readings are live, when
   * they were last checked — and the ability to ask again now rather than
   * waiting out the minute. Nothing here reads anything the page cannot
   * already see, and nothing writes a value.
   */
  window.__dlLive = { status, poll: pollOnce }
}

/** Whether a reading is being driven from the plant. For tests and the UI. */
export const status = () => ({
  loopId,
  live: [...records.keys()],
  linked: linkedIds(),
  /**
   * What each trend window fetched, which is the first thing to ask when a
   * chart says "Collecting data…" over records that are plainly there.
   */
  charts: [...charts.entries()].map(([id, loaded]) => ({
    id,
    points: loaded?.series?.length ?? 0,
    failed: loaded?.failed || null,
  })),
  stale,
  reason,
  problems: Object.fromEntries(problems),
  /** When SandMan was last asked — once a minute while a loop is open. */
  lastCheckAt,
  /** When a reading last actually changed, which is far less often. */
  lastChangeAt,
  pollMs: POLL_MS,
})
