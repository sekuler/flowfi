// The one place that calls Claude (used by api/claude.js and api/market-analysis.js), so the model and its price are set once.
//
// Claude Haiku 5.5 costs a tenth of Haiku 4.5 per token ($0.10 in, $0.50 out per million). It may think before it answers;
// that counts as output, so the effort is low and every limit leaves room for it. The answer is picked by its type,
// because a thinking block can come first.

const MODEL = 'claude-haiku-5-5';
const ROOM_TO_THINK = 600;

/** { ok, status, text, error }. `maxTokens` is for the answer itself. */
async function askClaude({ apiKey, system, user, maxTokens }) {
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: MODEL, max_tokens: maxTokens + ROOM_TO_THINK, output_config: { effort: 'low' }, system, messages: [{ role: 'user', content: user }] }),
  });
  const d = await r.json().catch(() => null);
  const text = (Array.isArray(d?.content) ? d.content : []).filter((b) => b?.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('').trim();
  return { ok: r.ok && !!text, status: r.status, text, error: d?.error?.message ?? (r.ok ? `no answer (${d?.stop_reason})` : undefined) };
}

module.exports = { askClaude, MODEL };
