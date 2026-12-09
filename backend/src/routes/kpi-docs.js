import { db, now, audit } from '../config/db.js'
import { canAdminCard } from '../middleware/auth.js'
import { createRouter } from '../utils/router.js'
import { loopToView } from '../utils/loop-access.js'
import { badRequest, forbidden } from '../utils/errors.js'
import { readEquation } from '../services/equation-reader.js'

/**
 * EQUIPMENT KPIs — the store behind ORBIX's KPI module (frontend
 * sandman/orbix/kpi.js, through sandman/kpi.mjs).
 *
 * The module keeps documents by path, the way it did in ORBIX's shared store:
 *
 *   kpis/<id>            a KPI on one piece of equipment          per loop
 *   nameplate/<block>    rated values of one piece of equipment   per loop
 *   audit/<id>           who changed what                         per loop
 *   settings/meta        "example KPIs already added"             per loop
 *   typelib/<id>         an own formula in the KPI library        per foundry
 *   settings/builtin     the built-in formula list                per foundry
 *   settings/components  the Component Master                     per foundry
 *   cspec/<key>          component groups and their Min / Max,
 *                        for one process (p_…) or machine (e_…)    per loop
 *
 * Per loop because KPIs point at equipment by its id on the drawing, and those
 * ids belong to one loop. The library is the foundry's: a formula written for
 * a muller is the same formula on every line.
 *
 * Reading follows the loop to view it — an operator's screen shows the KPI
 * values and alerts. Changing needs Administration (an administrator, or a
 * viewer with "Administration" ticked in SandMan user access), as every other
 * alert setting does.
 *
 * Component spec limits (the Component Master and each process's groups and
 * limits) are kept here too, under their own card in SandMan user access.
 */
export const kpiDocs = createRouter()

const PATH = /^(kpis|typelib|nameplate|audit|settings|cspec)\/[A-Za-z0-9_.:-]{1,120}$/
const FOUNDRY_WIDE = path => path.startsWith('typelib/') || path === 'settings/builtin' || path === 'settings/components'
/** Component spec limits: the Component Master and the groups / limits. */
const SPEC = path => path.startsWith('cspec/') || path === 'settings/components'
/** A document is at most this big — an equation picture is kept inside its KPI. */
const MAX_DOC = 3 * 1024 * 1024

function checkPath(path) {
  if (typeof path !== 'string' || !PATH.test(path)) {
    throw badRequest('invalid_path', 'Not a KPI document.')
  }
  if (path.startsWith('settings/') && !['settings/builtin', 'settings/meta', 'settings/components'].includes(path)) {
    throw badRequest('invalid_path', 'Not a KPI setting.')
  }
}

/** The scope a path belongs to, checked against the caller's session. */
async function scopeFor(user, path, loopId) {
  if (FOUNDRY_WIDE(path)) return `foundry:${user.foundry.id}`
  if (!loopId) throw badRequest('missing_loop', 'Which loop is this KPI on?')
  const loop = await loopToView(user, loopId)
  return `loop:${loop.id}`
}

/**
 * The KPI library (the foundry's formulas) and Equipment KPI alerts (the KPIs
 * on a loop) are separate tick boxes in SandMan › User access. A path names
 * which one it belongs to; `audit/…` and reading an equation serve both.
 */
function cardsFor(path) {
  if (!path || path.startsWith('audit/')) return ['kpi_library', 'kpi_alerts', 'spec_limits']
  if (SPEC(path)) return ['spec_limits']
  return FOUNDRY_WIDE(path) ? ['kpi_library'] : ['kpi_alerts']
}
function mayChange(user, path) {
  if (!canAdminCard(user, ...cardsFor(path))) {
    const what = cardsFor(path).length > 1 ? 'KPIs' : SPEC(path) ? 'Component spec limits' : FOUNDRY_WIDE(path) ? 'the KPI library' : 'Equipment KPI alerts'
    throw forbidden(`Changing ${what} needs that box ticked in your SandMan user access.`)
  }
}

const rowsOf = async scope =>
  db.prepare('SELECT path, doc, updated_by, updated_by_name FROM kpi_doc WHERE scope = ?').all(scope)

/**
 * Everything for one loop: its own documents and the foundry's library.
 * `names` turns the ids in the change history into people.
 */
kpiDocs.get('', async ({ user, query }) => {
  const foundry = await rowsOf(`foundry:${user.foundry.id}`)
  let loop = []
  if (query.loopId) {
    const found = await loopToView(user, query.loopId)
    loop = await rowsOf(`loop:${found.id}`)
  }
  const docs = {}
  const names = {}
  for (const row of [...foundry, ...loop]) {
    try {
      docs[row.path] = JSON.parse(row.doc)
    } catch {
      continue
    }
    if (row.updated_by && row.updated_by_name) names[row.updated_by] = row.updated_by_name
  }
  // only someone who can actually save KPIs sees the edit controls (a Sent-emails-only tick saw them, then every save got a 403)
  return { docs, names, canChange: canAdminCard(user, 'kpi_library', 'kpi_alerts') }
})

/** Write one document (create or replace). */
kpiDocs.put('', async ({ user, body }) => {
  checkPath(body.path)
  mayChange(user, body.path)
  if (!body.doc || typeof body.doc !== 'object' || Array.isArray(body.doc)) {
    throw badRequest('invalid_field', '"doc" must be an object.')
  }
  const text = JSON.stringify(body.doc)
  if (text.length > MAX_DOC) throw badRequest('invalid_argument', 'This KPI is too large to store — use a smaller equation picture.')
  const scope = await scopeFor(user, body.path, body.loopId)
  await db.prepare(
    `INSERT INTO kpi_doc (scope, path, doc, updated_by, updated_by_name, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE doc = VALUES(doc), updated_by = VALUES(updated_by),
       updated_by_name = VALUES(updated_by_name), updated_at = VALUES(updated_at)`
  ).run(scope, body.path, text, user.id, user.name || null, now())
  // The KPIs themselves are what an audit asks about; their history is in `audit/…` already.
  if (body.path.startsWith('kpis/')) {
    await audit(user.id, 'kpi.save', 'kpi', body.path.slice(5), { scope, name: body.doc.name ?? null })
  }
  return { ok: true, scope, path: body.path }
})

/** Remove one document. Removing what is not there is not an error. */
kpiDocs.delete('', async ({ user, query }) => {
  checkPath(query.path)
  mayChange(user, query.path)
  const scope = await scopeFor(user, query.path, query.loopId)
  await db.prepare('DELETE FROM kpi_doc WHERE scope = ? AND path = ?').run(scope, query.path)
  if (query.path.startsWith('kpis/')) {
    await audit(user.id, 'kpi.delete', 'kpi', query.path.slice(5), { scope })
  }
  return { ok: true }
})

/**
 * Read an equation picture (or a typed formula) with Claude — the KPI dialog's
 * "Read equation". Body: { image: "data:image/png;base64,…" } or { text }.
 * Only for whoever may set KPIs up: it spends the plant's Claude API key.
 */
kpiDocs.post('/read-equation', async ({ user, body }) => {
  mayChange(user)
  return readEquation({ image: body.image || null, text: body.text || '' })
})
