// agents/common/validate.js
//
// WHY THIS FILE EXISTS
// ---------------------
// "Every agent must accept structured input" is easy to say and easy to
// silently violate (an agent that just does `task.payload.resumeText`
// and lets it come back `undefined` three calls deep into aiService is
// technically "structured" but fails unhelpfully). This is the one
// shared helper every agent's execute() calls first, so a missing/wrong
// field fails immediately, at the agent boundary, with a message that
// names the agent, the action, and exactly which field was missing —
// instead of an opaque error surfacing from inside utils/aiService.js or
// utils/atsScoring.js three layers down.

const { AgentInputError } = require('./AgentErrors');

/**
 * @param {Object} payload
 * @param {string[]} fields - required top-level keys on payload
 * @param {string} agentName
 * @param {string} action
 * @throws {AgentInputError} if payload is missing, not an object, or any required field is undefined/null/empty-string
 */
const requireFields = (payload, fields, agentName, action) => {
  if (!payload || typeof payload !== 'object') {
    throw new AgentInputError(agentName, action, 'task.payload is required and must be an object');
  }
  for (const field of fields) {
    const value = payload[field];
    if (value === undefined || value === null || value === '') {
      throw new AgentInputError(agentName, action, `payload.${field} is required`);
    }
  }
};

module.exports = { requireFields };
