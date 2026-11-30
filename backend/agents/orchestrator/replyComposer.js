// agents/orchestrator/replyComposer.js
//
// WHY THIS FILE EXISTS
// ---------------------
// Every specialized agent returns structured data (AgentResult.data) —
// exactly right for a future UI that renders cards/tables, but not
// something to dump raw into a chat bubble. This file is the one place
// that turns one or more AgentResults into the plain-text `reply` string
// controllers/chatController.js's response contract expects, reusing the
// same AI provider abstraction (utils/aiService.js's callAI) every
// specialized agent already calls — so this stays "one AI-calling
// convention", not a second one invented for chat.
//
// Deliberately conservative: the composer is instructed to summarize
// ONLY the structured data it's handed, never to add facts the data
// doesn't contain, and it has a fully deterministic (non-AI) fallback
// path for when the AI provider itself is unavailable, so a chat reply
// is never blocked on it.

const aiService = require('../../utils/aiService');
const { aggregateResults } = require('./responseAggregator');
const { retrieveCrossDomainContext } = require('./ragContext');

const PLATFORM_DESCRIPTION =
  'This assistant can help with: Resume Analysis, Job Search, Skill Gap Analysis, Learning Roadmaps, ' +
  'Market Trends, and Interview Preparation — the same features available from the dashboard sidebar. ' +
  "Ask things like \"what skills am I missing for a backend developer role\" or \"find me remote React jobs\".";

/**
 * Deterministic, non-AI fallback summary — used only if callAI fails
 * (e.g. both providers down) so a reply is still always returned.
 * @param {Array<import('../common/AgentTypes').AgentResult>} results
 * @param {{skills?: string[], companies?: string[], insights?: string[]}} [mergedFacts] - already
 *   de-duplicated across every successful agent (see responseAggregator.js); used to make even the
 *   non-AI fallback reply mention concrete, non-repeated facts instead of just naming which agents ran.
 */
const buildFallbackReply = (results, mergedFacts = {}) => {
  const ok = results.filter((r) => r.success);
  const failed = results.filter((r) => !r.success);
  const lines = [];
  if (ok.length) {
    lines.push(`I ran ${ok.map((r) => r.agentName).join(', ')} and have results ready, but I'm having trouble phrasing them right now.`);
    if (mergedFacts.skills?.length) {
      lines.push(`Relevant skills: ${mergedFacts.skills.slice(0, 8).join(', ')}.`);
    }
    lines.push('Please check the corresponding dashboard page for the full details, or ask me again in a moment.');
  }
  if (failed.length) {
    lines.push(`Something went wrong with: ${failed.map((r) => `${r.agentName} (${r.error?.message || 'unknown error'})`).join(', ')}.`);
  }
  return lines.join(' ') || "I wasn't able to put together a response just now — please try again.";
};

/**
 * @param {string} message - the user's original chat message
 * @param {Array<import('../common/AgentTypes').AgentResult>} results - raw results collected from
 *   `executeSingle`/`executeSequential`/`executeParallel`, one or many agents deep — this IS the "live
 *   API data" (job search hits Adzuna/Remotive/GitHub, market trends hits its own retrieval-and-generate
 *   pipeline, etc.) that gets combined with retrieved knowledge below.
 * @param {{reason?: string}} [routed] - the routing decision that produced these results, for tone/context only
 * @param {{userId?: string}} [ragOptions] - `userId`, when known, scopes resume/interview retrieval to the
 *   acting candidate's own chunks (see agents/orchestrator/ragContext.js), same as every specialized agent
 *   that already does this (e.g. InterviewPrepAgent's 'prepare-interview')
 */
const composeFromResults = async (message, results, routed = {}, ragOptions = {}) => {
  // Collect + merge + de-dupe every agent's output BEFORE handing it to the
  // LLM, so overlapping facts from different agents (e.g. two agents both
  // naming "Docker" as a relevant skill) are already collapsed into one
  // entry rather than left for the model to notice on its own. See
  // responseAggregator.js's header for exactly what this does and doesn't touch.
  const { successful, failed, mergedFacts } = aggregateResults(results);

  // RAG step: retrieve relevant context for the candidate's actual message
  // across all five chunk collections (resume/job/learning/interview/
  // market), reusing services/retrievalService.js's existing MongoDB
  // Atlas Vector Search read path — see agents/orchestrator/ragContext.js's
  // header for why this doesn't duplicate any specialized agent's own
  // retrieval logic. Best-effort: retrieveCrossDomainContext never throws,
  // an unavailable domain just contributes nothing.
  const { context: ragContext } = await retrieveCrossDomainContext(message, { userId: ragOptions.userId });

  const hasMergedFacts = Object.values(mergedFacts).some((list) => list.length > 0);
  const mergedFactsBlock = hasMergedFacts
    ? `\nCross-agent merged facts (already de-duplicated across every agent above — treat this as the single ` +
      `source of truth for these topics; do not repeat the same skill/company/insight in more than one place ` +
      `in your reply):\n${JSON.stringify(mergedFacts, null, 2)}\n`
    : '';

  const ragBlock = ragContext
    ? `\nRetrieved knowledge base context (MongoDB Atlas Vector Search over resume, job, learning-resource, ` +
      `interview, and market-knowledge chunks — background/supporting knowledge, not a substitute for the live ` +
      `results above; if the same fact appears in both, mention it once):\n${ragContext}\n`
    : '';

  const prompt = `
You are a friendly, concise AI assistant embedded in a job-seeker dashboard. The candidate just asked:
"${message}"

To answer, the system already ran the following backend analysis and got this structured JSON data (each agent's
own output has already been de-duplicated internally) — this is live, just-computed data. Merge everything below,
including any retrieved knowledge base context, into ONE coherent, logically-ordered response for the candidate —
don't answer agent-by-agent or section-by-section, and don't restate the same fact twice just because it shows up
in more than one place below. Prefer the live results above the retrieved knowledge base context when they overlap
or disagree — the retrieved context is supporting background, not the authoritative answer. Use ONLY facts present
in this data — never invent numbers, skills, jobs, or companies that aren't in it. If a result has "success": false,
briefly and kindly acknowledge that part failed without technical jargon (no stack traces, no internal agent/action
names), and suggest they try the relevant dashboard page instead. Keep it focused and skimmable — short paragraphs
and, where it helps, a short bullet list. Do not mention "agents", "orchestrator", "JSON", "vector search", or any
internal architecture.

Structured results:
${JSON.stringify(successful.concat(failed).map((r) => ({ success: r.success, data: r.data, error: r.error })), null, 2)}
${mergedFactsBlock}${ragBlock}`.trim();

  try {
    const text = await aiService.callAI(prompt);
    return text.trim();
  } catch (err) {
    return buildFallbackReply(results, mergedFacts);
  }
};

/**
 * Plain-conversation reply for "chat" mode (greetings, small talk, meta
 * questions about the assistant) — grounded in a hardcoded, accurate
 * description of the real dashboard features so it can never hallucinate
 * a capability that doesn't exist, PLUS whatever the RAG layer retrieves
 * for the message itself (e.g. "what does a good backend resume look
 * like" doesn't need a specialized agent dispatched to still get grounded
 * in real resume/job/market chunks already in the knowledge base).
 * @param {string} message
 * @param {Array<{role: string, text: string}>} [history]
 * @param {{userId?: string}} [ragOptions] - see composeFromResults' matching param
 */
const composeChatReply = async (message, history = [], ragOptions = {}) => {
  const recent = history
    .slice(-6)
    .map((t) => `${t.role === 'user' ? 'User' : 'Assistant'}: ${String(t.text || '').slice(0, 500)}`)
    .join('\n');

  const { context: ragContext } = await retrieveCrossDomainContext(message, { userId: ragOptions.userId });
  const ragBlock = ragContext
    ? `\nRetrieved knowledge base context (MongoDB Atlas Vector Search over resume, job, learning-resource, ` +
      `interview, and market-knowledge chunks — use only if it's actually relevant to the message; otherwise ignore it):\n${ragContext}\n`
    : '';

  const prompt = `
You are a friendly, concise AI assistant embedded in a job-seeker dashboard.
${PLATFORM_DESCRIPTION}

Recent conversation:
${recent || '(no prior turns this session)'}

Latest message: "${message}"
${ragBlock}
Reply conversationally in 1-4 short sentences, combining the retrieved context above with the rest of your answer
into ONE coherent reply — don't call out that you "found" or "retrieved" anything. If the message is a question
about what you can do, mention a couple of the real features above (don't list all of them mechanically). Never
claim to take real-world actions you can't actually perform (e.g. don't claim to have applied to a job or booked
an interview), and never invent facts not present in the retrieved context above.
`.trim();

  try {
    const text = await aiService.callAI(prompt);
    return text.trim();
  } catch (err) {
    return `Hi! ${PLATFORM_DESCRIPTION}`;
  }
};

module.exports = { composeFromResults, composeChatReply, PLATFORM_DESCRIPTION };
