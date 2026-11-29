// agents/common/AgentErrors.js
//
// WHY THIS FILE EXISTS
// ---------------------
// Every agent-related failure mode in this architecture is one of exactly
// three things: "this agent's business logic isn't built yet" (expected,
// current state of every specialized agent), "this agent's logic ran and
// threw" (wraps the real cause so the Orchestrator can log/return it
// uniformly), or "you asked for an agent that was never registered".
// Having three distinct, named error classes means callers (and the
// Orchestrator itself) can branch on `err.name` / `err instanceof X`
// instead of parsing error message strings.

/**
 * Thrown by BaseAgent#execute() by default, and re-thrown as-is by any
 * specialized agent that hasn't implemented a given action yet. This is
 * the EXPECTED error during this foundation phase — every specialized
 * agent's execute() throws this until Phase 2 fills in real logic.
 */
class AgentNotImplementedError extends Error {
  constructor(agentName, detail) {
    super(
      `[${agentName}] business logic not implemented yet${detail ? ` (action: "${detail}")` : ''} — ` +
      `this is the architecture/foundation phase. See backend/agents/README.md.`
    );
    this.name = 'AgentNotImplementedError';
    this.agentName = agentName;
    this.isAgentError = true;
  }
}

/**
 * Thrown by the Orchestrator when a specialized agent's execute() throws
 * something other than an AgentNotImplementedError — i.e. a real runtime
 * failure once agent logic exists. Wraps the original error as `cause`
 * so nothing about the underlying failure is lost.
 */
class AgentExecutionError extends Error {
  constructor(agentName, action, cause) {
    super(`[${agentName}] execution failed for action "${action}": ${cause?.message || cause}`);
    this.name = 'AgentExecutionError';
    this.agentName = agentName;
    this.action = action;
    this.cause = cause;
    this.isAgentError = true;
  }
}

/**
 * Thrown by AgentRegistry#get() / OrchestratorAgent when asked to route
 * to an agent name that was never registered.
 */
class AgentNotFoundError extends Error {
  constructor(agentName) {
    super(`No agent registered under the name "${agentName}"`);
    this.name = 'AgentNotFoundError';
    this.agentName = agentName;
    this.isAgentError = true;
  }
}

/**
 * Thrown by a specialized agent when task.payload is missing a required
 * field for the requested action. Distinct from AgentExecutionError
 * (which wraps failures from *downstream* code like aiService/atsScoring)
 * because this is a caller mistake caught before any downstream call is
 * even made — every agent validates its structured input up front.
 */
class AgentInputError extends Error {
  constructor(agentName, action, detail) {
    super(`[${agentName}] invalid input for action "${action}": ${detail}`);
    this.name = 'AgentInputError';
    this.agentName = agentName;
    this.action = action;
    this.isAgentError = true;
  }
}

module.exports = { AgentNotImplementedError, AgentExecutionError, AgentNotFoundError, AgentInputError };
