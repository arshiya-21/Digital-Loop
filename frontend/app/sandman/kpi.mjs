import { api } from './api.mjs'
import { session, canAdminister } from './session.mjs'
import * as designs from './designs.mjs'

/**
 * Equipment KPIs — ORBIX's KPI module (sandman/orbix/kpi.js, ported by
 * frontend/studio/port-kpi.mjs) on Digital Loop's database.
 *
 * The module brings:
 *   - a "KPIs" tab in the equipment panel: equation-based KPIs on any
 *     equipment, live values, limits, the alert message and who is told;
 *   - the KPI library: 45 built-in formulas and the foundry's own;
 *   - Administration › Equipment KPI alerts (every KPI in the loop);
 *   - Administration › Component spec limits: the Component Master, groups of
 *     components and their Min / Max per reading; while a grouped component
 *     runs on a machine (component traceability, trace.mjs) its alerts use
 *     the group's limits.
 *
 * It keeps its data as documents by path, in a store it is handed. ORBIX
 * handed it a browser-side store; this module is the store here, and its
 * documents are rows of `kpi_doc` (backend routes/kpi-docs.js):
 *
 *   kpis/ · nameplate/ · audit/ · settings/meta     the open loop's
 *   typelib/ · settings/builtin                     the foundry's library
 *   cspec/                                          the open loop's spec limits
 *   settings/components                             the foundry's Component Master
 *
 * Several screens may change the same loop, so what the server holds is read
 * again every 15 seconds and, when it changed, handed to the module.
 */

const POLL_MS = 15000
const FOUNDRY_WIDE = path => path.startsWith('typelib/') || path === 'settings/builtin' || path === 'settings/components'
/** Kept from the demo loop: the library only. Its sample Component Master never reaches the plant's. */
const FROM_DEMO = path => path.startsWith('typelib/') || path === 'settings/builtin'

const clone = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)))

/** path → document, as the server (or, for the demo loop, memory) holds it. */
let docs = new Map()
let names = {}
let canChange = false
/** What `docs` belongs to: "<loop id>" or "demo" or "". */
let scope = null
let writes = 0
let generation = 0
const listeners = []

const isDemo = () => document.body.classList.contains('dl-demo') || !designs.current
const loopId = () => (isDemo() ? null : designs.current?.id || null)
const scopeKey = () => (isDemo() ? 'demo' : loopId() || '')

/*
 * Component spec limits used to be kept in this browser only. A loop that has
 * none on the server yet takes this browser's copy once, so nobody's set-up is
 * lost when they move to the server — then the browser copy is cleared.
 */
const oldLocalKey = () => `dl.kpi.local.${session.foundry?.id || 'x'}`
async function moveBrowserCopy(fresh) {
  if (!canChange || isDemo()) return
  let old = null
  try {
    old = JSON.parse(localStorage.getItem(oldLocalKey()) || 'null')
  } catch {}
  if (!old || typeof old !== 'object') return
  const onServer = [...fresh.keys()].some(p => p.startsWith('cspec/') || p === 'settings/components')
  if (!onServer) {
    for (const [path, doc] of Object.entries(old)) {
      if (!(path.startsWith('cspec/') || path === 'settings/components')) continue
      try {
        await api.put('/kpi-docs', { path, doc, loopId: FOUNDRY_WIDE(path) ? undefined : loopId() })
        fresh.set(path, doc)
      } catch (error) {
        console.error('Moving component spec limits to the server failed:', error)
        return
      }
    }
  }
  try {
    localStorage.removeItem(oldLocalKey())
  } catch {}
}

const get = path => docs.get(path)

function snapshot(listener) {
  if (listener.kind === 'doc') {
    const data = get(listener.path)
    return { exists: data !== undefined, data: () => clone(data) }
  }
  const prefix = `${listener.path}/`
  const found = []
  const add = (path, data) => {
    if (path.startsWith(prefix)) found.push({ id: path.slice(prefix.length), data: () => clone(data) })
  }
  docs.forEach((d, p) => add(p, d))
  return { size: found.length, docs: found }
}

const emit = listener => {
  try {
    listener.cb(snapshot(listener))
  } catch (error) {
    console.error('KPI update failed:', error)
  }
}
const emitAll = () => listeners.forEach(emit)

/** Read what the server holds for the open loop (and the foundry's library). */
async function fetchDocs() {
  const id = loopId()
  const answer = await api.get(`/kpi-docs${id ? `?loopId=${encodeURIComponent(id)}` : ''}`)
  canChange = !!answer.canChange
  Object.assign(names, answer.names || {})
  return new Map(Object.entries(answer.docs || {}))
}

/** The open loop changed: hand the module that loop's KPIs, and none of the last one's. */
async function rescope() {
  const key = scopeKey()
  if (key === scope) return
  scope = key
  const mine = ++generation
  let fresh
  try {
    fresh = await fetchDocs()
  } catch (error) {
    console.error('KPIs could not be read:', error)
    fresh = new Map()
  }
  if (mine !== generation) return
  await moveBrowserCopy(fresh)
  // The demo is never stored: its KPIs live in memory, the library is still the foundry's.
  docs = fresh
  emitAll()
}

/** Somebody else may have changed the same loop. */
async function poll() {
  if (document.visibilityState === 'hidden' || writes > 0 || scope === null) return
  if (scopeKey() !== scope) return rescope()
  const mine = ++generation
  let fresh
  try {
    fresh = await fetchDocs()
  } catch {
    return
  }
  if (mine !== generation || writes > 0) return
  if (isDemo()) {
    // Keep the demo's own (unsaved) KPIs; take only the foundry's library.
    docs.forEach((d, p) => { if (!FROM_DEMO(p)) fresh.set(p, d) })
  }
  const before = JSON.stringify([...docs].sort())
  const after = JSON.stringify([...fresh].sort())
  if (before === after) return
  docs = fresh
  emitAll()
}

/** An error the module understands (its codes come from the store it was written for). */
function storeError(error) {
  const out = new Error(error?.message || 'Not saved')
  out.code = error?.status === 403 ? 'permission_denied'
    : error?.code === 'invalid_argument' ? 'invalid_argument'
    : error?.status === 0 ? 'offline'
    : error?.code || 'unavailable'
  return out
}

async function write(path, data) {
  if (data === undefined) docs.delete(path)
  else docs.set(path, clone(data))
  // Nothing to send: somebody without Administration never changes KPIs (the
  // module only tidies its own state), and the demo loop's KPIs, spec limits
  // and sample Component Master are not stored.
  if (!canChange || (isDemo() && !FROM_DEMO(path))) return
  writes++
  generation++
  try {
    const id = FOUNDRY_WIDE(path) ? undefined : loopId()
    if (data === undefined) {
      await api.delete(`/kpi-docs?path=${encodeURIComponent(path)}${id ? `&loopId=${encodeURIComponent(id)}` : ''}`)
    } else {
      await api.put('/kpi-docs', { path, doc: data, loopId: id })
    }
  } catch (error) {
    throw storeError(error)
  } finally {
    writes--
  }
}

/** The document store the module asks for (`claude.use('db')` in ORBIX). */
const store = {
  db: {
    collection: path => ({
      onSnapshot(cb) {
        const listener = { kind: 'col', path, cb }
        listeners.push(listener)
        queueMicrotask(() => emit(listener))
        return () => listeners.splice(listeners.indexOf(listener), 1)
      },
    }),
    doc: path => ({
      onSnapshot(cb) {
        const listener = { kind: 'doc', path, cb }
        listeners.push(listener)
        queueMicrotask(() => emit(listener))
        return () => listeners.splice(listeners.indexOf(listener), 1)
      },
      set: data => write(path, data),
      delete: () => write(path, undefined),
    }),
  },
  user: {
    me: async () => ({
      id: session.user?.sandmanUserId || null,
      name: session.user?.name || session.user?.sandmanUserId || '',
    }),
    profiles: async ids => Object.fromEntries(ids.map(id => [id, { name: names[id] || '' }])),
  },
}

const asDataUrl = blob => new Promise((resolve, reject) => {
  const reader = new FileReader()
  reader.onload = () => resolve(reader.result)
  reader.onerror = () => reject(reader.error)
  reader.readAsDataURL(blob)
})

/**
 * "Read equation" (`claude.use('sample')` in ORBIX): the Digital Loop server
 * asks Claude — routes/kpi-docs.js › /read-equation. Only the picture or the
 * typed formula is sent; the instructions are the server's.
 */
const reader = {
  async json(prompt, opts = {}) {
    const blob = opts.images?.[0]
    const body = blob
      ? { image: await asDataUrl(blob) }
      : { text: String(prompt).split('The equation is: ').pop() }
    try {
      return await api.post('/kpi-docs/read-equation', body)
    } catch (error) {
      const out = new Error(error?.message || 'Could not read the picture')
      out.code = 'dl'
      out.dlMessage = error?.message || ''
      throw out
    }
  },
}

let started = null

/**
 * Load the module once the studio, the session and the Administration page
 * exist. `back` shows the Administration home, `cockpit` leaves Administration.
 */
export function install({ back, cockpit }) {
  if (started) return started
  window.__dlKpiKey = `dl.kpi.cache.${session.foundry?.id || 'x'}`
  window.__dlKpi = {
    back,
    cockpit,
    studio: callback => setTimeout(callback, 120),
    demo: isDemo,
  }
  window.__dlKpiStore = {
    use: async name => {
      if (name === 'db') {
        await rescope()
        return store.db
      }
      if (name === 'user') return store.user
      if (name === 'sample') return reader
      return null
    },
  }

  /*
   * KaTeX, for formulas drawn as maths (P with "rated" below, η, fractions) in
   * the KPI dialog, the panel and the library. A local copy with its fonts
   * inside the stylesheet, so a plant without internet sees the same. Without
   * it the module falls back to plain text, so a failure here is not fatal.
   */
  if (!document.getElementById('dlKatexCss')) {
    const link = document.createElement('link')
    link.id = 'dlKatexCss'
    link.rel = 'stylesheet'
    link.href = 'sandman/orbix/katex.css'
    document.head.append(link)
  }
  const katex = window.katex ? Promise.resolve() : new Promise(done => {
    const script = document.createElement('script')
    script.src = 'sandman/orbix/katex.min.js'
    script.onload = script.onerror = () => done()
    document.head.append(script)
  })

  started = katex.then(() => new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.src = 'sandman/orbix/kpi.js'
    script.onload = () => {
      try {
        // The studio is this page: hook the KPIs tab into its equipment panel now.
        window.KPI_HOOK?.(window, document)
      } catch (error) {
        console.error('KPI module could not join the studio:', error)
      }
      // "✦ What's new" (the tour of the KPIs) is in the header for everyone, as in ORBIX.
      resolve()
    }
    script.onerror = () => reject(new Error('The KPI module could not be loaded.'))
    document.body.append(script)
  }))
  started.catch(error => console.error(error))

  // A loop opened, the demo shown, another line chosen: follow it.
  setInterval(() => { if (scope !== null && scopeKey() !== scope) rescope() }, 1000)
  setInterval(poll, POLL_MS)
  return started
}

/** For Administration's numbers: the KPIs of the open loop, and the library. */
export function stats() {
  const S = window.ORBIX_KPI?.state?.() || {}
  const kpis = S.kpis || []
  let ownFormulas = 0
  Object.values(S.typeLib || {}).forEach(list => { ownFormulas += (list || []).length })
  let groups = 0
  Object.values(S.cspec || {}).forEach(spec => { groups += (spec.groups || []).length })
  return {
    kpis: kpis.length,
    kpiOn: kpis.filter(k => k.status === 'active').length,
    ownFormulas,
    builtin: (S.builtin || []).length || 45,
    groups,
  }
}

/** Open one of the module's pages: 'admin' (Equipment KPI alerts), 'library', 'cspec'. */
export function openPage(which) {
  const K = window.ORBIX_KPI
  if (!K) return false
  if (which === 'admin') K.openAdmin()
  else if (which === 'library') K.openLibPage()
  else if (which === 'cspec') K.openCspec()
  return true
}
