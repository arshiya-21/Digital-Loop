import { api } from './api.mjs'
import { peek } from './studio.mjs'

/**
 * Machine and category QR codes: keeps the server's register in step with the
 * drawing.
 *
 * Each piece of equipment is registered with the server, which is what makes
 * its QR code work: the token the studio mints when the equipment is drawn is
 * confirmed there, and the sticker opens `<address>/m/<token>`.
 *
 * Administrators write the register; everybody else only reads it, so an
 * operator's studio still shows the stickers' real tokens. A token the studio
 * minted is kept by the server unless it clashes — what comes back is what is
 * printed.
 */

let loopId = null
let admin = false
let registeredKey = ''
let categoriesKey = ''
let equipTimer = 0

const sig = value => JSON.stringify(value)
const call = (name, ...args) => {
  try { return window[name]?.(...args) } catch (error) { console.error(`${name} failed:`, error); return undefined }
}

/** Where phones should be sent: the public address if set, else where this page is. */
function cardBase(publicUrl) {
  if (publicUrl) return publicUrl
  return new URL('.', document.baseURI).href.replace(/\/+$/, '')
}

/** Start for a loop that has just been opened: read the real tokens, then keep in step. */
export async function adopt(id, { isAdmin: canDesign = false } = {}) {
  stop()
  loopId = id || null
  admin = !!canDesign
  if (!loopId) return
  await registerEquipment({ pull: true })
  document.addEventListener('dl:docsaved', scheduleEquipment)
}

/** Make the server's register match the drawing, and take its tokens back. */
export async function registerEquipment({ pull: readFirst = false } = {}) {
  if (!loopId) return
  try {
    if (readFirst || !admin) {
      const read = await api.get(`/equipment?loopId=${encodeURIComponent(loopId)}`)
      window.DL_CARD_BASE = cardBase(read.publicUrl)
      call('mcApplyTokens', read.cards)
    }
    if (!admin) return

    const items = call('mcSyncPayload') || []
    const key = sig(items)
    if (key !== registeredKey) {
      const reply = await api.put(`/equipment/${encodeURIComponent(loopId)}`, { items })
      registeredKey = key
      call('mcApplyTokens', reply.cards)
      window.DL_CARD_BASE = window.DL_CARD_BASE || cardBase()
    }
  } catch (error) {
    console.error('Registering equipment failed:', error)
  }
  await registerCategories(readFirst)
}

/**
 * Category QR stickers, the same way: administrators keep the register in step
 * with the saved categories, everybody reads the real tokens back.
 */
async function registerCategories(readFirst) {
  if (!loopId || typeof peek('qcSyncPayload') !== 'function') return
  try {
    if (readFirst || !admin) {
      const read = await api.get(`/qr-categories?loopId=${encodeURIComponent(loopId)}`)
      call('qcApplyTokens', read.cards)
    }
    if (!admin) return
    const items = call('qcSyncPayload') || []
    const key = sig(items)
    if (key === categoriesKey) return
    const reply = await api.put(`/qr-categories/${encodeURIComponent(loopId)}`, { items })
    categoriesKey = key
    call('qcApplyTokens', reply.cards)
  } catch (error) {
    console.error('Registering process parameter QR stickers failed:', error)
  }
}

/** A change was saved in the studio: bring the register up to date shortly. */
function scheduleEquipment() {
  if (!loopId || !admin) return
  clearTimeout(equipTimer)
  equipTimer = setTimeout(() => registerEquipment(), 2500)
}

export function stop() {
  clearTimeout(equipTimer)
  document.removeEventListener('dl:docsaved', scheduleEquipment)
  registeredKey = ''
  categoriesKey = ''
}

export const status = () => ({ loopId, admin, base: window.DL_CARD_BASE || null })
