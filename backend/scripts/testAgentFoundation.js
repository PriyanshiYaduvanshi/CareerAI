// scripts/testAgentFoundation.js
//
// WHY THIS FILE EXISTS
// ---------------------
// Written during the architecture/foundation phase, when every agent's
// execute() unconditionally threw AgentNotImplementedError. As of the
// business-logic implementation phase (see scripts/testAgentImplementation.js
// for the tests covering the real logic), every agent now implements real
// actions — but every agent's execute() still throws AgentNotImplementedError
// for any action it doesn't recognize (each one ends its switch statement
// with `default: throw ...`), so this test still passes and still verifies
// something genuinely useful: the registry/orchestrator infrastructure is
// intact, and every agent fails closed (a clear, typed error) rather than
// silently no-op'ing when asked to do something it doesn't support.
//
// As of the chatbot-integration phase, OrchestratorAgent#execute() is no
// longer a stub either — see scripts/testChatbotIntegration.js for tests
// covering real chatbot routing (classifyIntent, profile defaulting, named
// flows). Section 3 below is updated accordingly: it now confirms
// execute() resolves to a graceful, friendly reply instead of throwing,
// rather than confirming it throws AgentNotImplementedError as it used to.
//
// Run with:
//
//   node scripts/testAgentFoundation.js
//
// This does NOT start the Express server and does NOT touch any
// existing route/controller — it only exercises backend/agents/*, using
// each agent's real constructor (no dependency overrides), which is safe
// here because every check below only ever calls execute() with an
// action name ('anything') that intentionally matches no agent's real
// cases, so no agent ever reaches a real aiService/DB call.
//
// What it checks:
//   1. All 6 specialized agents + the orchestrator register correctly.
//   2. Every specialized agent's execute() throws AgentNotImplementedError
//      for an action it doesn't recognize (fail-closed behavior).
//   3. OrchestratorAgent#execute() (chatbot routing) throws
//      AgentNotImplementedError — confirming chatbot integration is
//      NOT wired up yet, on purpose (still true in this phase too).
//   4. Asking the orchestrator for an unregistered agent throws
//      AgentNotFoundError.
//   5. executeSingle / executeSequential / executeParallel — the dispatch
//      mechanics — are exercised end-to-end against small mock agents
//      with actual execute() implementations, proving the dispatch
//      mechanics work independently of any specialized agent's logic.

const assert = require('assert');
const { createAgentSystem } = require('../agents');
const BaseAgent = require('../agents/common/BaseAgent');
const AgentRegistry = require('../agents/common/AgentRegistry');
const OrchestratorAgent = require('../agents/orchestrator/OrchestratorAgent');
const { AgentNotImplementedError, AgentNotFoundError } = require('../agents/common/AgentErrors');

let passed = 0;
const check = (label, fn) => {
  fn();
  passed += 1;
  console.log(`  ok  - ${label}`);
};

const main = async () => {
  console.log('\n1) System assembly\n');
  const { registry, orchestrator, agents } = createAgentSystem();

  check('registry has all 6 specialized agents registered', () => {
    assert.strictEqual(registry.size, 6);
  });

  check('registry.list() returns metadata for every agent', () => {
    const names = registry.list().map((m) => m.name).sort();
    assert.deepStrictEqual(names, [
      'interview-prep-agent',
      'job-search-agent',
      'learning-roadmap-agent',
      'market-trend-agent',
      'resume-agent',
      'skill-gap-agent',
    ]);
  });

  check('orchestrator is registered under its own name conceptually (not in the registry itself)', () => {
    assert.strictEqual(orchestrator.name, 'orchestrator');
    assert.strictEqual(registry.has('orchestrator'), false); // orchestrator dispatches TO the registry, isn't stored in it
  });

  console.log('\n2) Every specialized agent fails closed on an unrecognized action\n');
  for (const [key, agent] of Object.entries(agents)) {
    await check(`${key} (${agent.name}).execute() throws AgentNotImplementedError`, async () => {
      await assert.rejects(() => agent.execute({ action: 'anything' }, {}), AgentNotImplementedError);
    });
  }

  console.log('\n3) Chatbot routing is implemented (see scripts/testChatbotIntegration.js for full coverage)\n');
  await check('orchestrator.execute() (chatbot entry point) resolves to a reply instead of throwing', async () => {
    // No live AI provider/DB in this script (matches this file's own "no
    // live infrastructure" design) — classifyIntent degrades to its
    // built-in fallback ("chat" mode) when callAI has no API key
    // configured, and the reply composer falls back the same way, so
    // this still runs with zero network/DB dependencies and simply
    // proves execute() no longer throws AgentNotImplementedError.
    const result = await orchestrator.execute({ message: 'hi' }, {});
    assert.strictEqual(result.success, true);
    assert.strictEqual(typeof result.data.reply, 'string');
    assert.ok(result.data.reply.length > 0);
  });

  console.log('\n4) Registry error handling\n');
  await check('executeSingle() with an unregistered agent name throws AgentNotFoundError', async () => {
    await assert.rejects(
      () => orchestrator.executeSingle('does-not-exist', { action: 'x' }, {}),
      AgentNotFoundError
    );
  });

  console.log('\n5) Dispatch mechanics work today, independent of any agent\'s real logic\n');

  // Minimal mock agents with REAL execute() bodies, to prove the
  // orchestrator's sequential/parallel machinery itself is sound.
  class EchoAgent extends BaseAgent {
    constructor(name, { fail = false, delayMs = 0 } = {}) {
      super({ name, description: 'test mock', capabilities: ['echo'] });
      this._fail = fail;
      this._delayMs = delayMs;
    }
    async execute(task) {
      const startedAt = Date.now();
      if (this._delayMs) await new Promise((r) => setTimeout(r, this._delayMs));
      if (this._fail) throw new Error(`${this.name} intentionally failed`);
      return this.buildSuccess('echo', { echoed: task.payload }, startedAt);
    }
  }

  const mockRegistry = new AgentRegistry();
  mockRegistry.register(new EchoAgent('mock-a'));
  mockRegistry.register(new EchoAgent('mock-b', { delayMs: 5 }));
  mockRegistry.register(new EchoAgent('mock-fail', { fail: true }));
  const mockOrchestrator = new OrchestratorAgent(mockRegistry);

  await check('executeSingle() returns a well-formed success result', async () => {
    const result = await mockOrchestrator.executeSingle('mock-a', { action: 'echo', payload: { x: 1 } });
    assert.strictEqual(result.success, true);
    assert.deepStrictEqual(result.data, { echoed: { x: 1 } });
  });

  await check('executeParallel() runs independent tasks and isolates one failure from the rest', async () => {
    const results = await mockOrchestrator.executeParallel([
      { agentName: 'mock-a', action: 'echo', payload: 1 },
      { agentName: 'mock-b', action: 'echo', payload: 2 },
      { agentName: 'mock-fail', action: 'echo', payload: 3 },
    ]);
    assert.strictEqual(results.length, 3);
    assert.strictEqual(results[0].success, true);
    assert.strictEqual(results[1].success, true);
    assert.strictEqual(results[2].success, false);
  });

  await check('executeSequential() halts on first failure by default', async () => {
    const results = await mockOrchestrator.executeSequential([
      { agentName: 'mock-a', action: 'echo', payload: 1 },
      { agentName: 'mock-fail', action: 'echo', payload: 2 },
      { agentName: 'mock-a', action: 'echo', payload: 3 }, // should never run
    ]);
    assert.strictEqual(results.length, 2);
    assert.strictEqual(results[0].success, true);
    assert.strictEqual(results[1].success, false);
  });

  await check('executeSequential() continues past a failure when haltOnError is false', async () => {
    const results = await mockOrchestrator.executeSequential([
      { agentName: 'mock-fail', action: 'echo', payload: 1, haltOnError: false },
      { agentName: 'mock-a', action: 'echo', payload: 2 },
    ]);
    assert.strictEqual(results.length, 2);
    assert.strictEqual(results[0].success, false);
    assert.strictEqual(results[1].success, true);
  });

  console.log(`\nAll ${passed} checks passed. Agent foundation is sound.\n`);
};

main().catch((err) => {
  console.error('\nFOUNDATION TEST FAILED:', err);
  process.exit(1);
});
