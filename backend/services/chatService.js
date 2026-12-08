// services/chatService.js
//
// WHY THIS FILE EXISTS
// ---------------------
// Thin adapter between controllers/chatController.js and the Orchestrator
// Agent (agents/index.js -> agents/orchestrator/OrchestratorAgent.js).
// This is the seam agents/README.md always said would take over this
// file's internals once chatbot integration was in scope — the exported
// entry point (`getChatReply`) keeps the exact same (message, context)
// signature and `{ reply }` return shape it always had, so
// chatController.js, routes/chat.js, auth, and the response contract are
// completely unaffected by this change.
//
// The agent system is built once per process (agents/index.js's
// `createAgentSystem()` factory) rather than per-request, mirroring how
// every other singleton-ish backend module in this codebase (e.g.
// config/database.js's connection) is created once at module load, not
// re-instantiated on every call.

const { createAgentSystem } = require('../agents');

const { orchestrator } = createAgentSystem();

/**
 * Produce a chatbot reply for a single user message by routing it
 * through the Orchestrator Agent, which decides which specialized
 * agent(s) -- Resume, Job Search, Skill Gap, Learning Roadmap, Market
 * Trend, or Interview Prep -- should answer, dispatches to them, and
 * composes a natural-language reply from their result(s).
 *
 * No specialized agent is ever called directly from here -- the
 * Orchestrator is the only thing this file talks to, per the chatbot
 * integration's one architectural rule (see agents/README.md).
 *
 * @param {string} message - the user's chat message (already validated/trimmed by the controller)
 * @param {Object} [context]
 * @param {string} [context.userId] - mirrors req.user._id, used to load the candidate's profile for
 *   auto-filled defaults (see agents/orchestrator/contextBuilder.js) and to scope any RAG retrieval
 *   a specialized agent performs
 * @param {Array<{role: 'user'|'assistant', text: string}>} [context.history] - recent turns from this
 *   session (see components/common/Chatbot.js), used only to resolve follow-up questions ("what about
 *   certifications?") -- never persisted server-side, matching the widget's session-only conversation
 * @param {Object|null} [context.careerSession] - the guided career-onboarding wizard's client-owned state
 *   (see agents/orchestrator/careerOnboarding.js); `null`/omitted means onboarding isn't in progress
 * @param {Object} [flags]
 * @param {boolean} [flags.resetOnboarding] - candidate asked to start a new career session
 * @param {boolean} [flags.resumeUploaded] - the existing resume upload/analyze pipeline already succeeded
 * @returns {Promise<{ reply: string, onboarding: Object|null }>}
 */
const getChatReply = async (message, context = {}, flags = {}) => {
  const result = await orchestrator.execute(
    { message, resetOnboarding: Boolean(flags.resetOnboarding), resumeUploaded: Boolean(flags.resumeUploaded) },
    context
  );
  if (!result.success) {
    // The Orchestrator is designed to resolve almost everything to a
    // friendly `reply` string itself (see OrchestratorAgent.execute's
    // header comment on graceful degradation) -- reaching this branch
    // means something genuinely unexpected happened, so surface a plain
    // apology rather than throwing chatController.js into its generic
    // 500 handler for what should feel like a normal (if unhelpful) chat reply.
    return { reply: 'Sorry, I ran into a problem answering that. Please try again in a moment.', onboarding: null };
  }
  return { reply: result.data.reply, onboarding: result.data.onboarding || null };
};

module.exports = { getChatReply };
