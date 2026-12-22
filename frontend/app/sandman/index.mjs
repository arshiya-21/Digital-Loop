import { enter, session, isAdmin } from './session.mjs'
import * as designs from './designs.mjs'
import * as studio from './studio.mjs'
import * as live from './live.mjs'
import * as databases from './databases.mjs'
import { sourceIdFor } from './databases.mjs'
import * as properties from './properties.mjs'
import * as equipment from './equipment.mjs'
import * as naming from './naming.mjs'
import * as sourcesPage from './sources-page.mjs'
import * as dbForm from './db-form.mjs'
import * as tableVisibility from './table-visibility.mjs'
import * as processChecks from './process-checks.mjs'
import * as sops from './sops.mjs'
import * as qrRegister from './qr-register.mjs'
import * as alertRecords from './alert-records.mjs'
import * as alarmHistory from './alarm-history.mjs'
import { installPublishView } from './publish-view.mjs'
import { installAlertMail } from './alert-mail.mjs'
import * as admin from './admin.mjs'
import * as maint from './maint.mjs'
import { installPublishBar } from './publish-bar.mjs'
import { installShell } from './orbix-shell.mjs'
import { installPublishFill } from './publish-fill.mjs'
import * as kpi from './kpi.mjs'
import * as trace from './trace.mjs'
import { installStudioFixes } from './studio-fixes.mjs'
import { ApiError, connectionApi } from './api.mjs'

/**
 * The Digital Loop build of the studio (v6.8).
 *
 * The editor knows nothing about SandMan, sessions or roles — it draws loops
 * and keeps them in this browser. This module is everything that makes it the
 * Digital Loop application: it opens only through a SandMan session, stores
 * designs on the server, offers the plant's lines, and shows the published
 * loop rather than the editor.
 *
 * What it does *not* do any more is describe the plant's database. v6.8 has
 * its own Database → Table → Tag flow, and the server hands it the real
 * schema through `window.SANDMAN_CONTEXT` as the page is served — so tagging
 * is upstream's, fed with our data, instead of ours bolted on.
 *
 * It reaches the editor only through functions the editor already had; see
 * `studio.mjs`.
 */

const $ = selector => document.querySelector(selector)

/* ------------------------------------------------------------ lock screen ---*/

/**
 * The cover stays up, and says why.
 *
 * It offers no way out of its own. The button that used to be here stood on
 * screen from the first paint — `.dl-locked-go` is `display: inline-block`,
 * which beats the `hidden` attribute — so it could be pressed before this
 * function had decided where it went, while it still carried the template's
 * placeholder href. SandMan frames this page and its own pages refuse to be
 * framed, so that press turned the whole window into "refused to connect".
 *
 * The way back lives in the studio's header, set up from the session and
 * aimed out of the frame — see `#dlBack` below.
 */
function lock(reason) {
  const screen = $('#dlLocked')
  if (!screen) return
  // Not loading any more: the ORBIX mark stops turning and the reason is the message.
  screen.classList.add('dl-failed')
  // the loader stops: the arcs stand still (see #dlLocked.dl-failed in sandman.css)
  $('#dlLockedReason').textContent = reason
}

const unlock = () => {
  document.body.classList.remove('dl-locked')
  $('#dlLocked')?.remove()
  // The plant is on screen as still pictures; its motion starts once the first redraws are done (see boot()).
  setTimeout(() => window.fxPause?.('dl-load', false), MOTION_AFTER_MS)
}

/*
 * A big plant opens still, then moves.
 *
 * Opening one is the heaviest moment the page has: the drawing, every reading
 * and every card are built at once. Hundreds of moving drawings starting in
 * the same second made that moment long enough for Chrome to offer "Page
 * unresponsive". The machines are shown as their still pictures while it
 * opens, and start moving a few seconds after the plant is on screen.
 */
const MOTION_AFTER_MS = 3000

/**
 * Are we inside SandMan's page rather than a tab of our own?
 *
 * SandMan opens the studio in a full-page iframe. That changes one thing: a
 * link out of here must replace the whole page, not load SandMan inside
 * SandMan. Reading `window.top` across origins throws, and being blocked is
 * itself the answer — a frame we cannot see out of is still a frame.
 */
function embedded() {
  try {
    return window.top !== window.self
  } catch {
    return true
  }
}

/* --------------------------------------------------------- the line strip ---
 *
 * A line has one design, so choosing a line is choosing a design. Lines with
 * nothing on them are still listed and say so — for an administrator that is
 * the prompt to draw one.
 *
 * It goes in the header's right-hand group, where the studio puts the customer
 * chip: the plant and the line are the document's identity here, and the chip
 * says the same thing less usefully.
 */
function buildLineStrip() {
  const strip = document.createElement('div')
  strip.id = 'dlLineBar'
  strip.className = 'dl-linebar'
  strip.innerHTML = `
    <label class="dl-linelabel" id="dlPlant" for="dlLine"></label>
    <select id="dlLine" aria-label="Production line"></select>
    <button type="button" id="dlPublish" class="dl-publish" hidden></button>
    <a class="dl-back" id="dlBack" href="/" title="Leave the studio and go back to SandMan">
      <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor"
           stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M10 3.5 5.5 8l4.5 4.5" />
      </svg>
      Back
    </a>`

  // The studio's customer chip stays, as in ORBIX v59's design header: the
  // line strip it used to duplicate now lives in the ORBIX header instead.

  placeStrip(strip)
  followPublishView(strip)

  // The name, and the whole of it on hover: the header cuts it short rather
  // than pushing the line, the publish pill and the way back off the screen.
  const plant = $('#dlPlant')
  plant.textContent = session.foundry.name
  plant.title = session.foundry.name
  const back = $('#dlBack')
  back.href = session.sandmanUrl || '/'
  if (embedded()) back.target = '_top'
  $('#dlLine').addEventListener('change', event => opening(() => openLine(event.target.value)))
  $('#dlPublish').addEventListener('click', togglePublish)
}

/**
 * Where the strip belongs right now.
 *
 * The publish view is full screen: it covers the header, which is where the
 * plant, the line and the way out live. Leaving them behind it would mean an
 * operator — who never leaves that view — could not change line or get back
 * to SandMan at all.
 *
 * So the strip moves rather than being duplicated. One element, in the header
 * or in the publish view's own bar, which is the only arrangement where the
 * two cannot drift out of step.
 */
function placeStrip(strip) {
  const inPublish = document.body.classList.contains('present')
  // The bar only exists in that view, and the preview note lives in it.
  if (inPublish) sayWhetherThePlantSeesThis()

  /*
   * With the ORBIX side bar (orbix-shell.mjs) the strip lives in it, in every
   * view: the lines of the cockpit under the plant. The publish bar keeps
   * ORBIX's own structure; in the publish view the side bar is one press away
   * (the side-bar button in the bar).
   */
  const headerSlot = document.getElementById('oxLineSlot')
  if (headerSlot) {
    strip.classList.remove('dl-in-publish')
    if (strip.parentElement !== headerSlot) headerSlot.append(strip)
    return
  }

  // Without it (the shell failed to build): the bar's right island, as before.
  const island = document.querySelector('#pbar .ox-right')
  const home = inPublish
    ? island || document.getElementById('pbar')
    : document.getElementById('custChip')?.parentElement ||
      document.querySelector('header.hdr .r')
  if (!home || strip.parentElement === home) return

  strip.classList.toggle('dl-in-publish', inPublish)
  if (inPublish && island) island.insertBefore(strip, island.querySelector('#oxFs'))
  else if (inPublish) home.append(strip)
  else home.prepend(strip)
}

/**
 * Follow the studio in and out of the publish view.
 *
 * It toggles a class on `body`; watching that is cheaper and far less brittle
 * than wrapping `setPresent`, which the studio calls from several places and
 * may rename.
 */
function followPublishView(strip) {
  new MutationObserver(() => placeStrip(strip))
    .observe(document.body, { attributes: true, attributeFilter: ['class'] })
}

/**
 * The line the dropdown is standing on.
 *
 * Not the same as the open design's line: an empty line has no design, and the
 * dropdown must still show where you are rather than snapping back.
 */
let standingLine = null

/**
 * Whether the canvas was started with New since the last open or save.
 *
 * A line may hold several loops, so a blank canvas on a line that already has
 * one is ambiguous: redrawing the line, or drawing a rebuild beside it. This
 * is what makes the next Save ask instead of guessing — and it is cleared by
 * opening anything or by saving, so it only ever colours the save that
 * follows New.
 */
let startedFresh = false

/**
 * The studio's New, which clears the canvas.
 *
 * The ribbon routes it through the hidden File select rather than a function
 * of its own — `fileAct('blank')` sets the value and dispatches `change` — so
 * that is what this listens for, in the capture phase, before the studio acts
 * on it.
 */
function watchForNew() {
  const file = document.getElementById('selFile')
  if (!file || file.dataset.dlWatched) return
  file.dataset.dlWatched = '1'
  file.addEventListener('change', event => {
    if (event.target.value !== 'blank') return
    startedFresh = true
    // The studio acts on this event after us — see the capture phase above —
    // so the clearing below waits for it.
    requestAnimationFrame(clearTheLastLoopsNumbers)
  }, true)
}

/**
 * Nothing of the last loop left on a blank canvas.
 *
 * `blankDoc()` carries no processes, so the compliance badges have nothing to
 * draw from the moment New runs — but the layer they live in is only rewritten
 * when something asks it to, and the footer's "Checks 69 % OK · 4 overdue" is
 * the same. Pressing New left both standing on an empty canvas: a percentage
 * and an overdue count belonging to a loop that is no longer open, floating
 * where its area used to be, until the next redraw happened along a few
 * seconds later.
 *
 * Numbers about nothing are worse than no numbers, and these are the kind
 * somebody acts on. So the layer is emptied outright and the studio is asked
 * to recount — one of those is belt and the other braces, because which of
 * them runs depends on a drop we do not control.
 */
function clearTheLastLoopsNumbers() {
  const badges = document.getElementById('Lpbadge')
  if (badges) badges.innerHTML = ''

  // And the invitation back into the middle: the card never went away, so
  // nothing it watches changed, and it kept the place it was given against
  // the loop that has just been cleared.
  studio.recentreEmptyCard()

  for (const redraw of ['cpDrawBadges', 'cpStatus', 'cpAlerts', 'liveCanvas']) {
    try {
      window[redraw]?.()
    } catch {
      // A drop that renamed one of these is not a reason to leave the canvas
      // half cleared; the layer above is already empty either way.
    }
  }
}

function refreshLineStrip() {
  const select = $('#dlLine')
  if (!select) return

  const openLineId = standingLine || designs.current?.lineId || ''
  select.innerHTML = ''
  for (const line of session.lines) {
    const design = designs.designOnLine(line.id)
    const option = document.createElement('option')
    option.value = line.id
    // Every line is listed for everyone. An operator standing on an empty one
    // is told nothing is published there, which is worth knowing; an
    // administrator is being invited to draw it.
    option.textContent = line.name
    option.dataset.has = design ? '1' : ''
    select.append(option)
  }
  select.value = openLineId

  const publish = $('#dlPublish')
  if (!isAdmin() || !designs.current) {
    publish.hidden = true
    return
  }

  publish.hidden = false
  const design = designs.current
  const live = design.status === 'published'
  // Saved work the plant cannot see yet — the one state worth noticing.
  const ahead = live && design.publishedVersion > 0 &&
    design.latestVersion > design.publishedVersion

  publish.dataset.state = ahead ? 'ahead' : live ? 'live' : 'draft'
  publish.textContent = ahead
    ? `Publish v${design.latestVersion}`
    : live
      ? `Published · v${design.publishedVersion}`
      : `Publish v${design.latestVersion}`
  publish.title = ahead
    ? `The foundry is still seeing v${design.publishedVersion}. ` +
      `Publish to show them v${design.latestVersion}.`
    : live
      ? 'Everyone in this foundry can see this version — click to hide it again'
      : 'Not published — click to show this version to the foundry'

  sayWhetherThePlantSeesThis()
}

/**
 * The Publish *view* is not publishing, and says so while it looks like it is.
 *
 * There are two things called Publish on this screen: the ribbon tab, which
 * switches to the full-screen operator view, and the pill in the header, which
 * is the one that shows the loop to the plant. An administrator presses the
 * tab, gets the operator's screen with the loop on it, and has every reason to
 * believe the plant is looking at the same thing. The pill that would have
 * told them otherwise is behind the full-screen view.
 *
 * Measured on this plant: `Final Version` had been through fifty-five saves,
 * the administrator reported it published, and every design on Disa 230C was
 * still `status = 'draft'` with no published version at all. The operators saw
 * "No loop published for Disa 230C yet" the whole time.
 *
 * So the preview says it is a preview, in the view itself, with the button
 * that makes it true beside it.
 */
function sayWhetherThePlantSeesThis() {
  const bar = document.getElementById('pbar')
  const design = designs.current
  const preview = isAdmin() && design && design.status !== 'published'

  let note = document.getElementById('dlPreview')
  if (!bar || !preview) {
    note?.remove()
    return
  }

  if (!note) {
    note = document.createElement('div')
    note.id = 'dlPreview'
    note.className = 'dl-preview'
    note.innerHTML =
      '<span class="dl-preview-what"></span>' +
      '<button type="button" class="dl-preview-go"></button>'
    note.querySelector('.dl-preview-go').addEventListener('click', togglePublish)
    bar.prepend(note)
  }

  note.querySelector('.dl-preview-what').textContent =
    `Preview — the plant is not seeing ${design.name} yet.`
  note.querySelector('.dl-preview-go').textContent = `Publish v${design.latestVersion}`
}

/* ------------------------------------------------------------------ opening ---*/

/**
 * The view everybody lands in.
 *
 * Publish, for both roles. An operator has nothing else; an administrator is
 * shown what the plant sees and switches to Design to change it, which is one
 * click and makes "what is live" the default question rather than an
 * afterthought.
 */
function showPublished() {
  studio.setMode('monitor')
  studio.setPresent(true)
}

/* --------------------------------------------------------- an empty line ---
 *
 * A blank canvas tells nobody anything.
 *
 * There are two ways to end up looking at one — the line has no design yet, or
 * its design was drawn in the previous studio — and two people it can happen
 * to. An operator needs to know it is not broken and who to ask; an
 * administrator needs the way to start. Neither is served by an empty screen
 * and a toast that has already gone.
 *
 * Shown only in the publish view, by CSS. In Design the canvas is where the
 * work happens and a card sitting on it would be in the way.
 */
function emptyNotice({ heading, body, action, actions = action ? [action] : [] }) {
  document.getElementById('dlEmpty')?.remove()

  const card = document.createElement('div')
  card.id = 'dlEmpty'
  card.className = 'dl-empty'
  card.innerHTML = `
    <div class="dl-empty-card">
      <h2></h2>
      <p></p>
    </div>`
  card.querySelector('h2').textContent = heading
  card.querySelector('p').textContent = body

  for (const item of actions) {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'dl-empty-go'
    button.textContent = item.label
    button.addEventListener('click', item.run)
    card.querySelector('.dl-empty-card').append(button)
  }

  // Over the canvas, inside the element the publish view sizes itself to.
  const canvas = document.getElementById('cwrap') || document.body
  canvas.append(card)

  /*
   * An empty line has no plant to control, so it offers no controls.
   *
   * The publish view's bar is Fault alarm, System diagnosis, Silence alarm,
   * Fault reset — the operator's panel for a running line. Over "No loop
   * published for Disa 230C yet" it was a row of red and amber buttons
   * standing on nothing: "Fault alarm (0)" on a line with no readings reads as
   * an alarm system saying all is well, when there is no system. Worse, Fault
   * reset and Silence alarm invite a press that cannot do anything.
   *
   * The strip beside them stays — the line picker and the way back are how
   * somebody leaves this screen, and they are the only two things on it that
   * still mean something.
   */
  document.body.classList.add('dl-no-loop')
}

const clearEmptyNotice = () => {
  document.getElementById('dlEmpty')?.remove()
  document.body.classList.remove('dl-no-loop')
  // A real loop replaces the demo, banner and all.
  document.getElementById('dlDemo')?.remove()
  document.body.classList.remove('dl-demo')
}

/** The administrator's way out of an empty line: leave publish, start drawing. */
const startDesigning = () => {
  clearEmptyNotice()
  document.getElementById('pExit')?.click()
  studio.setMode('design')
}

/** What to say about an empty canvas, to whoever is looking at it. */
function explainEmpty({ lineName, oldFormat, designName }) {
  if (isAdmin()) {
    emptyNotice({
      heading: oldFormat
        ? `“${designName}” was drawn in the previous studio`
        : `No loop on ${lineName} yet`,
      body: oldFormat
        ? 'It cannot be opened here. Draw it again and Save — it becomes a new ' +
          'version of the same design, and the old ones stay in its history.'
        : `Nothing has been drawn for ${lineName}. Switch to Design, build the ` +
          'loop, then Save and Publish it.',
      actions: [
        { label: 'Go to Design', run: startDesigning },
        // ORBIX's demo, on screen only, with "Save as <line>'s loop" on its banner.
        { label: 'Start from the demo', run: () => showDemo({ lineName, designName, oldFormat }) },
      ],
    })
    return
  }

  emptyNotice({
    heading: oldFormat
      ? `“${designName}” cannot be shown here yet`
      : `No loop published for ${lineName} yet`,
    body: oldFormat
      ? 'It was drawn in the previous studio. Ask an administrator to draw it again.'
      : 'Ask an administrator to design this line and publish it.',
  })
}

/**
 * ORBIX's "Opening Digital Twin…" over the plant while another line or loop
 * is read and drawn, so the old one is not taken for the new one meanwhile.
 */
async function opening(work) {
  let cover = $('#oxLoad')
  if (!cover) {
    cover = document.createElement('div')
    cover.id = 'oxLoad'
    cover.className = 'done'
    cover.innerHTML = '<div><span class="ox-spin" aria-hidden="true"><img src="sandman/orbix/ox-load-body.svg" alt=""><img class="ox-arc" src="sandman/orbix/ox-load-arcs.svg" alt=""></span><span>Opening Digital Twin…</span></div>'
    document.body.append(cover)
  }
  cover.classList.remove('done')
  try {
    return await work()
  } finally {
    cover.classList.add('done')
  }
}

async function openLine(lineId) {
  // Administration belongs to the loop that is open; save it before leaving.
  await admin.beforeLoopChange()
  maint.beforeLoopChange()
  standingLine = lineId ? String(lineId) : null

  const design = designs.designOnLine(lineId)
  if (!design) {
    // The canvas is emptied either way: leaving the previous line's loop on
    // screen would be claiming this line has a design when it has not.
    designs.close()
    alertRecords.stop()
    alarmHistory.stop()
    const lineName = designs.lineNameFor(lineId) || 'this line'
    // Nothing is open, so nothing is linked to the plant.
    live.stop()
    // The view first, then the drawing, then the fit — see openDesign.
    showPublished()
    refreshLineStrip()
    // Nothing was opened, so there is nothing a save could overwrite.
    openedWith = 0
    /*
     * Nothing saved for this line: say so. The demo is not put up on its own
     * any more — it is the same drawing a line's real loop is usually started
     * from, and showing it on every empty line made every line look like the
     * one that has a loop. An administrator can still start from it.
     */
    studio.write(studio.blank(`${lineName} loop`))
    explainEmpty({ lineName })
    studio.fitWholeLoop()
    return
  }
  await openDesign(design.id)
}

/* ----------------------------------------------------------- the demo loop ---
 *
 * A line with nothing to show gets the demo loop, on screen only.
 *
 * The demo is ORBIX v59's own (Final Version 150T 2: 255 items, sand muller,
 * moulding, pouring, shakeout, KPI tiles), kept as a static file beside this
 * module — `demo-loop.json`. It is drawn and simulated exactly like a real
 * loop, and it is never stored: nothing here calls the API. An administrator
 * who wants it as the line's loop presses Save, which is the ordinary Save —
 * it asks for a name and creates the loop, or stores the next version of an
 * old-format one. Until then the database holds what it held before.
 */
let demoCache = null
async function loadDemo() {
  if (!demoCache) {
    const response = await fetch('sandman/demo-loop.json', { credentials: 'same-origin' })
    if (!response.ok) throw new Error(`demo loop: ${response.status}`)
    demoCache = await response.json()
  }
  // A fresh copy every time: the studio edits the document it is given.
  return structuredClone(demoCache)
}

/**
 * The demo's readings, pointed at this plant's own database.
 *
 * ORBIX's demo links 152 readings to its Mueller connection by id, each with
 * the query that reads it (`SELECT … FROM mueller_data.pouring_data …`). That
 * id means nothing here; this plant's connection to the same database has its
 * own. So every link is moved to the plant's connection — the one whose
 * database is `mueller_data`, or the only one there is — and the queries stay
 * exactly as ORBIX wrote them.
 *
 * The links matter for Save: a saved demo reads the plant through them like
 * any loop. Until then the server reads the demo's readings itself, from the
 * demo file on its own disk (GET /live/demo-values) — never from the browser.
 */
async function connectDemo(layout) {
  let connections = []
  try {
    connections = await connectionApi.list()
  } catch {
    return
  }
  const wanted = new Set(Object.values(layout.REG)
    .map(tag => /FROM\s+`?(\w+)`?\./i.exec(tag?.link?.sql || '')?.[1] || tag?.link?.db)
    .filter(Boolean))
  const target = connections.find(c => wanted.has(c.database)) ||
    (connections.length === 1 ? connections[0] : null)
  if (!target) return
  const source = sourceIdFor(target)
  for (const tag of Object.values(layout.REG)) {
    if (tag?.link && typeof tag.link.src === 'string' && tag.link.src.startsWith('conn_')) {
      tag.link.src = source
    }
  }
  demoConnection = target
}
/** The connection the demo's readings were pointed at, for the banner. */
let demoConnection = null

async function showDemo({ lineName, oldFormat = false, designName = '' }) {
  let layout
  try {
    layout = await loadDemo()
  } catch (error) {
    console.error('The demo loop could not be loaded:', error)
    return false
  }
  clearEmptyNotice()
  if (isAdmin()) await connectDemo(layout)
  studio.write({ DOC: layout.DOC, REG: layout.REG })
  document.body.classList.add('dl-demo')
  // Its readings, live from this plant's database — read by the server from the
  // demo file itself (GET /live/demo-values); nothing is stored.
  live.start(live.DEMO_LOOP)

  const banner = document.createElement('div')
  banner.id = 'dlDemo'
  banner.className = 'dl-demo-note'
  banner.innerHTML = '<b>Demo loop</b><span></span>'
  banner.querySelector('span').textContent = oldFormat
    ? `“${designName}” was drawn in the previous studio — showing the demo instead. Not saved.`
    : `Nothing is published for ${lineName} yet — this is the demo, not saved.`
  if (isAdmin() && demoConnection) {
    const linked = Object.values(layout.REG).filter(t => t?.link?.src === sourceIdFor(demoConnection)).length
    banner.querySelector('span').textContent +=
      ` ${linked} readings read live from ${demoConnection.label || demoConnection.database}.`
  }
  if (isAdmin()) {
    const save = document.createElement('button')
    save.type = 'button'
    save.textContent = `Save as ${lineName}'s loop`
    save.title = 'Stores this drawing in the database for this line (it is not published until you press Publish)'
    save.addEventListener('click', () => saveToServer())
    banner.append(save)
  }
  document.getElementById('dlDemo')?.remove()
  ;(document.getElementById('cwrap') || document.body).append(banner)
  return true
}

async function openDesign(designId) {
  await admin.beforeLoopChange()
  maint.beforeLoopChange()
  const layout = await designs.open(designId)
  standingLine = designs.current.lineId
  // Whatever was on the canvas is gone; the next Save is about this loop.
  startedFresh = false

  /*
   * A design from the previous studio.
   *
   * Those rows were kept on purpose rather than deleted, so they can still be
   * read, exported and counted — but this studio has no reader for them. The
   * canvas is emptied and the reason is said plainly, because the alternative
   * is a blank screen that looks like a loading failure.
   *
   * For an administrator it is also an invitation: drawing the line again and
   * saving puts a new version on the same design, and the old ones stay in the
   * history where they were.
   */
  if (!studio.canOpen(layout)) {
    const design = designs.current
    /*
     * Nothing was opened here either: the stored design is in the previous
     * format and could not be drawn. Saving over it with a new-format version
     * is exactly what this screen invites, so the guard must not stand in the
     * way of it.
     */
    // Drawn in the previous studio: nothing on the canvas, nothing to read.
    live.stop()
    alarmHistory.stop()
    showPublished()
    applyRole()
    refreshLineStrip()
    openedWith = 0
    const lineName = design.lineName || designs.lineNameFor(design.lineId)
    studio.write(studio.blank(design.name || `${design.lineName} loop`))
    explainEmpty({ lineName, designName: design.name, oldFormat: true })
    studio.fitWholeLoop()
    return
  }

  /*
   * The order here is what decides whether opening looks settled or jumpy.
   *
   * The publish view is entered first, because it hides the header and shows
   * its own bar — the canvas is a different size in it, and a loop fitted to
   * the design canvas has to be fitted again the moment that happens. The
   * role and the line strip follow, because an operator has fewer controls and
   * the strip's width decides whether the publish bar is one row or two; both
   * change the height of the canvas.
   *
   * Only then is the loop drawn, and the fit is last, when everything it
   * measures has stopped moving.
   */
  showPublished()
  applyRole()
  refreshLineStrip()

  chipQuietUntil = Date.now() + 2000
  studio.write(layout)
  openedWith = studio.size(layout)
  saveChip('saved')
  clearEmptyNotice()
  studio.fitWholeLoop()

  /*
   * Readings last, because what is linked is a property of the document that
   * was just loaded — and because the first poll should not delay the drawing
   * appearing. Linked readings take over from the simulation within a second
   * or so; unlinked ones carry on being simulated, marked Demo.
   */
  live.start(designs.current.id)

  /*
   * And the written procedures, from their own tables rather than from inside
   * the drawing — see sops.mjs. Not awaited: the Process & SOP panel is not
   * on screen yet, and it redraws when they land.
   */
  sops.adopt(designs.current.id)

  /*
   * The machines' QR codes, from the server's register — see qr-register.mjs.
   * Not awaited, for the same reason: a slow answer must not delay the drawing.
   */
  qrRegister.adopt(designs.current.id, { isAdmin: isAdmin() })

  /*
   * Tickets, alert days, engineered-alert history and the email log, from
   * their own tables — see alert-records.mjs. Not awaited, like the QR codes.
   */
  alertRecords.adopt(designs.current.id)

  // Fault alarms into the database, one row per episode — see alarm-history.mjs.
  alarmHistory.start(designs.current.id)
}

/* ------------------------------------------------------------- saving ------ */

/**
 * How much was on the canvas when this design was opened.
 *
 * Saving an empty canvas over a drawn loop is almost never what somebody
 * meant, and from the outside it is indistinguishable from losing the work:
 * versions are immutable so nothing is destroyed, but the newest version is
 * what an administrator opens next time, so the loop looks gone.
 *
 * It has already happened once — a design went from 97 items to two empty
 * versions within half an hour.
 */
let openedWith = 0

/*
 * The save chip at the top ("● Saved") tells the truth about the server.
 *
 * The studio's own chip said "Saved" because it saved to this browser after
 * every change. Here that save is switched off (`captureSaves`): a change is
 * on screen only until an administrator presses Save, which stores a new
 * version. So the chip says "Not saved — press Save" after any change, and
 * "Saved v70 · 16:10" when the server has the version. Changes made while a
 * loop is being opened are not edits and are ignored.
 */
let chipQuietUntil = 0
function saveChip(state, version) {
  const chip = document.getElementById('saveSt')
  if (!chip) return
  if (state === 'dirty') {
    if (!isAdmin() || Date.now() < chipQuietUntil) return
    chip.textContent = '● Not saved — press Save'
    chip.className = 'savest busy'
    chip.title = 'These changes are on this screen only. Press Save (Ctrl+S) to store them in the database as a new version.'
    return
  }
  const at = new Date().toTimeString().slice(0, 5)
  chip.textContent = `● Saved${version ? ' v' + version : ''} · ${at}`
  chip.className = 'savest ok'
  chip.title = 'Everything on screen is stored in the database.'
}

async function saveToServer() {
  if (!isAdmin()) {
    studio.toast('Viewing only — ask an administrator to change this loop.')
    return
  }

  const document_ = studio.read()

  /*
   * A canvas started with New is a new loop; anything else is a version.
   *
   * That is the whole rule. Saving a loop that was opened stores the next
   * version of it, which is what every save but this one does; saving a
   * canvas that was started from nothing stores a loop of its own and leaves
   * the one that was open where it is. Only the name is asked for, because
   * that is the part nobody can work out from the drawing.
   */
  if (startedFresh && designs.current && standingLine) {
    const open = designs.current
    const lineName = designs.lineNameFor(standingLine) || open.lineName

    const name = await studio.askName({
      title: 'Name this loop',
      label: 'Loop name',
      value: freeLoopName(standingLine, nameOnCanvas(document_) || `${lineName} loop`),
      hint: `A new loop on ${lineName}, started from an empty canvas. ` +
        `${open.name} stays where it is, at version ${open.latestVersion}.`,
      action: 'Create',
    })
    if (!name) {
      studio.toast('Not saved — nothing on the server has changed.')
      return
    }

    const made = await designs.create(name, standingLine, titled(document_, name))
    startedFresh = false
    await openDesign(made.id)
    studio.toast(`Created ${name} on ${lineName} as version 1. ${open.name} is untouched.`)
    return
  }

  /*
   * Do not replace a drawn loop with an empty one without asking.
   *
   * Clearing a line deliberately is legitimate, so this confirms rather than
   * forbids — but the default answer is no, and the message says what will
   * happen rather than asking "are you sure".
   */
  if (designs.current && openedWith > 0 && studio.size(document_) === 0) {
    const ok = confirm(
      `The canvas is empty, but ${designs.current.name} has ${openedWith} items in it.\n\n` +
      'Saving now stores an empty loop as the newest version, and that is what ' +
      'opens next time.\n\nSave an empty loop anyway?'
    )
    if (!ok) {
      studio.toast('Not saved — the loop on the server is unchanged.')
      return
    }
  }

  // Standing on a line with nothing open, Save is what creates the loop: the
  // line is already picked and the canvas is already its first version.
  if (!designs.current) {
    if (!standingLine) {
      studio.toast('Pick a line first, then Save to create its design.')
      return
    }
    /*
     * The saves that ask are the ones that make a loop, and they ask one
     * thing: its name. That is what everyone sees from then on — in the
     * publish banner and in every toast — and it is the part nobody can work
     * out from the drawing. Afterwards Save stores a version and says so.
     */
    const name = await studio.askName({
      title: 'Name this loop',
      label: 'Loop name',
      value: freeLoopName(
        standingLine,
        nameOnCanvas(document_) || `${designs.lineNameFor(standingLine)} loop`
      ),
      hint: `It is the loop for ${designs.lineNameFor(standingLine)}, and this is its first version.`,
      action: 'Create',
    })
    if (!name) {
      studio.toast('Not saved — nothing has been stored for this line yet.')
      return
    }

    const made = await designs.create(name, standingLine, titled(document_, name))
    startedFresh = false
    await openDesign(made.id)
    studio.toast(`Created ${name} on ${designs.lineNameFor(standingLine)} as version 1.`)
    return
  }

  /*
   * The name on the drawing is the loop's name.
   *
   * The box at the top of the window is where anybody would go to name this
   * thing, and it is the name on the drawing from then on — so a loop called
   * "Final Version" on screen saying "Saved DemoLoop3 as version 76" is the
   * studio disagreeing with itself. Renaming here keeps the two the same.
   *
   * It is a rename, not a new loop: the versions, the history and whatever is
   * published stay exactly where they are.
   */
  const title = nameOnCanvas(document_)
  let renamed = null
  let refused = null
  if (title && title !== designs.current.name) {
    const was = designs.current.name
    try {
      await designs.rename(title)
      renamed = was
    } catch (error) {
      // A name another loop on this line already has. The drawing still
      // saves — losing the work over the label would be the worse answer —
      // and the refusal is said in the one message about this save, not in a
      // toast the next one wipes out.
      refused = error.message
    }
  }

  // Tickets and alert history are in their own tables, not in every version of the drawing.
  await alertRecords.flush()
  alertRecords.stripFromLayout(document_)
  // Which process area each machine is in, worked out by the studio (it knows every drawing's size), so the
  // server-side alert checker routes emails by zone exactly as the screen does.
  try {
    const zones = studio.peek('afZones'), members = studio.peek('afMembers')
    if (typeof zones === 'function' && typeof members === 'function' && document_.DOC) {
      const map = {}
      for (const z of zones()) for (const b of members(z)) if (!map[b.id]) map[b.id] = z.id
      document_.DOC.zoneMap = map
    }
  } catch (error) {
    console.error('Recording the process areas failed:', error)
  }
  const version = await designs.save(document_)
  saveChip('saved', version)
  // Saved, so it is this line's loop now and no longer "the demo".
  clearEmptyNotice()
  // What is on the canvas now is the thing to compare against next time.
  openedWith = studio.size(document_)
  startedFresh = false

  /*
   * And the written procedures into their own tables, after the drawing.
   *
   * After, because a procedure is written against a loop and the loop has to
   * exist first. Not awaited and not allowed to fail the save: the drawing is
   * stored by this point, and a procedure that did not reach its table is
   * worth a line in the console rather than a message saying the save failed.
   */
  sops.store(designs.current.id)
  // The equipment register follows the saved version, so a QR printed from it opens a machine that exists.
  qrRegister.registerEquipment()
  studio.toast(
    `Saved ${designs.current.name} as version ${version}. ` +
    (renamed ? `Renamed from ${renamed}. ` : '') +
    (refused ? `Still called ${designs.current.name}: ${refused} ` : '') +
    (designs.current.status === 'published'
      ? 'Publish again to show it to the plant.'
      : 'Publish it when it is ready.')
  )
  refreshLineStrip()
}

/** The name on the canvas, unless it is the studio's own placeholder. */
function nameOnCanvas(document_) {
  const drawn = document_?.DOC?.name?.trim()
  return drawn && !/^(new flowsheet|untitled)/i.test(drawn) ? drawn : ''
}

/**
 * The drawing, under the name the loop was given.
 *
 * A loop made from a blank canvas carries the studio's placeholder title, so
 * the strip at the top said "New flowsheet" over a loop called "Bay two
 * trial". The name is stored with the drawing as well as on the loop, and
 * written into the box where the title is shown.
 */
function titled(document_, name) {
  const doc = studio.peek('DOC')
  if (doc) doc.name = name
  const box = document.getElementById('docName')
  if (box) box.value = name

  return { ...document_, DOC: { ...(document_.DOC || {}), name } }
}

/**
 * A name no loop on this line is using.
 *
 * Two loops on a line may not share one — that is how they are told apart —
 * and the server refuses the second. Suggesting "Disa 230C loop 2" is kinder
 * than letting Save fail on a name the person did not choose.
 */
function freeLoopName(lineId, wanted) {
  const taken = new Set(designs.designsOnLine(lineId).map(loop => loop.name))
  if (!taken.has(wanted)) return wanted
  for (let n = 2; n < 100; n++) {
    if (!taken.has(`${wanted} ${n}`)) return `${wanted} ${n}`
  }
  return `${wanted} ${Date.now()}`
}

/**
 * Open — the loops on this line, to choose from.
 *
 * It used to open the newest and, when that was already open, say so and stop.
 * That holds while a line has one loop, and stops holding the moment somebody
 * presses New: the blank canvas is saved, it becomes the newest, and the loop
 * they built is behind it with nothing offering to open it. Open then refused
 * to open anything, which is the one thing a button called Open must not do.
 *
 * With one loop there is still nothing to choose, so it opens it. With more
 * than one it asks — see `pickLoop`.
 */
async function openAnotherLoop() {
  const lineId = standingLine || designs.current?.lineId
  if (!lineId) {
    studio.toast('Pick a line at the top first.')
    return
  }

  // From the server, not from the copy taken when the studio opened: somebody
  // else may have saved since.
  try {
    await designs.reload()
  } catch (error) {
    studio.toast(error.message)
  }

  const lineName = designs.lineNameFor(lineId) || 'this line'
  const onLine = designs.designsOnLine(lineId)
  if (!onLine.length) {
    studio.toast(`Nothing has been drawn for ${lineName} yet — draw it and press Save.`)
    return
  }

  if (onLine.length === 1) {
    if (onLine[0].id === designs.current?.id) {
      studio.toast(`${onLine[0].name} is the only loop on ${lineName}, and it is already open.`)
      return
    }
    await openDesign(onLine[0].id)
    studio.toast(`Opened ${designs.current.name}.`)
    return
  }

  const chosen = await studio.pickLoop({
    loops: onLine,
    lineName,
    openId: designs.current?.id || null,
  })
  if (!chosen) return
  if (chosen === designs.current?.id) {
    studio.toast(`${designs.current.name} is already open.`)
    return
  }

  await openDesign(chosen)
  studio.toast(`Opened ${designs.current.name}.`)
}

async function togglePublish() {
  if (!designs.current) return
  try {
    if (designs.current.status === 'published') {
      await designs.unpublish()
      studio.toast(`${designs.current.name} hidden — nobody in this foundry can open it now.`)
    } else {
      const result = await designs.publish()
      // A line shows one loop at a time, so publishing this one took the other
      // off the plant's screens. Said here rather than found out there.
      const replaced = (result?.replaced || []).join(', ')
      studio.toast(
        `${designs.current.name} published — everyone in this foundry can see it.` +
        (replaced ? ` ${replaced} is no longer published.` : '')
      )
    }
    refreshLineStrip()
  } catch (error) {
    reportFailure(error)
  }
}

/** A publish refused for missing data tags names the offending equipment. */
function reportFailure(error) {
  if (error instanceof ApiError && error.code === 'missing_data_tags') {
    const items = (error.detail?.missing || []).map(item => item.name || item.id).join(', ')
    /*
     * A refused publish is told in a box, not a toast.
     *
     * This is the one failure where the screen afterwards looks exactly like
     * success — the loop is still open, the drawing is still there, and the
     * only difference is on somebody else's terminal. A plant spent a day
     * believing a loop was published because the toast saying otherwise had
     * come and gone: an administrator pressed Publish on a loop whose single
     * reading was not linked to anything, the API refused it for exactly that
     * reason, and the operators went on seeing "No loop published".
     */
    studio.say({
      title: 'Not published',
      body: `${error.message}${items ? `\n\nWaiting on: ${items}` : ''}`,
      hint: 'Nothing has changed for the plant — whatever was published before is still what they see.',
    })
    return
  }
  studio.toast(error.message)
}

/* -------------------------------------------------------------- the role ---
 *
 * Hiding the editing chrome from an operator is presentation only. The API
 * refuses their writes regardless, which is the actual control — this is so
 * they are not shown tools that would only fail.
 */
function applyRole() {
  document.body.classList.toggle('dl-viewer', !isAdmin())
  document.body.classList.toggle('dl-admin', isAdmin())
}

/* ----------------------------------------------------------------- boot ---- */

async function boot() {
  // The page has arrived (black loader); now the plant is being opened (white "Opening Digital Twin…").
  document.getElementById('dlLocked')?.classList.add('dl-stage2')
  window.fxPause?.('dl-load', true)
  const result = await enter()
  if (!result.ok) {
    lock(result.reason)
    return
  }

  /*
   * Everything past this point is guarded.
   *
   * `unlock()` is the last thing that happens, so anything that threw on the
   * way left the cover up reading "Opening…" — for ever, with no reason and no
   * way out. A failure here is rare but not impossible, and the one screen
   * somebody cannot leave is the worst place to put it.
   */
  try {
    if (!(await studio.whenReady())) {
      /*
       * Say which of the two it was.
       *
       * The editor builds its own markup as it runs, so `#cv` on the page but
       * no functions means it started and stopped partway; neither means the
       * script never arrived at all. Those have completely different causes
       * and the same message served neither.
       */
      const drewItself = !!document.querySelector('#cv')
      throw new Error(
        drewItself
          ? 'The studio started but did not finish — reload the page.'
          : 'The studio could not be loaded. Check that the Digital Loop server is running, then reload.'
      )
    }

    studio.defaultToLightTheme()
    // Fixes to the engine made from outside it (memory held by Parameters monitoring) — studio-fixes.mjs.
    installStudioFixes()
    // "Build your sand loop" belongs on the page it is talking about, not in
    // the middle of the window while the page is scrolled somewhere else.
    studio.centreEmptyCardOnTheCanvas()
    applyRole()
    buildLineStrip()

    /*
     * Administration (ORBIX v59): one page for teams, alert emails, tag
     * alerts and tickets, opened from the line strip. Shown to administrators
     * and to viewers with "Administration" in SandMan user access — see
     * admin.mjs. Its saves carry only the settings, never the drawing.
     */
    admin.install({
      onSaved: () => designs.reload().catch(() => {}).then(refreshLineStrip),
    })

    // The publish view's bottom bar in the ORBIX style — see publish-bar.mjs.
    installPublishBar()

    // The ORBIX v59 header (logo, Digital Twin · Administration, plant, LIVE
    // clock, way back) above the studio — see orbix-shell.mjs.
    installShell()

    // The publish view fills the screen edge to edge — see publish-fill.mjs.
    installPublishFill()

    /*
     * Equipment KPIs (ORBIX kpi.js): the KPIs tab in the equipment panel, the
     * KPI library, Equipment KPI alerts and Component spec limits — kept in
     * the database through /kpi-docs. See kpi.mjs. Its pages go beside the
     * Administration page's home, so that page is built (hidden) first.
     */
    admin.ensurePage()
    kpi.install({
      back: () => (admin.isOpen() ? admin.showHome() : admin.open()),
      cockpit: () => admin.close(),
    })

    /*
     * Component traceability (ORBIX orbix-trace.js): the markers on the moulding
     * lines, pouring lines and muller, and the hooks Component spec limits uses
     * to know which component runs where. See trace.mjs.
     */
    trace.install()

    /*
     * Maintenance (ORBIX mnt/index.html, ported by port-mnt.mjs): equipment,
     * PM plans, work orders and stock, per loop on the server. Opened from the
     * side bar. See maint.mjs.
     */
    maint.install()

    /*
     * Before any loop opens.
     *
     * `simTick` starts with the studio, so the guard that keeps it off linked
     * readings has to be in place before the first tick — not when the first
     * loop happens to load.
     */
    //  because setting them for the whole loop changes the
    // document, and a change to the document belongs on the server.
    live.install({ onDecimals: properties.persist })

    /*
     * Before the first loop opens, for the same reason `live.install()` is:
     * the checkpoint seeder runs as a loop is built, so the wrapper that takes
     * its invented records back has to be in place first — see
     * process-checks.mjs. It also switches on alarms from the tag limits.
     */
    processChecks.install()

    /*
     * The per-item hide / alias overlay for the publish view.
     *
     * A "Publish view" button in the empty slot of the View ribbon; see
     * publish-view.mjs. The overlay is stored on the loop,
     * applied in the publish view only, and leaves the drawing itself alone.
     */
    installPublishView({ save: saveToServer })
    // Alert and ticket emails go out through SandMan's mail server — alert-mail.mjs.
    installAlertMail({ lineOf: () => standingLine })
    /*
     * The Fault alarm picker saves the same way the Publish view buttons do:
     * the choice goes onto the loop (DOC.mon) and this writes it to the database.
     */
    window.dlPersistLoop = saveToServer

    /*
     * The databases a reading may be linked to: the foundry's own, from the
     * launch, and any an administrator registered. This replaces the studio's
     * three invented demo servers — see databases.mjs. Not awaited, because a
     * slow list should not hold up the loop appearing; the properties panel
     * redraws when it lands.
     */
    // `onLinked` because the studio's own linking wizard writes links too, and
    // those have to reach the server like the ones made in Properties do.
    databases.install({ onLinked: properties.persist })

    /*
     * One data connection in Properties rather than two, with the readings
     * under it — see properties.mjs.
     *
     * It is given `saveToServer` because the studio's own save is discarded
     * below, and linking a reading to a column has to reach the server: that
     * stored layout is the only thing `/live/values` reads.
     */
    properties.install({ save: saveToServer })

    // The equipment designer picked by group, and the drawing uploaded from
    // the form rather than from behind the Shape select — see equipment.mjs.
    equipment.install()

    /*
     * What each reading is called, on the drawing as well as in the panel —
     * and the value it reads, in Design as much as in Publish. See naming.mjs.
     */
    naming.install()

    // SandMan's own card off the Data sources page — see sources-page.mjs.
    sourcesPage.install()

    // The external database form, against `/connections` rather than the
    // studio's simulated gateway — see db-form.mjs.
    dbForm.install()

    /*
     * Which tables each database offers when a reading is linked.
     *
     * After `databases.install()`, deliberately: this wraps `catalog` on top
     * of that one so it narrows whatever the layer below produced, rather than
     * being bypassed by it. Not awaited — a slow list should not hold up the
     * loop, and the panel redraws when it lands.
     */
    tableVisibility.install()

    // Designs live on the server from here: the browser keeps no copy, and
    // Save means a new version rather than a file or a localStorage entry.
    /*
     * Every studio edit calls save(). The original also told the server layer
     * ('dl:docsaved') so the alert records and the QR register go up within a
     * second; the capture has to keep doing that.
     */
    studio.captureSaves(() => {
      saveChip('dirty')
      document.dispatchEvent(new Event('dl:docsaved'))
    })
    studio.captureButtons({
      onSave: saveToServer,
      onOpen: openAnotherLoop,
    })
    watchForNew()
    studio.captureSaveShortcut(saveToServer)

    try {
      await designs.reload()
    } catch (error) {
      studio.toast(error.message)
    }

    const landing = designs.landingDesign()
    if (landing) await openDesign(landing.id)
    else await openLine(session.lineId || session.lines[0]?.id)

    unlock()
    // Maintenance loads out of sight once the plant is up and the browser is idle: its first click is then instant.
    setTimeout(() => (window.requestIdleCallback || setTimeout)(() => { try { maint.preload() } catch { /* opens on click instead */ } }, { timeout: 4000 }), 3000)
  } catch (error) {
    console.error('Opening the studio failed:', error)
    lock(
      `This plant could not be opened: ${error?.message || error}. ` +
      'Try opening Digital Loop from SandMan again.'
    )
  }
}

/* The editor builds its DOM as its script runs. This module is deferred by
   being a module, so that has happened — but `DOMContentLoaded` may still be
   pending, and the studio wires its buttons on it. */
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot, { once: true })
} else {
  boot()
}
