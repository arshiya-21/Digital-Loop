import { config } from '../config/index.js'

/**
 * SandMan's address as the person's browser can reach it.
 *
 * SANDMAN_URL is how this server calls SandMan, and it stays on localhost:
 * SandMan only takes Digital Loop's server calls from loopback. A browser on
 * another PC cannot use localhost, though, because that would be its own
 * machine. When SANDMAN_URL is loopback and the person reached this server by
 * a network name or address (http://192.168.1.10:5000), SandMan is on that
 * same machine, so the browser gets that host with SandMan's own port and
 * path. This works without configuration, and keeps working when the PC's
 * address changes.
 *
 * The Host header only shapes the answer to the request that sent it: an
 * odd Host header gets an odd Back link or frame permission, for that request
 * alone.
 */
const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1', '[::1]'])
const HOST_RE = /^[a-z0-9.-]{1,253}$/i

export function sandmanUrlFor(req) {
  const base = config.sandman.url
  const host = String(req?.hostname || '').toLowerCase()
  if (!host || LOOPBACK.has(host) || !HOST_RE.test(host)) return base
  try {
    const u = new URL(base)
    if (!LOOPBACK.has(u.hostname)) return base
    u.hostname = host
    return u.href.replace(/\/$/, '')
  } catch {
    return base
  }
}

/** The frame-ancestors list for this request: the configured ones plus SandMan as this browser sees it. */
export function frameAncestorsFor(req) {
  const list = config.frameAncestors
  try {
    const origin = new URL(sandmanUrlFor(req)).origin
    return list.includes(origin) ? list : [...list, origin]
  } catch {
    return list
  }
}
