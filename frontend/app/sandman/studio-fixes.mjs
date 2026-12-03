/**
 * Small fixes to the studio engine (app.js), made from outside it.
 *
 * The engine is ORBIX's and is replaced as a whole on each drop, so a fix made
 * inside app.js would be lost with the next one. Each fix here wraps one engine
 * function, says what was wrong and how it was measured, and does nothing if a
 * later engine no longer has that function.
 */

/**
 * Parameters monitoring kept every second of itself in memory.
 *
 * `plRender` redraws the page every second by replacing its HTML, then gives
 * each new tile an `onclick` that refers back to the tile. The tiles it
 * replaced were never let go: with Parameters open, the page held about 1,060
 * more elements every second (63k → 98k in 30 s, forced garbage collection
 * between) — over a shift on a control-room screen, millions, and a browser
 * that slows down and finally gives up.
 *
 * Clearing the old tiles' handlers before each redraw lets them be collected:
 * the same 30 s measured −1 element a second afterwards.
 */
function releaseParametersTiles() {
  const render = window.plRender
  if (typeof render !== 'function' || render.dlReleases) return
  const wrapped = function (...args) {
    const box = document.getElementById('plBox')
    if (box) {
      box.querySelectorAll('button, [data-plt], [data-plview], [data-plback], [data-pllay], [data-plg], [data-plf]').forEach(el => {
        el.onclick = null
      })
      const strip = box.querySelector('#plCar')
      if (strip) strip.onpointerenter = strip.onpointerleave = null
      const search = box.querySelector('#plQ')
      if (search) search.oninput = null
    }
    return render.apply(this, args)
  }
  wrapped.dlReleases = true
  window.plRender = wrapped
}

export function installStudioFixes() {
  releaseParametersTiles()
}
