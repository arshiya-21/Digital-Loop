/**
 * The publish view fills the screen, edge to edge.
 *
 * The studio fits the loop's publish page (1920 × 1026 on the demo) with one
 * scale for both directions, centred. A browser window is usually wider than
 * that page once the address bar and the publish bar are taken off, so the
 * plant sat in the middle with an empty band on the left and the right.
 *
 * The studio already knows how to fill instead: its view takes a second,
 * vertical scale (`VIEW.ky`) and draws every text back to its own proportions
 * while it is on (`#cv.stretch`, `--tsx`), so labels and numbers stay as
 * drawn and only distances and drawings take up the difference. This turns
 * that on for the publish page: full width, full height.
 *
 * Within limits. A screen whose shape is far from the page's (a portrait
 * tablet) would squash machines past recognition, so beyond a 30 % difference
 * the studio's own centred fit stands.
 */

const MAX_DIFFERENCE = 0.30

const fn = name => (typeof window[name] === 'function' ? window[name] : null)
const peek = name => {
  try {
    return new Function(`return typeof ${name} === 'undefined' ? null : ${name}`)()
  } catch {
    return null
  }
}

function fillPage() {
  if (!document.body.classList.contains('present')) return
  // An area shown on its own (05f-area-focus.js) keeps the studio's own fit.
  if (peek('AF')?.id) return
  // Only a loop with a publish page; `pageOn` is a const, so it is read, not called off window.
  const pageOn = peek('pageOn')
  if (typeof pageOn !== 'function' || !pageOn()) return

  const DOC = peek('DOC')
  const VIEW = peek('VIEW')
  const P = DOC?.page
  const box = document.getElementById('cwrap')?.getBoundingClientRect()
  if (!P || !VIEW || !box || box.width < 50 || box.height < 50) return

  const kx = box.width / P.w
  const ky = box.height / P.h
  const difference = Math.abs(ky / kx - 1)
  if (difference < 0.005 || difference > MAX_DIFFERENCE) return

  VIEW.k = kx
  VIEW.ky = ky
  VIEW.tx = -P.x * kx
  VIEW.ty = -P.y * ky
  fn('applyView')?.()
}

/** Wrap the studio's publish fit so every fit — open, resize, Fit view — fills. */
export function installPublishFill() {
  const presentFit = fn('presentFit')
  if (!presentFit || presentFit.dlFill) return
  const filled = function (...args) {
    const result = presentFit.apply(this, args)
    try { fillPage() } catch (error) { console.error('Publish fill:', error) }
    return result
  }
  filled.dlFill = true
  window.presentFit = filled
}
