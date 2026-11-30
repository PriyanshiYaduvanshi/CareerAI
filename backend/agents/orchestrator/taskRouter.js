// agents/orchestrator/taskRouter.js
//
// WHY THIS FILE EXISTS
// ---------------------
// Turns a raw chatbot message ("what skills am I missing for a backend
// role?") into a concrete routing decision: which agent(s), which
// action(s), and what payload — WITHOUT inventing facts about the
// candidate the message didn't state (their actual skills/resume/target
// role come from their profile via contextBuilder.js, applied by
// OrchestratorAgent AFTER this file decides intent, not by this file).
//
// Classification strategy: one structured-JSON call to the same AI
// provider abstraction every other agent already uses
// (utils/aiService.js's callAI/parseJSON — Gemini with a Groq fallback),
// following that file's existing "prompt in, parseJSON out" pattern
// instead of introducing a second AI-calling convention. No keyword/regex
// rule list is maintained here — the catalog in actionCatalog.js and the
// named chains in flows.js are the only things that need to change when
// an agent gains a new action or a new chain is added; this file's logic
// itself does not.

const aiService = require('../../utils/aiService');
const cacheService = require('../../services/cacheService');
const { CATALOG } = require('./actionCatalog');
const { FLOWS } = require('./flows');

// Classifying intent is one Gemini call per chat message. A short-lived
// cache means an exact repeat of the same message, in the same
// conversational context (double-submits, a client-side retry after a
// dropped response, a user re-sending after an error toast) reuses the
// prior routing decision instead of spending another AI call re-deriving
// the identical answer. Kept short so it can never make a genuinely new
// turn feel "stuck" on a stale route.
const INTENT_CACHE_TTL_SECONDS = 90;

// A response this file will always accept even if the AI provider is
// unavailable or returns something unparsable — chat should degrade to
// "have a normal conversation" rather than a hard failure.
const FALLBACK_ROUTE = Object.freeze({
  mode: 'chat',
  flow: null,
  tasks: null,
  confidence: 0,
  reason: 'Could not classify intent (AI provider unavailable or response unparsable) — falling back to plain conversation.',
});

const describeCatalog = () =>
  CATALOG.map((e) => `- agentName: "${e.agentName}", action: "${e.action}" — ${e.summary} (payload fields: ${e.payloadFields.join(', ') || 'none'})`).join('\n');

const describeFlows = () =>
  Object.entries(FLOWS)
    .map(([name, f]) => `- flow: "${name}" — ${f.description} (payload fields: ${f.payloadFields.join(', ')})`)
    .join('\n');

const describeHistory = (history = []) =>
  history
    .slice(-6) // just enough recent turns for follow-up questions ("what about certifications?"), not the whole session
    .map((turn) => `${turn.role === 'user' ? 'User' : 'Assistant'}: ${String(turn.text || '').slice(0, 500)}`)
    .join('\n') || '(no prior turns this session)';

const buildPrompt = (message, { profileSummary = '', history = [] } = {}) => `
You are the intent router for a career-platform AI assistant embedded in a job-seeker dashboard. Decide how to handle
the candidate's latest chat message by choosing exactly ONE of these modes:

- "single"   — the message needs exactly one specialized-agent action.
- "parallel" — the message needs two or more INDEPENDENT specialized-agent actions with no dependency between them
               (e.g. "show me the job market for backend roles AND some open backend jobs").
- "flow"     — the message matches one of the NAMED MULTI-STEP CHAINS below exactly (use these instead of "single"/
               "parallel" whenever one applies; do not try to reconstruct a chain yourself).
- "chat"     — greetings, small talk, questions about the assistant/platform itself, or anything that doesn't match
               any action or flow below. Also use "chat" when the message is too vague to route confidently.

Available specialized-agent actions:
${describeCatalog()}

Available named multi-step chains:
${describeFlows()}

Candidate's profile (use ONLY to help decide intent — do NOT copy these values into any payload field yourself;
another layer fills in profile defaults for fields you leave blank/omitted):
${profileSummary}

Recent conversation (most recent last):
${describeHistory(history)}

Latest message: "${message}"

Rules:
- Only extract a payload field if the candidate's message (or recent conversation) actually states it. Never invent
  a target role, location, company, resume text, or skills. Omit a field entirely rather than guessing.
- For "single"/"parallel", every task's "agentName" and "action" MUST be copied exactly from the catalog above.
- For "flow", set "flow" to the exact flow name and put any stated fields (e.g. targetJob, duration) in "payload".
- Respond with ONLY a raw JSON object, no markdown fences, no commentary, matching exactly this shape:
{
  "mode": "single" | "parallel" | "flow" | "chat",
  "flow": string | null,
  "tasks": [ { "agentName": string, "action": string, "payload": object } ] | null,
  "payload": object | null,
  "confidence": number,
  "reason": string
}
Use "tasks" for "single"/"parallel" modes. Use "payload" (a single flat object) for "flow" mode. Leave the unused
field(s) null.
`.trim();

/**
 * @param {string} message - raw user message from the chatbot
 * @param {Object} [context]
 * @param {string} [context.profileSummary] - contextBuilder.summarizeProfile() output
 * @param {Array<{role: 'user'|'assistant', text: string}>} [context.history] - recent turns this session
 * @returns {Promise<{mode: string, flow: string|null, tasks: Array|null, payload: Object|null, confidence: number, reason: string}>}
 */
const classifyIntent = async (message, context = {}) => {
  // Cache key covers everything the prompt actually varies on — the message
  // itself, the profile summary, and the recent-history tail — so a cache
  // hit is only ever served for a message asked in an identical context,
  // never a stale route bleeding into a genuinely different conversation.
  const cacheKey = `orchestrator:intent:${cacheService.hashKey(
    message,
    context.profileSummary || '',
    (context.history || []).slice(-6)
  )}`;

  try {
    const { data } = await cacheService.getOrFetch(cacheKey, 'orchestrator-intent', INTENT_CACHE_TTL_SECONDS, async () => {
      const raw = await aiService.callAI(buildPrompt(message, context));
      const parsed = aiService.parseJSON(raw);
      if (!parsed || typeof parsed !== 'object' || !parsed.mode) return { ...FALLBACK_ROUTE };
      return {
        mode: parsed.mode,
        flow: parsed.flow || null,
        tasks: Array.isArray(parsed.tasks) ? parsed.tasks : null,
        payload: parsed.payload && typeof parsed.payload === 'object' ? parsed.payload : null,
        confidence: typeof parsed.confidence === 'number' ? parsed.confidence : 0,
        reason: parsed.reason || '',
      };
    });
    return data;
  } catch (err) {
    return { ...FALLBACK_ROUTE, reason: `${FALLBACK_ROUTE.reason} (${err.message})` };
  }
};

module.exports = { classifyIntent };
