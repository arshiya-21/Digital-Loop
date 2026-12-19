/*
 * The line picker under "Plant" in the ORBIX side panel, drawn like the
 * panel's own rows: the current line with a chevron, and when it is opened,
 * every line of the cockpit as a row in the panel (the open one green, with
 * the bar on its left, as the page that is open in the menu below it).
 *
 * The <select id="dlLine"> stays as it was, hidden: it is what the cockpit
 * fills (refreshLineStrip) and listens to (change → openLine), so choosing a
 * row here only sets its value and says "change". Whatever puts the select
 * somewhere else (a refused switch, a refill) is picked up by sync().
 */
import { icon } from './orbix-nav.mjs'

const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))

let select = null
let button = null
let list = null
let drawn = ''

function options() {
  return [...(select?.options || [])].map(o => ({ id: o.value, name: o.textContent, has: !!o.dataset.has }))
}

function close() {
  if (!list || list.hidden) return
  list.hidden = true
  button.setAttribute('aria-expanded', 'false')
}

function open() {
  draw(true)
  list.hidden = false
  button.setAttribute('aria-expanded', 'true')
  ;(list.querySelector('.oni.on') || list.querySelector('.oni'))?.focus()
}

function draw(force) {
  const all = options()
  const current = select.value
  const key = JSON.stringify([current, all])
  if (!force && key === drawn) return
  drawn = key
  const now = all.find(o => o.id === current)
  button.querySelector('.ox-lp-t').textContent = now?.name || 'Choose a line'
  button.title = now ? `Line: ${now.name}` : 'Choose a line'
  list.innerHTML = all.map(o => `
    <li><button type="button" class="oni${o.id === current ? ' on' : ''}" role="option" aria-selected="${o.id === current}" data-line="${esc(o.id)}">
      <span class="ox-lp-n">${esc(o.name)}</span>${o.has ? '' : '<small class="ox-lp-e">No loop</small>'}
    </button></li>`).join('')
}

function choose(id) {
  close()
  button.focus()
  if (!id || id === select.value) return
  select.value = id
  select.dispatchEvent(new Event('change', { bubbles: true }))
  draw()
}

export function sync() {
  if (select && button) draw()
}

export function install(slot) {
  select = document.getElementById('dlLine')
  if (!select || !slot) return
  slot.insertAdjacentHTML('beforeend', `
    <button type="button" class="ox-lp" id="oxLinePick" aria-haspopup="listbox" aria-expanded="false" aria-label="Production line">
      <span class="ox-lp-t"></span>${icon('chev', 'chev')}
    </button>
    <ul class="ox-lp-l" id="oxLineList" role="listbox" aria-label="Production lines" hidden></ul>`)
  button = slot.querySelector('#oxLinePick')
  list = slot.querySelector('#oxLineList')

  button.addEventListener('click', event => {
    event.stopPropagation()
    if (list.hidden) open()
    else close()
  })
  list.addEventListener('click', event => {
    const row = event.target.closest('.oni')
    if (row) choose(row.dataset.line)
  })
  list.addEventListener('keydown', event => {
    const rows = [...list.querySelectorAll('.oni')]
    const at = rows.indexOf(document.activeElement)
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const next = rows[(at + (event.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length]
      next?.focus()
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault()
      rows[event.key === 'Home' ? 0 : rows.length - 1]?.focus()
    }
  })
  document.addEventListener('click', event => {
    if (!list.hidden && !list.contains(event.target) && event.target !== button) close()
  })
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !list.hidden) { close(); button.focus() }
  })

  select.addEventListener('change', () => draw())
  new MutationObserver(() => draw()).observe(select, { childList: true, subtree: true, characterData: true })
  draw(true)
}
