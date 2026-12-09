import { api } from './api.mjs'
import * as designs from './designs.mjs'

/**
 * Component traceability — ORBIX's markers on the loop (sandman/orbix/
 * orbix-trace.js) and its Administration › ORBIX Engine page (sandman/orbix/
 * trace.html), both ported by frontend/studio/port-trace.mjs.
 *
 * Production Booking (a database registered in Data › Data sources) says
 * which component each moulding line made and how many moulds. The server
 * (backend/src/routes/trace.js) reads it every minute for the open loop; from
 * Total Mould Made it works out the component
 *   - at each moulding line: the run being booked now,
 *   - at its pouring line: the mould one pouring gap (18 moulds) behind — so
 *     for the first 18 moulds of a new component, pouring still shows the
 *     previous one,
 *   - at the muller: the sand of one cycle (1,500 moulds of all lines) ago.
 *
 * Both ORBIX scripts ask `window.__dlTrace` (this module) which loop is open
 * and where its API is. What they keep — the source, the line mapping, the
 * cycle and pouring gaps, where the markers sit — is the loop's, in the
 * `trace_config` table. The demo loop shows ORBIX's example day and keeps
 * nothing.
 */

const isDemo = () => document.body.classList.contains('dl-demo') || !designs.current
const loopId = () => (isDemo() ? null : designs.current?.id || null)

/** The loop's API, absolute — trace.html is a page of its own in a frame and resolves URLs against itself. */
const apiOf = id => new URL(`api/v1/trace/${encodeURIComponent(id)}`, document.baseURI).href

let started = null

/** Load the markers once the studio (its `DOC`) and the KPI module exist. */
export function install() {
  if (started) return started
  window.__dlTrace = {
    demo: isDemo,
    /** Which loop the data is for: the scripts start over when it changes. */
    key: () => (isDemo() ? 'demo' : loopId() || ''),
    api: () => { const id = loopId(); return id ? apiOf(id) : '' },
    /** Where the markers sit and how they look. The demo starts from ORBIX's defaults and may move them, unsaved. */
    look: async () => {
      const id = loopId()
      if (!id) return { pos: {}, dots: null, canChange: true }
      return api.get(`/trace/${encodeURIComponent(id)}/look`)
    },
    saveLook: async look => {
      const id = loopId()
      if (!id) return
      try {
        await api.put(`/trace/${encodeURIComponent(id)}/look`, look)
      } catch (error) {
        console.warn('Marker positions not saved:', error.message)
      }
    },
    pageUrl: () => 'sandman/orbix/trace.html',
    /** The Data mapping or Configuration was saved: the markers read the loop again. */
    changed: () => window.oxTraceReload?.(),
  }

  // "Data › Data sources" from the Data mapping tab: leave Administration for the studio's list.
  window.oxOpenSourcesFromTrace = () => {
    document.dispatchEvent(new CustomEvent('dl:open-sources'))
  }

  started = new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.src = 'sandman/orbix/orbix-trace.js'
    script.onload = () => resolve()
    script.onerror = () => reject(new Error('Component traceability could not be loaded.'))
    document.body.append(script)
  })
  started.catch(error => console.error(error))
  return started
}
