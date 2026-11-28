// agents/common/agentLogger.js
//
// WHY THIS FILE EXISTS
// ---------------------
// The rest of this codebase logs with plain console.log/warn/error calls
// (see server.js, aiService.js, chunkService.js) rather than a logging
// framework, so this stays consistent with that instead of introducing a
// new dependency (winston/pino/etc.) for a foundation phase that doesn't
// need one yet. All this adds is a `[agent:<name>]` prefix so agent logs
// are easy to grep/filter apart from the rest of the request logs Morgan
// already produces in server.js.

/**
 * @param {string} agentName
 */
const scoped = (agentName) => ({
  info: (message, meta) => console.log(`[agent:${agentName}]`, message, meta ?? ''),
  warn: (message, meta) => console.warn(`[agent:${agentName}]`, message, meta ?? ''),
  error: (message, meta) => console.error(`[agent:${agentName}]`, message, meta ?? ''),
});

module.exports = { scoped };
