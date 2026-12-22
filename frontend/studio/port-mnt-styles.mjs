#!/usr/bin/env node
/**
 * Bring ONLY the look of a newer ORBIX Maintenance drop into Digital Loop: colours, shades, text sizes, spacing.
 *
 *   node frontend/studio/port-mnt-styles.mjs "<ORBIX developer pack>/app"
 *
 * port-mnt.mjs and port-legacy.mjs copy a whole ORBIX page, its code included. This copies the pages' <style>
 * blocks and nothing else, so a drop that also changes behaviour (criticality, stage names, history wording …)
 * can update how Maintenance looks without changing how it works.
 *
 * Each of ORBIX's style blocks is matched to ours by its id or its first characters; a matched block is replaced,
 * a new one (e.g. <style id="fix-22dec">) goes in right after the block it follows in ORBIX. A block of ours that
 * ORBIX no longer has stays, and the script says so. Digital Loop's own changes to the styles are made again
 * afterwards (no coloured bar beside a selected item: see port-legacy.mjs).
 *
 * Output: frontend/app/sandman/orbix/mnt.html and legacy.html, in place.
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const source = process.argv[2]
if (!source) {
  console.error('Usage: node port-mnt-styles.mjs "<folder holding mnt/index.html and mnt/legacy.html>"')
  process.exit(1)
}
const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'app', 'sandman', 'orbix')

const STYLE = /<style([^>]*)>([\s\S]*?)<\/style>/g
const blocksOf = text => [...text.matchAll(STYLE)].map(m => ({
  attrs: m[1], body: m[2], at: m.index, end: m.index + m[0].length,
  key: (/\bid="([^"]+)"/.exec(m[1]) || [])[1] || m[2].trim().slice(0, 40),
}))

/** Digital Loop's own style changes, made again after every copy. Each must match (or already be made). */
const OURS = {
  'legacy.html': [
    ['.rc-i.on{background:#F3F8E8;box-shadow:inset 3px 0 0 #5F7B17}', '.rc-i.on{background:#F3F8E8}'],
    ['.pmx tr.pmx-r.on td:first-child{box-shadow:inset 3px 0 0 var(--pri)}', ''],
  ],
  'mnt.html': [],
}

function port(fromName, toName) {
  const from = join(source, 'mnt', fromName)
  if (!existsSync(from)) throw new Error(`Not found: ${from}`)
  const theirs = blocksOf(readFileSync(from, 'utf8').replace(/\r\n/g, '\n'))
  const path = join(out, toName)
  let text = readFileSync(path, 'utf8')
  const mine = blocksOf(text)

  const used = new Set()
  const edits = [] // { at, end, html } applied from the back
  let after = null // the last block of ours that matched, so a new one goes right after it
  let replaced = 0, added = 0
  for (const t of theirs) {
    const html = `<style${t.attrs}>${t.body}</style>`
    const m = mine.find(b => !used.has(b) && b.key === t.key)
    if (m) {
      used.add(m)
      edits.push({ at: m.at, end: m.end, html })
      after = m
      replaced++
    } else {
      const at = after ? after.end : mine[0].at
      edits.push({ at, end: at, html: (after ? '\n' : '') + html + (after ? '' : '\n') })
      added++
    }
  }
  edits.sort((a, b) => b.at - a.at || b.end - a.end)
  for (const e of edits) text = text.slice(0, e.at) + e.html + text.slice(e.end)

  for (const [a, b] of OURS[toName]) {
    if (!text.includes(a)) continue
    text = text.split(a).join(b)
  }
  writeFileSync(path, text)
  const kept = mine.filter(b => !used.has(b))
  console.log(`${toName}: ${replaced} style blocks updated, ${added} added${kept.length ? `, ${kept.length} of ours kept (ORBIX has no match): ${kept.map(b => JSON.stringify(b.key)).join(', ')}` : ''}`)
}

port('index.html', 'mnt.html')
port('legacy.html', 'legacy.html')
