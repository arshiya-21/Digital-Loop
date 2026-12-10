import { db, uid, now, audit, transaction } from '../config/db.js'
import { createRouter } from '../utils/router.js'
import { created } from '../utils/respond.js'
import { notFound, forbidden, unprocessable } from '../utils/errors.js'
import { validateLayout, requireDataTags, layoutTags } from '../services/layout-validation.js'
import { readSettings, applySettings } from '../services/admin-settings.js'
import { canAdminister, canAdminCard } from '../middleware/auth.js'
import { loopToDesign, loopToView, publicLoop } from '../utils/loop-access.js'

/**
 * Saving and publishing.
 *
 * Saving stores an immutable version and changes nothing an operator sees.
 * Publishing points the loop at one of those versions, and only then does it
 * reach everyone else in the foundry. That separation is why editing a loop
 * cannot disturb a running line.
 */

export const loopVersions = createRouter()

/** Save: store a new version. What operators see does not change. */
loopVersions.post('/:loopId/versions', async ({ user, params, body }) => {
  const loop = await loopToDesign(user, params.loopId)

  const layout = await validateLayout(body.layout)
  const versionId = uid('ver')

  /*
   * Two saves of one loop at the same moment.
   *
   * The next number used to be read before the transaction, so saves arriving
   * together — the Save button, and the save that follows linking a reading —
   * all read the same maximum and all tried to insert the same version. The
   * unique key let one through and MySQL answered the others with a deadlock,
   * which the studio showed as a failed save.
   *
   * So the loop's own row is locked first and the number is read under that
   * lock: a second save waits for the first to commit and then takes the next
   * number. A deadlock that still happens is retried once, which is what
   * MySQL's own message asks for.
   */
  const store = () => transaction(async tx => {
    // `tx`, not `db`: a query on the pool while this is open takes a different
    // connection and would commit on its own, outside the rollback.
    await tx.prepare('SELECT id FROM design WHERE id = ? FOR UPDATE').get(loop.id)
    // Parenthesised: `await x.get().max` would await the property of a promise.
    const previous = (await tx
      .prepare('SELECT MAX(version) AS max FROM design_version WHERE design_id = ?')
      .get(loop.id)).max || 0
    const version = previous + 1

    await tx.prepare(
      `INSERT INTO design_version (id, design_id, version, layout, note, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(versionId, loop.id, version, JSON.stringify(layout), body.note ?? null, user.id, now())

    for (const [nodeId, dataTag] of layoutTags(layout)) {
      await tx.prepare('INSERT INTO design_tag (version_id, node_id, data_tag) VALUES (?, ?, ?)')
        .run(versionId, nodeId, dataTag)
    }
    await tx.prepare('UPDATE design SET updated_at = ? WHERE id = ?').run(now(), loop.id)
    await audit(user.id, 'loop.version', 'design', loop.id, { version }, tx)
    return version
  })

  let version
  try {
    version = await store()
  } catch (error) {
    if (error?.code !== 'ER_LOCK_DEADLOCK' && error?.errno !== 1213) throw error
    version = await store()
  }

  return created({ id: versionId, loopId: loop.id, version, createdAt: now() })
})

loopVersions.get('/:loopId/versions/:version', async ({ user, params }) => {
  const loop = await loopToDesign(user, params.loopId)
  const row = await db
    .prepare('SELECT * FROM design_version WHERE design_id = ? AND version = ?')
    .get(loop.id, Number(params.version))
  if (!row) throw notFound('Version not found.')
  return {
    id: row.id, loopId: loop.id, version: row.version,
    note: row.note, createdAt: row.created_at, layout: JSON.parse(row.layout),
  }
})

/**
 * Publish a version to everyone in the foundry.
 *
 * Refuses while any equipment is missing a data tag. The studio blocks it in
 * the UI too, but this is the check that cannot be bypassed.
 */
loopVersions.post('/:loopId/publish', async ({ user, params, body }) => {
  const loop = await loopToDesign(user, params.loopId)

  const target = body.version
    ? await db.prepare('SELECT * FROM design_version WHERE design_id = ? AND version = ?')
        .get(loop.id, Number(body.version))
    : await db.prepare('SELECT * FROM design_version WHERE design_id = ? ORDER BY version DESC LIMIT 1')
        .get(loop.id)
  if (!target) throw notFound('No such version to publish.')

  const layout = JSON.parse(target.layout)
  requireDataTags(layout)

  /*
   * One published loop per line.
   *
   * A line may hold several — the one the plant is running, a rebuild being
   * drawn beside it — but the publish view and the live readings follow the
   * published one, and two of those on a line is a question with no answer.
   * So publishing one takes the other off the plant's screens, which is said
   * in the reply rather than discovered on the floor.
   */
  const replaced = await db.prepare(
    `SELECT id, name FROM design
     WHERE foundry_id = ? AND line_id = ? AND status = 'published' AND id <> ?`
  ).all(loop.foundry_id, loop.line_id, loop.id)

  for (const other of replaced) {
    await db.prepare(
      "UPDATE design SET status = 'draft', published_version_id = NULL, updated_at = ? WHERE id = ?"
    ).run(now(), other.id)
    await audit(user.id, 'loop.unpublish', 'design', other.id,
      { because: 'another loop on this line was published', instead: loop.name })
  }

  await db.prepare("UPDATE design SET status = 'published', published_version_id = ?, updated_at = ? WHERE id = ?")
    .run(target.id, now(), loop.id)
  await audit(user.id, 'loop.publish', 'design', loop.id, { version: target.version })

  return {
    ...publicLoop(await db.prepare('SELECT * FROM design WHERE id = ?').get(loop.id)),
    publishedVersion: target.version,
    /** What this took off the plant's screens, if anything. */
    replaced: replaced.map(other => other.name),
  }
})

/**
 * Administration: save the alert and ticket settings, and nothing else.
 *
 * For whoever may use the Administration tab — an administrator, or a viewer
 * whose SandMan user access ticks "Administration". The body carries only the
 * settings (see services/admin-settings.js); the drawing they are laid over is
 * the one already stored, so this cannot be used to change equipment, lines
 * or readings.
 *
 * Settings take effect at once, which is what Administration means on a
 * running line: the published version gets a new version with the settings,
 * and the loop is pointed at it. If an administrator has saved work ahead of
 * what is published, that newest version gets them too — as the version after
 * — so their draft stays the newest and does not lose the change.
 */
/**
 * Each part of the settings belongs to an Administration card, and SandMan
 * ticks the cards one by one. A part is accepted only from somebody whose
 * ticks include a card that edits it. The Administration page sends only the
 * parts that changed, so a person with one card never sends another's part.
 */
const SETTINGS_CARDS = [
  [s => s.route, ['who_gets_emails'], 'Who gets emails'],
  [s => s.eng?.teams, ['teams'], 'Teams & emails'],
  [s => s.eng?.rules, ['tag_alerts'], 'Tag alerts'],
  [s => s.limits, ['tag_alerts'], 'Tag alerts'],
  [s => s.tk, ['tag_alerts', 'tickets'], 'Tickets'],
  [s => s.shifts, ['shift_config'], 'Shift configuration'],
  [s => s.sound, ['tag_alerts'], 'Fault alarm sound'],
]
function requireSettingsCards(user, settings) {
  for (const [part, cards, label] of SETTINGS_CARDS) {
    if (part(settings) !== undefined && !canAdminCard(user, ...cards)) {
      throw forbidden(`"${label}" is not in your SandMan user access for Digital Loop.`)
    }
  }
}

loopVersions.post('/:loopId/settings', async ({ user, params, body }) => {
  if (!canAdminister(user)) {
    throw forbidden('Administration is not in your SandMan user access for Digital Loop.')
  }
  // A viewer may only reach a published loop; an administrator any of theirs.
  const loop = await loopToView(user, params.loopId)
  const settings = readSettings(body)
  requireSettingsCards(user, settings)

  const store = () => transaction(async tx => {
    // Locked first, as in Save: two saves at once take consecutive numbers.
    const row = await tx.prepare('SELECT * FROM design WHERE id = ? FOR UPDATE').get(loop.id)
    const published = row.published_version_id
      ? await tx.prepare('SELECT * FROM design_version WHERE id = ?').get(row.published_version_id)
      : null
    const latest = await tx
      .prepare('SELECT * FROM design_version WHERE design_id = ? ORDER BY version DESC LIMIT 1')
      .get(loop.id)
    if (!latest) throw notFound('This loop has no saved version yet.')

    const bases = []
    if (published) bases.push(published)
    if (!published || latest.version > published.version) bases.push(latest)

    let version = latest.version
    const made = {}
    for (const base of bases) {
      const layout = applySettings(JSON.parse(base.layout), settings)
      if (!layout) {
        throw unprocessable('old_format',
          'This loop was drawn in the previous studio and has no Administration settings.')
      }
      await validateLayout(layout)
      version += 1
      const versionId = uid('ver')
      await tx.prepare(
        `INSERT INTO design_version (id, design_id, version, layout, note, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(versionId, loop.id, version, JSON.stringify(layout),
            `Administration settings (from v${base.version})`, user.id, now())
      for (const [nodeId, dataTag] of layoutTags(layout)) {
        await tx.prepare('INSERT INTO design_tag (version_id, node_id, data_tag) VALUES (?, ?, ?)')
          .run(versionId, nodeId, dataTag)
      }
      if (base === published) made.published = { id: versionId, version }
      if (base === latest) made.latest = version
    }

    if (made.published) {
      await tx.prepare('UPDATE design SET published_version_id = ?, updated_at = ? WHERE id = ?')
        .run(made.published.id, now(), loop.id)
    } else {
      await tx.prepare('UPDATE design SET updated_at = ? WHERE id = ?').run(now(), loop.id)
    }
    await audit(user.id, 'loop.settings', 'design', loop.id, {
      parts: Object.keys(settings),
      publishedVersion: made.published?.version ?? null,
      latestVersion: made.latest ?? made.published?.version ?? null,
    }, tx)
    return made
  })

  let made
  try {
    made = await store()
  } catch (error) {
    if (error?.code !== 'ER_LOCK_DEADLOCK' && error?.errno !== 1213) throw error
    made = await store()
  }

  return {
    ...publicLoop(await db.prepare('SELECT * FROM design WHERE id = ?').get(loop.id)),
    publishedVersion: made.published?.version ?? null,
    latestVersion: made.latest ?? made.published?.version,
  }
})

loopVersions.post('/:loopId/unpublish', async ({ user, params }) => {
  const loop = await loopToDesign(user, params.loopId)
  await db.prepare("UPDATE design SET status = 'draft', published_version_id = NULL, updated_at = ? WHERE id = ?")
    .run(now(), loop.id)
  await audit(user.id, 'loop.unpublish', 'design', loop.id, {})
  return publicLoop(await db.prepare('SELECT * FROM design WHERE id = ?').get(loop.id))
})
