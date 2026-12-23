// A real AI behind the same shape as simulated-model.mjs:
// (request) -> { content, stop_reason }. The guard in agent.mjs stays the only
// thing with power: this file just carries messages, and counts what they cost.
//
// The request holds only what the guard already filtered, but it does leave this
// computer: Anthropic receives the task text and the fields the AI may see.
const M = 1_000_000
// Dollars per million tokens, first-party API, December 2026.
const PRICES = {
  'claude-opus-5-6': { in: 4, out: 20 },
  'claude-sonnet-5-6': { in: 2, out: 10 },
}
// A refused request may be answered by one other model. It is named here, not left
// to the provider, so its price is always counted.
const FALLBACKS = {
  'claude-opus-5-6': { model: 'claude-opus-4-8', in: 5, out: 25 },
  'claude-sonnet-5-6': { model: 'claude-sonnet-5', in: 2, out: 10 },
}
const MAX_TOKENS = 4096

const cost = (price, u) =>
  (((u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) * 2 + (u.cache_read_input_tokens ?? 0)) * price.in +
    (u.output_tokens ?? 0) * price.out) / M

export function claudeModel({ client, model = 'claude-opus-5-6', budgetUsd = 1, onCost = () => {} }) {
  const price = PRICES[model]
  if (!price) throw new Error(`Unknown AI model "${model}". Use one of: ${Object.keys(PRICES).join(', ')}`)
  if (!(Number.isFinite(budgetUsd) && budgetUsd > 0)) throw new Error('The AI budget must be a number above 0')
  const second = FALLBACKS[model]
  let spent = 0
  const add = (usd) => { spent += usd; onCost(spent) }

  return async (request) => {
    // The most this call could cost: both models run, and both write to the limit.
    const tokens = Buffer.byteLength(JSON.stringify(request))
    const worst = [price, second].reduce((sum, p) => sum + cost(p, { input_tokens: tokens, output_tokens: MAX_TOKENS }), 0)
    if (spent + worst > budgetUsd)
      throw Object.assign(new Error(`AI budget of $${budgetUsd} reached ($${spent.toFixed(3)} spent)`), { code: 'budget_reached' })
    // Counted before sending, so two calls at once can't both slip under the limit.
    spent += worst
    let reply
    try {
      reply = await client.beta.messages.create({
        ...request, model, max_tokens: MAX_TOKENS,
        output_config: { effort: 'medium' },
        fallbacks: [{ model: second.model }],
        betas: ['server-side-fallback-2026-07-01'],
      })
    } catch (err) {
      // An answer with an error code isn't billed. A lost connection might be.
      if (err?.status) spent -= worst
      onCost(spent)
      throw err
    }
    spent -= worst
    const parts = reply.usage.iterations?.length ? reply.usage.iterations : [reply.usage]
    add(parts.reduce((sum, u) => sum + cost(u.type === 'fallback_message' ? second : price, u), 0))
    return { content: reply.content, stop_reason: reply.stop_reason }
  }
}

/** The real client. The key or sign-in stays with the library, never in VIGIA. */
export async function connectClaude(options = {}) {
  let sdk
  try { sdk = await import('@anthropic-ai/sdk') } catch {
    throw new Error('The Claude library is missing. Run: cd server && npm install')
  }
  // No automatic retries: a second try could cost money the budget never saw.
  return claudeModel({ client: new sdk.default({ maxRetries: 0, timeout: 120_000, ...options.clientOptions }), ...options })
}
