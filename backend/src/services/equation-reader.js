import Anthropic from '@anthropic-ai/sdk'
import { badRequest, unavailable } from '../utils/errors.js'

/**
 * Read an engineering equation — from a picture, or typed — with Claude.
 *
 * ORBIX did this from the browser, through the Claude app it ran inside. Digital
 * Loop runs on its own server, so the server asks Claude instead, with the
 * plant's own Anthropic API key (`ANTHROPIC_API_KEY` in backend/.env). The key
 * never reaches the browser, and the browser cannot choose what is asked:
 * the instructions are fixed here, only the picture or the formula is sent.
 *
 * What comes back is the shape kpi.js's applyRead() takes:
 *   { name, sym, unit, expr, vars: [{ sym, desc, unit, kind, value }] }
 */

/** Claude Haiku 5.5: fast and inexpensive, enough for reading an equation picture. */
const MODEL = 'claude-haiku-5-5'

/** ORBIX's own instructions (kpi.js PROMPT), unchanged in substance. */
const INSTRUCTIONS =
  'You read engineering equations for an industrial equipment monitoring app used by plant engineers.\n' +
  'Rules for expr: use only ASCII identifiers like T_in, m_dot, rho, eta_rated (letters, digits, underscore), ' +
  'numbers, + - * / ^ ( ) and the functions sqrt abs min max pow ln exp. Write every multiplication with *. ' +
  'Subscripts become underscores. Greek letters become names (rho, eta, Delta -> d). A dot over m becomes m_dot. ' +
  'g and pi are constants with their values. kind is "constant" for fixed material or nameplate values ' +
  '(density, specific heat, gravity, rated values) and "input" for things measured on the plant. ' +
  'name is a short KPI name in plain English; sym is the result symbol; unit is the result unit (empty if none); ' +
  'expr is the right-hand side only. If there is no equation, return an empty expr.\n' +
  'sym is the left-hand side exactly as written in the picture, in the same ASCII style as expr: keep it the ' +
  'same as the original, do not rename or simplify it. A left side such as Q/t stays sym "Q/t" (never Q_t or ' +
  'Q_dot); a single symbol such as P_h stays "P_h". Also write the left side in the name, for example ' +
  '"Heat flow rate (Q/t)". lhs is the whole left-hand side exactly as written, in the same ASCII ' +
  'style ("Q/t", "P_h").'

const SCHEMA = {
  type: 'object',
  properties: {
    name: { type: 'string' },
    sym: { type: 'string' },
    lhs: { type: 'string' },
    unit: { type: 'string' },
    expr: { type: 'string' },
    vars: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          sym: { type: 'string' },
          desc: { type: 'string' },
          unit: { type: 'string' },
          kind: { type: 'string', enum: ['input', 'constant'] },
          value: { type: ['number', 'null'] },
        },
        required: ['sym', 'desc', 'unit', 'kind', 'value'],
        additionalProperties: false,
      },
    },
  },
  required: ['name', 'sym', 'lhs', 'unit', 'expr', 'vars'],
  additionalProperties: false,
}

const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp']
/** A picture of an equation; anything bigger is not one. */
const MAX_IMAGE_BYTES = 5 * 1024 * 1024

let client = null
const configured = () => !!(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN)

/** Split a data: URL into what the Messages API takes. */
function imageBlock(dataUrl) {
  const match = /^data:([^;,]+);base64,(.+)$/s.exec(String(dataUrl || ''))
  if (!match) throw badRequest('invalid_image', 'The picture could not be read — choose a PNG or JPEG.')
  const [, mediaType, data] = match
  if (!IMAGE_TYPES.includes(mediaType)) throw badRequest('invalid_image', 'Use a PNG, JPEG, GIF or WebP picture.')
  if (data.length * 0.75 > MAX_IMAGE_BYTES) throw badRequest('invalid_image', 'The picture is too large — use one under 5 MB.')
  return { type: 'image', source: { type: 'base64', media_type: mediaType, data: data.replace(/\s+/g, '') } }
}

export async function readEquation({ image, text }) {
  if (!image && !String(text || '').trim()) throw badRequest('missing_equation', 'Send a picture or a formula.')
  if (!configured()) {
    throw unavailable('not_configured',
      'Reading equation pictures needs the equation reader key on the Digital Loop server (ANTHROPIC_API_KEY in backend/.env). ' +
      'Until then, type the formula in the box below.')
  }
  /*
   * A key made at organisation level (not inside a workspace) must say which
   * workspace each request belongs to: ANTHROPIC_WORKSPACE_ID in backend/.env
   * (Console › Settings › Workspaces). A key made inside a workspace needs nothing.
   */
  const workspace = process.env.ANTHROPIC_WORKSPACE_ID?.trim()
  client ??= new Anthropic(workspace ? { defaultHeaders: { 'anthropic-workspace-id': workspace } } : {})

  const content = image
    ? [imageBlock(image), { type: 'text', text: 'The picture shows the equation.' }]
    : [{ type: 'text', text: `The equation is: ${String(text).slice(0, 2000)}` }]

  let response
  try {
    response = await client.messages.create({
      model: MODEL,
      max_tokens: 4000,
      system: INSTRUCTIONS,
      messages: [{ role: 'user', content }],
      output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } },
    })
  } catch (error) {
    if (error instanceof Anthropic.AuthenticationError) {
      throw unavailable('not_configured', 'The equation reader key on the Digital Loop server was refused — check ANTHROPIC_API_KEY.')
    }
    if (error instanceof Anthropic.RateLimitError) {
      throw unavailable('busy', 'The equation reader is busy right now — try again in a minute, or type the formula below.')
    }
    if (error instanceof Anthropic.BadRequestError) {
      console.error('Reading an equation failed:', error.status, error.message)
      // The API says why (an unscoped key, a picture it cannot open …): show that, not just a number.
      const reason = error.error?.error?.message || error.message
      throw unavailable('claude_error', `The equation reader refused the request: ${reason}`)
    }
    if (error instanceof Anthropic.APIError) {
      console.error('Reading an equation failed:', error.status, error.message)
      throw unavailable('claude_error', `ORBIX could not read it (${error.status ?? 'no answer'}). Type the formula below.`)
    }
    throw unavailable('claude_unreachable', 'The equation reader could not be reached. Type the formula below.')
  }

  if (response.stop_reason === 'refusal') {
    throw unavailable('refused', 'ORBIX could not read this picture. Type the formula below.')
  }
  const textBlock = response.content.find(block => block.type === 'text')
  let result
  try {
    result = JSON.parse(textBlock?.text || '')
  } catch {
    throw unavailable('unreadable', 'No equation could be read from that. Type the formula below.')
  }
  if (!result.expr) throw unavailable('no_equation', 'No equation was found in the picture. Type the formula below.')
  result.sym = leftSide(result)
  delete result.lhs
  return result
}

/**
 * The result's left side exactly as the picture writes it — Q/t stays Q/t.
 *
 * The model is told so, but a model may still "tidy" Q/t into Q_dot. So the
 * left side is asked for twice — as `lhs`, and inside the name, e.g.
 * "Heat flow rate (Q/t)" — and the first one that is a plain formula wins over
 * a renamed symbol. Only the characters a formula uses are accepted.
 */
const LEFT = /^[A-Za-z_][A-Za-z0-9_]*(?:[*/^][A-Za-z0-9_()]+)*$/
function leftSide({ sym, lhs, name }) {
  const clean = value => String(value || '').replace(/\s+/g, '')
  if (LEFT.test(clean(lhs))) return clean(lhs)
  const inName = /\(([^()]*[*/][^()]*)\)\s*$/.exec(String(name || ''))
  if (inName && LEFT.test(clean(inName[1]))) return clean(inName[1])
  return sym
}
