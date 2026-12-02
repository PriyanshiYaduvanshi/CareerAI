// scripts/testChatbotIntegration.js
//
// WHY THIS FILE EXISTS
// ---------------------
// Covers the chatbot-integration phase specifically: turning a raw chat
// message into a routed agent call, defaulting missing payload fields
// from a candidate's profile, and wiring a named multi-agent chain
// (agents/orchestrator/flows.js) end to end. Complements, not replaces,
// the other two suites:
//   - scripts/testAgentFoundation.js       — registry/dispatch mechanics
//   - scripts/testAgentImplementation.js   — each specialized agent's real logic
//
// No live MongoDB connection or AI provider API key is required. Where a
// real network/AI call would otherwise happen (taskRouter.classifyIntent,
// replyComposer's callAI), this suite either exercises the deterministic
// fallback path directly (proving chat degrades gracefully rather than
// erroring when no provider is configured — the same environment this
// script itself runs in) or calls OrchestratorAgent's internal
// `_runTasks`/`_runFlow` helpers directly with a hand-built routing
// decision, the same way testAgentFoundation.js drives
// executeSingle/executeSequential/executeParallel directly against small
// mock agents rather than only through the full, LLM-classified path.
//
// Run with:  node scripts/testChatbotIntegration.js

const assert = require('assert');

const AgentRegistry = require('../agents/common/AgentRegistry');
const BaseAgent = require('../agents/common/BaseAgent');
const OrchestratorAgent = require('../agents/orchestrator/OrchestratorAgent');
const { classifyIntent } = require('../agents/orchestrator/taskRouter');
const { CATALOG, findEntry } = require('../agents/orchestrator/actionCatalog');
const { FLOWS, getFlow } = require('../agents/orchestrator/flows');
const { buildProfileValues, applyDefaults, findMissingRequired, summarizeProfile } = require('../agents/orchestrator/contextBuilder');

let passed = 0;
const check = async (label, fn) => {
  await fn();
  passed += 1;
  console.log(`  ok  - ${label}`);
};

// A plain object is enough here — contextBuilder only ever reads plain
// fields/arrays off whatever it's given, exactly as it would off a real
// Mongoose User document (see contextBuilder.js's own doc comment).
const FAKE_USER = {
  targetJob: 'Backend Developer',
  location: 'Bangalore',
  resumeText: 'John Doe — 3 years experience with Node.js and MongoDB.',
  skills: [
    { name: 'Node.js', proficiency: 'advanced' },
    { name: 'MongoDB', proficiency: 'intermediate' },
  ],
};

const main = async () => {
  console.log('\n1) actionCatalog — every entry names a real agentName/action pair\n');

  await check('findEntry finds a known agentName/action pair', () => {
    const entry = findEntry('skill-gap-agent', 'identify-missing-skills');
    assert.ok(entry);
    assert.deepStrictEqual(entry.requiredFields, ['userSkills', 'targetJob']);
  });

  await check('findEntry returns undefined for an unknown pair (classifier hallucination guard)', () => {
    assert.strictEqual(findEntry('skill-gap-agent', 'does-not-exist'), undefined);
    assert.strictEqual(findEntry('not-a-real-agent', 'analyze-skill-gap'), undefined);
  });

  await check('every catalog entry has a non-empty summary and payloadFields array', () => {
    for (const entry of CATALOG) {
      assert.ok(entry.summary && entry.summary.length > 0, `${entry.agentName}.${entry.action} missing summary`);
      assert.ok(Array.isArray(entry.payloadFields), `${entry.agentName}.${entry.action} missing payloadFields`);
    }
  });

  console.log('\n2) contextBuilder — profile snapshot and payload defaulting\n');

  await check('buildProfileValues shapes a plain profile view from a user-like object', () => {
    const values = buildProfileValues(FAKE_USER);
    assert.strictEqual(values.targetJob, 'Backend Developer');
    assert.strictEqual(values.location, 'Bangalore');
    assert.deepStrictEqual(values.userSkills, [
      { name: 'Node.js', proficiency: 'advanced' },
      { name: 'MongoDB', proficiency: 'intermediate' },
    ]);
    assert.deepStrictEqual(values.skillNames, ['Node.js', 'MongoDB']);
  });

  await check('buildProfileValues degrades gracefully for a null (unauthenticated) user', () => {
    const values = buildProfileValues(null);
    assert.strictEqual(values.targetJob, '');
    assert.deepStrictEqual(values.userSkills, []);
  });

  await check('applyDefaults fills only empty fields, from the matching profile key', () => {
    const merged = applyDefaults(
      { targetJob: '' }, // left blank by the classifier
      { targetJob: 'targetJob', userSkills: 'userSkills' },
      FAKE_USER
    );
    assert.strictEqual(merged.targetJob, 'Backend Developer');
    assert.deepStrictEqual(merged.userSkills, FAKE_USER.skills.map((s) => ({ name: s.name, proficiency: s.proficiency })));
  });

  await check('applyDefaults never overwrites a value the classifier already extracted', () => {
    const merged = applyDefaults(
      { targetJob: 'Data Scientist' }, // the candidate explicitly asked about a DIFFERENT role
      { targetJob: 'targetJob' },
      FAKE_USER
    );
    assert.strictEqual(merged.targetJob, 'Data Scientist');
  });

  await check('findMissingRequired reports only fields still empty after defaulting', () => {
    const merged = applyDefaults({}, { targetJob: 'targetJob' }, FAKE_USER); // no userSkills default requested
    assert.deepStrictEqual(findMissingRequired(merged, ['targetJob', 'userSkills']), ['userSkills']);
  });

  await check('summarizeProfile mentions target role, location, skills, and resume presence', () => {
    const summary = summarizeProfile(FAKE_USER);
    assert.ok(summary.includes('Backend Developer'));
    assert.ok(summary.includes('Bangalore'));
    assert.ok(summary.includes('Node.js'));
    assert.ok(summary.includes('resume is on file'));
  });

  await check('summarizeProfile handles no profile at all without throwing', () => {
    assert.ok(summarizeProfile(null).length > 0);
  });

  console.log('\n3) flows.js — named multi-agent chain wiring (Skill Gap -> Learning Roadmap)\n');

  await check('getFlow finds the documented skill-gap-to-roadmap chain', () => {
    assert.ok(getFlow('skill-gap-to-roadmap'));
    assert.strictEqual(getFlow('does-not-exist'), undefined);
  });

  await check('flow step 0 (skill-gap-agent) payload comes straight from the resolved profile payload', () => {
    const flow = FLOWS['skill-gap-to-roadmap'];
    const payload = { userSkills: FAKE_USER.skills, targetJob: 'DevOps Engineer' };
    const step0Payload = flow.steps[0].buildPayload(payload, []);
    assert.deepStrictEqual(step0Payload, { userSkills: FAKE_USER.skills, targetJob: 'DevOps Engineer' });
  });

  await check('flow step 1 (learning-roadmap-agent) payload.skillGaps comes from step 0\'s ACTUAL result, not the input', () => {
    const flow = FLOWS['skill-gap-to-roadmap'];
    const payload = { userSkills: FAKE_USER.skills, targetJob: 'DevOps Engineer' };
    const fakePriorResults = [
      { success: true, agentName: 'skill-gap-agent', action: 'identify-missing-skills', data: { missingSkills: [{ skill: 'Docker', priority: 'high' }] } },
    ];
    const step1Payload = flow.steps[1].buildPayload(payload, fakePriorResults);
    assert.deepStrictEqual(step1Payload.skillGaps, [{ skill: 'Docker', priority: 'high' }]);
    assert.strictEqual(step1Payload.targetJob, 'DevOps Engineer');
  });

  await check('flow step 1 degrades to an empty skillGaps list if step 0 failed, instead of throwing', () => {
    const flow = FLOWS['skill-gap-to-roadmap'];
    const step1Payload = flow.steps[1].buildPayload({ targetJob: 'DevOps Engineer' }, [{ success: false, data: null }]);
    assert.deepStrictEqual(step1Payload.skillGaps, []);
  });

  console.log('\n4) taskRouter.classifyIntent — degrades gracefully with no AI provider configured\n');

  await check('classifyIntent falls back to "chat" mode instead of throwing when no provider is available', async () => {
    // This test process has no GEMINI_API_KEY/GROQ_API_KEY set (same as
    // scripts/testAgentFoundation.js's environment) — proving the
    // fallback path, not a real classification, which is exactly what
    // should happen when the AI provider itself is unreachable.
    const routed = await classifyIntent('hello there', { profileSummary: summarizeProfile(FAKE_USER), history: [] });
    assert.strictEqual(routed.mode, 'chat');
    assert.strictEqual(routed.confidence, 0);
    assert.ok(routed.reason.length > 0);
  });

  console.log('\n5) OrchestratorAgent — dispatch + profile-defaulting wiring (bypassing live LLM classification)\n');

  class EchoAgent extends BaseAgent {
    constructor(name, actions) {
      super({ name, description: 'test mock', capabilities: actions });
      this.received = [];
    }
    async execute(task) {
      const startedAt = Date.now();
      this.received.push(task);
      if (task.action === 'identify-missing-skills') {
        return this.buildSuccess(task.action, { missingSkills: [{ skill: 'Docker', priority: 'high' }] }, startedAt);
      }
      if (task.action === 'generate-learning-roadmap') {
        return this.buildSuccess(task.action, { roadmap: { phases: [] }, seededFrom: task.payload.skillGaps }, startedAt);
      }
      return this.buildSuccess(task.action, { echoed: task.payload }, startedAt);
    }
  }

  const registry = new AgentRegistry();
  registry.register(new EchoAgent('skill-gap-agent', ['identify-missing-skills']));
  registry.register(new EchoAgent('learning-roadmap-agent', ['generate-learning-roadmap']));
  const orchestrator = new OrchestratorAgent(registry);

  await check('_runTasks fills in missing payload fields from the profile before dispatching', async () => {
    const routed = {
      mode: 'single',
      tasks: [{ agentName: 'skill-gap-agent', action: 'identify-missing-skills', payload: {} }],
    };
    const result = await orchestrator._runTasks(routed, 'what skills am I missing?', [], FAKE_USER, Date.now());
    assert.strictEqual(result.success, true);
    assert.strictEqual(result.data.results.length, 1);
    assert.strictEqual(result.data.results[0].success, true);
    assert.deepStrictEqual(result.data.results[0].data.missingSkills, [{ skill: 'Docker', priority: 'high' }]);
    assert.ok(typeof result.data.reply === 'string' && result.data.reply.length > 0);
  });

  await check('_runTasks asks a friendly clarifying question when a required field truly cannot be defaulted', async () => {
    const routed = {
      mode: 'single',
      tasks: [{ agentName: 'learning-roadmap-agent', action: 'generate-learning-roadmap', payload: {} }],
    };
    // generate-learning-roadmap has no profileDefaults for skillGaps — it
    // genuinely can't be filled from a profile, only from a prior
    // skill-gap-agent call (see flows.js), so this should clarify, not crash.
    const result = await orchestrator._runTasks(routed, 'build me a roadmap', [], FAKE_USER, Date.now());
    assert.strictEqual(result.success, true);
    assert.strictEqual(result.data.results.length, 0);
    assert.ok(result.data.reply.toLowerCase().includes('need'));
  });

  await check('_runFlow chains skill-gap-agent output into learning-roadmap-agent input for real', async () => {
    const routed = { mode: 'flow', flow: 'skill-gap-to-roadmap', payload: { targetJob: 'DevOps Engineer' } };
    const result = await orchestrator._runFlow(routed, 'what should I learn to become a DevOps engineer?', [], FAKE_USER, Date.now());
    assert.strictEqual(result.success, true);
    assert.strictEqual(result.data.results.length, 2);
    assert.strictEqual(result.data.results[0].agentName, 'skill-gap-agent');
    assert.strictEqual(result.data.results[1].agentName, 'learning-roadmap-agent');
    // The second call's actual dispatched payload must carry step 0's real result forward.
    assert.deepStrictEqual(result.data.results[1].data.seededFrom, [{ skill: 'Docker', priority: 'high' }]);
  });

  await check('_runFlow asks a clarifying question when the flow\'s required fields are missing entirely', async () => {
    const routed = { mode: 'flow', flow: 'skill-gap-to-roadmap', payload: {} };
    const result = await orchestrator._runFlow(routed, 'what should I learn?', [], null, Date.now());
    assert.strictEqual(result.data.results.length, 0);
    assert.ok(result.data.reply.toLowerCase().includes('need'));
  });

  console.log(`\nAll ${passed} checks passed. Chatbot <-> Orchestrator integration is sound.\n`);
};

main().catch((err) => {
  console.error('\nCHATBOT INTEGRATION TEST FAILED:', err);
  process.exit(1);
});
