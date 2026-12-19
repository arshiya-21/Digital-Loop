import { config } from '../config/index.js'
import { createRouter } from '../utils/router.js'
import { rateLimit } from '../utils/rate-limit.js'
import { unauthorized } from '../utils/errors.js'
import { readSession } from '../services/session-store.js'
import { tokenFromRequest } from '../middleware/auth.js'
import { buildCard, cardForToken } from '../services/machine-card.js'

/**
 * THE MACHINE PAGE — what a QR code on the shop floor opens
 *
 * `GET /api/v1/m/:token` is mounted **without** `authenticate`: somebody
 * standing at a machine with a phone has no SandMan session and should not
 * need one to see the machine's readings and alarms. The token on the sticker
 * is the credential — 128 random bits, unique to one machine — and it can be
 * turned off altogether with `DL_CARD_REQUIRE_LOGIN=1`, in which case a valid
 * session is required too.
 *
 * What the token allows is deliberately narrow: reading this one machine's
 * card. Never another machine, never the loop, never a credential or a plant
 * database.
 *
 * Rate-limited per address, because there is no login to hang a quota on.
 */

export const machine = createRouter()

const readLimit = rateLimit({ windowMs: 60_000, max: 120 })

/** With login required, a phone must carry a valid session as well as the token. */
function gate(req) {
  if (!config.machineCards.requireLogin) return
  if (!readSession(tokenFromRequest(req))) {
    throw unauthorized('Sign in through SandMan to open this machine.')
  }
}

machine.get('/:token', async ({ req, params }) => {
  readLimit(req, 'read')
  gate(req)
  const { card, design } = await cardForToken(params.token)
  return buildCard(card, design)
})
