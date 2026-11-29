// agents/common/AgentRegistry.js
//
// WHY THIS FILE EXISTS
// ---------------------
// The Orchestrator must never `require()` a specialized agent file
// directly inside its routing logic — that would hard-code the set of
// agents into the Orchestrator's own code and make "add a new agent"
// mean "edit the Orchestrator". Instead, every agent is registered here
// once (see agents/index.js), and the Orchestrator only ever asks the
// registry for "the agent named X" or "every agent that supports action
// Y". Adding a 7th, 8th, 9th agent later is purely additive: write the
// agent file, register it in agents/index.js, done.

const BaseAgent = require('./BaseAgent');
const { AgentNotFoundError } = require('./AgentErrors');

class AgentRegistry {
  constructor() {
    /** @type {Map<string, BaseAgent>} */
    this._agents = new Map();
  }

  /**
   * @param {BaseAgent} agent
   * @returns {AgentRegistry} this, for chaining registrations
   */
  register(agent) {
    if (!(agent instanceof BaseAgent)) {
      throw new Error('AgentRegistry.register() only accepts instances extending BaseAgent.');
    }
    if (this._agents.has(agent.name)) {
      throw new Error(`An agent named "${agent.name}" is already registered.`);
    }
    this._agents.set(agent.name, agent);
    return this;
  }

  /**
   * @param {string} name
   * @returns {BaseAgent}
   * @throws {AgentNotFoundError}
   */
  get(name) {
    const agent = this._agents.get(name);
    if (!agent) throw new AgentNotFoundError(name);
    return agent;
  }

  /** @param {string} name */
  has(name) {
    return this._agents.has(name);
  }

  /** Metadata for every registered agent — what the future task router / a debug endpoint would list. */
  list() {
    return [...this._agents.values()].map((a) => a.getMetadata());
  }

  /** Every registered agent that declares support for a given action. */
  findByCapability(action) {
    return [...this._agents.values()].filter((a) => a.supports(action));
  }

  /** Number of registered agents — mainly for smoke tests. */
  get size() {
    return this._agents.size;
  }
}

module.exports = AgentRegistry;
