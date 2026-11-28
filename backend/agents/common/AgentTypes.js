// agents/common/AgentTypes.js
//
// WHY THIS FILE EXISTS
// ---------------------
// There's no compile-time type checking in this codebase (plain Node.js,
// no TypeScript), so this file is the one place the *shape* every agent
// agrees to speak is written down. Every agent file, the Orchestrator,
// and (in a later phase) the chatbot integration layer all import from
// here rather than re-describing the same shapes inline — so the
// contract can only drift in one place, and it's obvious the moment it
// does.
//
// These are documentation-only JSDoc typedefs (no runtime behavior). The
// few runtime exports below (RESULT_STATUS) are tiny shared constants
// that are still worth centralizing so agents don't invent their own
// spelling of "success"/"failure".

/**
 * @typedef {Object} AgentTask
 * @property {string} [taskId] - optional caller-supplied id for correlating a task with its result across logs
 * @property {string} agentName - which agent this task is addressed to, e.g. 'resume-agent' (must match AgentRegistry key)
 * @property {string} action - one of that agent's declared `capabilities`, e.g. 'analyze-resume'
 * @property {Object} payload - action-specific input; shape is defined by each agent, not by this type
 * @property {boolean} [haltOnError] - only meaningful inside OrchestratorAgent#executeSequential; defaults to true
 * @property {Object} [metadata] - free-form extra info for logging/tracing, never business logic
 */

/**
 * @typedef {Object} AgentContext
 * @property {string} [userId] - the acting user's id, mirrors req.user._id from middleware/auth.js's `protect`
 * @property {string} [conversationId] - reserved for the future chatbot integration (see services/chatService.js)
 * @property {string} [traceId] - reserved for cross-agent request tracing once multi-agent calls are live
 * @property {AgentResult[]} [priorResults] - populated automatically by OrchestratorAgent#executeSequential; each
 *   task in a sequential chain can see the results of everything that already ran before it
 */

/**
 * @typedef {Object} AgentResult
 * @property {boolean} success
 * @property {string} agentName
 * @property {string} action
 * @property {*} data - present when success is true; shape is agent/action-specific
 * @property {{message: string, name: string}|null} error - present when success is false
 * @property {{durationMs: number, timestamp: string}} meta
 */

const RESULT_STATUS = Object.freeze({
  SUCCESS: 'success',
  FAILURE: 'failure',
});

module.exports = { RESULT_STATUS };
