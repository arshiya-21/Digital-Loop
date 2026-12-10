import { api } from './api.mjs'

/**
 * PRODUCTION RECORDS — what was poured on a day or a shift.
 *
 * A date and shift picker over the foundry's own pouring records, read from
 * SandMan's database by the server (`/traceability`). Every number on this
 * screen is a record, none is simulated: totals, scrap, the hourly rhythm, the
 * castings themselves. The replay of a shift's *tag values* is a separate thing
 * and is not here — see the Traceability button, which stays as it is.
 *
 * Lives beside the studio, not inside it: it adds one button to the publish
 * bar and one to the Analyse ribbon, and opens a dialog with the studio's own
 * `openModal`.
 */

const esc = s => String(s ?? '').replace(/[&<>"']/g,
  c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const dayLabel = iso => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '')
  return m ? `${+m[3]} ${MONTHS[+m[2] - 1]} ${m[1]}` : '—'
}
const hhmm = stamp => String(stamp || '').slice(11, 16)
const n0 = v => (v === null || v === undefined ? '—' : Number(v).toLocaleString('en-GB'))
const pct = v => (v === null || v === undefined ? '—' : `${v}%`)

let getLoopId = () => null
/** What the dialog is showing. A fresh object per open, so a late reply cannot land in a closed dialog. */
let S = null
let seq = 0

const rootEl = () => document.getElementById('dlprod')

// ---------------------------------------------------------------- the chart ---

/** Poured per hour, scrap in red on top. Every hour of the window is drawn, empty or not. */
function hourChart(data) {
  const from = data.window.from
  const to = data.window.to
  const byHour = new Map(data.hours.map(h => [h.hour.slice(0, 13), h]))
  const hours = []
  const start = new Date(from.replace(' ', 'T') + 'Z')
  const end = new Date(to.replace(' ', 'T') + 'Z')
  // Windows may begin on a half hour (16:30), so step by whole hours from the
  // hour that contains the start.
  const first = new Date(start)
  first.setUTCMinutes(0, 0, 0)
  for (let t = first.getTime(); t < end.getTime(); t += 3_600_000) {
    const key = new Date(t).toISOString().slice(0, 13).replace('T', ' ')
    const got = byHour.get(key)
    hours.push({ key, poured: got?.poured || 0, bad: got?.bad || 0 })
  }
  const max = Math.max(1, ...hours.map(h => h.poured))
  const W = 720, H = 150, padL = 30, padB = 20, padT = 8
  const bw = (W - padL) / Math.max(1, hours.length)
  const bars = hours.map((h, i) => {
    const x = padL + i * bw + 1.5
    const w = Math.max(2, bw - 3)
    const hAll = ((H - padB - padT) * h.poured) / max
    const hBad = ((H - padB - padT) * h.bad) / max
    const y = H - padB - hAll
    const label = `${h.key.slice(11)}:00 — ${h.poured} poured, ${h.bad} scrap`
    return `<g><title>${esc(label)}</title>
      <rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${Math.max(0, hAll - hBad).toFixed(1)}" rx="2" class="dlprod-bar"/>
      ${h.bad ? `<rect x="${x.toFixed(1)}" y="${(y + hAll - hBad).toFixed(1)}" width="${w.toFixed(1)}" height="${hBad.toFixed(1)}" rx="2" class="dlprod-bad"/>` : ''}
      ${(i % (hours.length > 12 ? 2 : 1) === 0) ? `<text x="${(x + w / 2).toFixed(1)}" y="${H - 6}" text-anchor="middle" class="dlprod-ax">${esc(h.key.slice(11))}</text>` : ''}
    </g>`
  }).join('')
  const ticks = [0, 0.5, 1].map(f => {
    const y = H - padB - (H - padB - padT) * f
    return `<line x1="${padL}" x2="${W}" y1="${y}" y2="${y}" class="dlprod-grid"/><text x="${padL - 4}" y="${y + 3}" text-anchor="end" class="dlprod-ax">${Math.round(max * f)}</text>`
  }).join('')
  return `<svg viewBox="0 0 ${W} ${H}" class="dlprod-chart" role="img" aria-label="Moulds poured per hour, with scrap">${ticks}${bars}</svg>`
}

// ------------------------------------------------------------------- the view ---

function tile(label, value, tone = '') {
  return `<div class="dlprod-tile"><span>${esc(label)}</span><b class="${tone}">${value}</b></div>`
}

function controls() {
  const days = S.days || []
  const idx = days.findIndex(d => d.date === S.date)
  const older = idx >= 0 && idx < days.length - 1 ? days[idx + 1].date : null
  const newer = idx > 0 ? days[idx - 1].date : null
  const options = days.map(d =>
    `<option value="${esc(d.date)}" ${d.date === S.date ? 'selected' : ''}>${esc(dayLabel(d.date))} — ${n0(d.poured)} poured, ${pct(d.scrapPct)} scrap</option>`
  ).join('')
  const lo = days.length ? days[days.length - 1].date : ''
  const hi = days.length ? days[0].date : ''
  const shifts = [...(S.shifts || [])].map(s =>
    `<button type="button" class="dlprod-seg ${S.shift === String(s.n) ? 'on' : ''}" data-shift="${s.n}" title="${esc(s.range)}">${esc(s.label)}<small>${esc(s.range)}</small></button>`
  ).join('')
  return `<div class="dlprod-bar-row">
    <div class="dlprod-field">
      <label for="dlprodDate">Date</label>
      <div class="dlprod-datebox">
        <button type="button" class="ib" id="dlprodOlder" ${older ? '' : 'disabled'} title="Previous day with records" aria-label="Previous day with records">‹</button>
        <input type="date" id="dlprodDate" value="${esc(S.date || '')}" min="${esc(lo)}" max="${esc(hi)}">
        <button type="button" class="ib" id="dlprodNewer" ${newer ? '' : 'disabled'} title="Next day with records" aria-label="Next day with records">›</button>
      </div>
    </div>
    <div class="dlprod-field dlprod-grow">
      <label for="dlprodDay">Days with records</label>
      <select id="dlprodDay">${options}</select>
    </div>
    <div class="dlprod-field">
      <label>Shift</label>
      <div class="dlprod-segs">
        <button type="button" class="dlprod-seg ${S.shift === 'day' ? 'on' : ''}" data-shift="day">Full day<small>whole day</small></button>${shifts}
      </div>
    </div>
  </div>`
}

function body() {
  if (S.error) {
    return `<div class="dlprod-msg dlprod-err">${esc(S.error)} <button type="button" class="ib" id="dlprodRetry">Try again</button></div>`
  }
  const d = S.data
  if (!d) return '<div class="dlprod-msg">Reading the pouring records…</div>'
  if (!d.totals.poured && !S.onlyBad) {
    return `<div class="dlprod-msg">No moulds were poured in this window (${esc(d.window.from.slice(0, 16))} to ${esc(d.window.to.slice(0, 16))}).</div>`
  }
  const t = d.totals
  const tone = t.scrapPct >= 15 ? 'tx3' : t.scrapPct >= 8 ? 'tx2' : 'tx0'
  const pattern = S.pattern
  const rows = d.castings.filter(c => !pattern || c.pattern === pattern)
  const patterns = d.components.map(c => c.pattern)
  return `
    <div class="dlprod-tiles">
      ${tile('Poured', n0(t.poured))}
      ${tile('Good', n0(t.good), 'tx0')}
      ${tile('Scrap', n0(t.bad), t.bad ? 'tx3' : '')}
      ${tile('Scrap rate', pct(t.scrapPct), tone)}
      ${tile('Avg pour temp', t.avgPourTemp === null ? '—' : `${t.avgPourTemp}`)}
      ${tile('Sand batches', n0(d.mixer?.batches))}
    </div>
    <h4 class="dlprod-h">Poured per hour</h4>
    ${hourChart(d)}
    <div class="dlprod-legend"><i class="dlprod-key"></i> Good <i class="dlprod-key dlprod-key-bad"></i> Scrap${d.mixer?.avgSandTemp == null ? '' : ` · average sand temperature ${d.mixer.avgSandTemp}`}</div>

    <h4 class="dlprod-h">By component</h4>
    <div class="dlprod-tbl"><table>
      <thead><tr><th>Component (pattern)</th><th class="n">Poured</th><th class="n">Good</th><th class="n">Scrap</th><th class="n">Scrap %</th><th class="n">Avg pour temp</th></tr></thead>
      <tbody>${d.components.map(c => `<tr data-pattern="${esc(c.pattern)}" class="${pattern === c.pattern ? 'sel' : ''}" title="Click to list only these castings">
        <td>${esc(c.pattern)}</td><td class="n">${n0(c.poured)}</td><td class="n">${n0(c.good)}</td>
        <td class="n ${c.bad ? 'tx3' : ''}">${n0(c.bad)}</td><td class="n">${pct(c.scrapPct)}</td><td class="n">${c.avgPourTemp ?? '—'}</td></tr>`).join('')}
      </tbody></table></div>

    <h4 class="dlprod-h">Castings
      <span class="dlprod-tools">
        <label class="dlprod-chk"><input type="checkbox" id="dlprodBad" ${S.onlyBad ? 'checked' : ''}> Scrap only</label>
        ${patterns.length > 1 ? `<select id="dlprodPattern" aria-label="Component"><option value="">All components</option>${patterns.map(p => `<option ${p === pattern ? 'selected' : ''} value="${esc(p)}">${esc(p)}</option>`).join('')}</select>` : ''}
      </span></h4>
    <div class="dlprod-tbl dlprod-list"><table>
      <thead><tr><th>Poured</th><th>Mould</th><th>Component</th><th>Sand batch</th><th class="n">Pour temp</th><th class="n">Pour time (s)</th><th>Result</th></tr></thead>
      <tbody>${rows.map(c => `<tr>
        <td class="mono">${esc(hhmm(c.at))}<small> ${esc(dayLabel(c.at.slice(0, 10)).replace(/ \d{4}$/, ''))}</small></td><td class="mono">${esc(c.mold ?? '—')}</td>
        <td>${esc(c.pattern)}</td><td class="mono">${esc(c.batch ?? '—')}</td>
        <td class="n">${c.pourTemp ?? '—'}</td><td class="n">${c.pourSeconds ?? '—'}</td>
        <td><span class="chip ${c.status === 'Good' ? 'sv0' : 'sv3'}">${esc(c.status === 'Bad' ? 'Scrap' : c.status)}</span></td></tr>`).join('')
        || '<tr><td colspan="7" class="note">None in this window.</td></tr>'}</tbody></table></div>
    ${d.castingsTruncated ? '<p class="note">Showing the first 500 castings of this window — pick a single shift to see them all.</p>' : ''}`
}

function paint() {
  const el = rootEl()
  if (!el) return
  const title = S.data
    ? `${dayLabel(S.data.date)} · ${esc(S.data.window.label)}`
    : S.date ? dayLabel(S.date) : ''
  el.innerHTML = `
    <h3>Production records <small>${esc(S.lineName || '')}</small></h3>
    <p class="note">Read from the plant's SandMan records for the chosen date and shift. Nothing on this screen is simulated.</p>
    ${S.days ? controls() : ''}
    ${S.days && S.data ? `<div class="dlprod-title">${title}</div>` : ''}
    <div id="dlprodBody">${S.days ? body() : (S.error ? body() : '<div class="dlprod-msg">Opening the records…</div>')}</div>
    <p class="dlprod-src">${S.source ? `Source: ${esc(S.source)}. ` : ''}Times are the plant's local time.</p>`
  wire(el)
}

// ------------------------------------------------------------------- loading ---

async function loadProduction() {
  const mine = ++seq
  S.error = ''
  S.data = null
  paint()
  try {
    const q = new URLSearchParams({ loopId: S.loopId, date: S.date, shift: S.shift })
    if (S.onlyBad) q.set('onlyBad', '1')
    const data = await api.get(`/traceability/production?${q}`)
    if (mine !== seq || !rootEl()) return
    S.data = data
  } catch (error) {
    if (mine !== seq || !rootEl()) return
    S.error = error?.message || 'The records could not be read.'
  }
  paint()
}

async function open() {
  const loopId = getLoopId()
  if (!loopId) {
    window.toast?.('Open a loop first — production records belong to a line')
    return
  }
  S = { loopId, days: null, shifts: [], date: '', shift: 'day', onlyBad: false, pattern: '', data: null, error: '', lineName: '', source: '' }
  const mine = ++seq
  window.openModal?.('<div id="dlprod" class="dlprod"></div>', 'xl')
  paint()
  try {
    const list = await api.get(`/traceability/days?loopId=${encodeURIComponent(loopId)}`)
    if (mine !== seq || !rootEl()) return
    S.days = list.days
    S.shifts = list.shifts
    S.lineName = list.lineName || ''
    S.source = list.source || ''
    if (!list.days.length) {
      S.error = 'There are no pouring records for this line yet.'
      paint()
      return
    }
    S.date = list.days[0].date
  } catch (error) {
    if (mine !== seq || !rootEl()) return
    S.error = error?.message || 'The days with records could not be read.'
    paint()
    return
  }
  loadProduction()
}

function pickDay(date) {
  if (!date || date === S.date) return
  S.date = date
  S.pattern = ''
  loadProduction()
}

function wire(el) {
  const $ = sel => el.querySelector(sel)
  $('#dlprodRetry')?.addEventListener('click', () => (S.days ? loadProduction() : open()))
  $('#dlprodDay')?.addEventListener('change', e => pickDay(e.target.value))
  $('#dlprodDate')?.addEventListener('change', e => {
    const v = e.target.value
    if (S.days.some(d => d.date === v)) pickDay(v)
    else {
      window.toast?.(`No pouring records on ${dayLabel(v)}`)
      e.target.value = S.date
    }
  })
  const step = dir => {
    const i = S.days.findIndex(d => d.date === S.date)
    const next = S.days[i + dir]
    if (next) pickDay(next.date)
  }
  $('#dlprodOlder')?.addEventListener('click', () => step(1))
  $('#dlprodNewer')?.addEventListener('click', () => step(-1))
  el.querySelectorAll('.dlprod-seg').forEach(b => b.addEventListener('click', () => {
    if (S.shift === b.dataset.shift) return
    S.shift = b.dataset.shift
    S.pattern = ''
    loadProduction()
  }))
  $('#dlprodBad')?.addEventListener('change', e => {
    S.onlyBad = e.target.checked
    loadProduction()
  })
  $('#dlprodPattern')?.addEventListener('change', e => {
    S.pattern = e.target.value
    paint()
  })
  el.querySelectorAll('tr[data-pattern]').forEach(r => r.addEventListener('click', () => {
    S.pattern = S.pattern === r.dataset.pattern ? '' : r.dataset.pattern
    paint()
  }))
}

// ------------------------------------------------------------------- buttons ---

const ICON = '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></svg>'

function installButtons() {
  let placed = false

  const bar = document.getElementById('pTrace')
  if (bar && !document.getElementById('pProd')) {
    const b = document.createElement('button')
    b.className = bar.className.replace(/\bdl-under-development\b|\bon\b/g, '').trim() || 'p8'
    b.id = 'pProd'
    b.type = 'button'
    b.textContent = 'Production'
    b.title = 'Production records — what was poured on a date or shift, from SandMan'
    b.addEventListener('click', open)
    bar.before(b)
    placed = true
  } else if (bar) placed = true

  const ribbon = document.getElementById('bReplay')
  if (ribbon && !document.getElementById('bProd')) {
    const b = document.createElement('button')
    b.className = 'ib rbig'
    b.id = 'bProd'
    b.type = 'button'
    b.title = 'Production records — what was poured on a date or shift, from SandMan'
    b.innerHTML = `${ICON}<span class="rl">Production</span>`
    b.addEventListener('click', open)
    ribbon.before(b)
  }
  return placed
}

export function installProduction({ loopId } = {}) {
  getLoopId = typeof loopId === 'function' ? loopId : () => null
  if (!installButtons()) setTimeout(installButtons, 300)
}
