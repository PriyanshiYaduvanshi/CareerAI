// agents/common/BaseAgent.js
//
// WHY THIS FILE EXISTS
// ---------------------
// Every agent in this system — the six specialized agents and the
// Orchestrator itself — extends this class so they all: (1) declare the
// same metadata shape (name/description/capabilities) the registry and
// future routing logic depend on, (2) expose exactly one public entry
// point (`execute`) so nothing outside an agent's own file can reach
// into its internals, and (3) build result envelopes the same way, so a
// caller never has to special-case one agent's response shape vs.
// another's.
//
// This is intentionally a plain ES class with no framework — matches the
// rest of this codebase's style (utils/aiService.js, services/*.js are
// all plain modules/functions), and keeps this foundation dependency-free.

const { AgentNotImplementedError } = require('./AgentErrors');

class BaseAgent {
  /**
   * @param {Object} params
   * @param {string} params.name - unique registry key, kebab-case, e.g. 'resume-agent'
   * @param {string} [params.description]
   * @param {string[]} [params.capabilities] - action names this agent declares it will support once implemented
   */
  constructor({ name, description = '', capabilities = [] }) {
    if (new.target === BaseAgent) {
      throw new Error('BaseAgent is abstract and cannot be instantiated directly — extend it from a specialized agent.');
    }
    if (!name || typeof name !== 'string') {
      throw new Error('Every agent must be constructed with a string `name`.');
    }
    this.name = name;
    this.description = description;
    this.capabilities = Object.freeze([...capabilities]);
  }

  /** Metadata the registry, orchestrator, and (later) task router use — never the agent's internal state. */
  getMetadata() {
    return { name: this.name, description: this.description, capabilities: [...this.capabilities] };
  }

  /** @param {string} action */
  supports(action) {
    return this.capabilities.includes(action);
  }

  /**
   * The ONLY method anything outside this agent's own file is allowed to
   * call. Specialized agents override this; until they do, it throws
   * AgentNotImplementedError, which is the expected behavior for every
   * agent during this foundation phase.
   *
   * @param {import('./AgentTypes').AgentTask} task
   * @param {import('./AgentTypes').AgentContext} [context]
   * @returns {Promise<import('./AgentTypes').AgentResult>}
   */
  async execute(task, context = {}) {
    throw new AgentNotImplementedError(this.name, task?.action);
  }

  /**
   * Helper for building a successful AgentResult. Specialized agents call
   * this once their real logic (Phase 2) produces `data`.
   * @protected
   */
  buildSuccess(action, data, startedAt) {
    return {
      success: true,
      agentName: this.name,
      action,
      data,
      error: null,
      meta: { durationMs: Date.now() - startedAt, timestamp: new Date().toISOString() },
    };
  }

  /**
   * Helper for building a failed AgentResult without throwing — useful
   * for expected/handled failures an agent wants to report as data rather
   * than as a thrown exception.
   * @protected
   */
  buildFailure(action, error, startedAt) {
    return {
      success: false,
      agentName: this.name,
      action,
      data: null,
      error: { message: error?.message || String(error), name: error?.name || 'Error' },
      meta: { durationMs: Date.now() - startedAt, timestamp: new Date().toISOString() },
    };
  }
}

module.exports = BaseAgent;
