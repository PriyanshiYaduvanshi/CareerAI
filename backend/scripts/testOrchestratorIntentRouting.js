// scripts/testOrchestratorIntentRouting.js
//
// WHY THIS FILE EXISTS
// ---------------------
// Proves the exact four intent -> orchestration examples the brief
// calls out, end to end through OrchestratorAgent, WITHOUT a live AI
// provider (taskRouter.classifyIntent's own LLM call is bypassed here —
// its degrade-gracefully behavior is already covered by
// scripts/testChatbotIntegration.js's check #4 — this suite instead
// hand-supplies the routing decision an LLM classifier following
// taskRouter.js's prompt WOULD have produced for each example message,
// exactly like testChatbotIntegration.js's own `_runTasks`/`_runFlow`
// checks already do for the pre-existing flow):
//
//   1. "Analyze my resume"                  -> single: resume-agent.analyze-resume
//   2. "Find backend jobs"                  -> single: job-search-agent.search-jobs
//   3. "Compare my resume with this job"    -> flow: resume-job-comparison
//                                               (Resume Analysis -> Skill Gap Analysis)
//   4. "Prepare me for interviews"          -> flow: interview-preparation
//                                               (Resume Analysis -> Interview Preparation)
//
// Each flow test also asserts the SEQUENCE and CONTEXT requirements from
// the brief directly: the right services run, in the right order, and
// nothing extra is invoked.
//
// Run with:  node scripts/testOrchestratorIntentRouting.js

const assert = require('assert');

const AgentRegistry = require('../agents/common/AgentRegistry');
const OrchestratorAgent = require('../agents/orchestrator/OrchestratorAgent');
const ResumeAgent = require('../agents/resumeAgent/ResumeAgent');
const JobSearchAgent = require('../agents/jobSearchAgent/JobSearchAgent');
const SkillGapAgent = require('../agents/skillGapAgent/SkillGapAgent');
const InterviewPrepAgent = require('../agents/interviewPrepAgent/InterviewPrepAgent');
const { findEntry } = require('../agents/orchestrator/actionCatalog');
const { getFlow } = require('../agents/orchestrator/flows');

let passed = 0;
const check = async (label, fn) => {
  await fn();
  passed += 1;
  console.log(`  ok  - ${label}`);
};

const FAKE_USER = {
  targetJob: 'Backend Developer',
  location: 'Bangalore',
  resumeText: 'Jane Doe — 3 years experience with Node.js, React, and MongoDB.',
  skills: [{ name: 'Node.js', proficiency: 'advanced' }],
};

// A call log shared by every fake agent below, so each test can assert
// exactly which real service(s) ran, with what payload, in what order —
// "select only the required services" and "correct execution order" are
// meaningless claims without something to verify them against.
let callLog;

const buildOrchestrator = () => {
  const registry = new AgentRegistry();

  const mockAiService = {
    analyzeResume: async () => ({
      atsScore: 82, scoreBreakdown: {}, missingKeywords: [], strengths: ['Clear structure'],
      improvements: [], betterBulletPoints: [], overallFeedback: 'Good resume.',
    }),
    analyzeSkillGap: async (userSkills, targetJob) => ({
      missingSkills: [{ skill: 'Docker', priority: 'high', reason: 'commonly required', timeToLearn: '2 weeks' }],
      strongSkills: (userSkills || []).map((s) => s.name),
      overallMatch: 60,
      summary: `Gap analysis for ${targetJob}.`,
      topRecommendations: [],
    }),
    generateInterviewQuestions: async (role, difficulty, count, options = {}) => ([
      { question: `Sample ${options.focusType || 'general'} question for ${role}`, difficulty },
    ]),
  };
  const mockAtsScoring = { detectSkills: () => ['Node.js', 'React', 'MongoDB'] };

  const fakeJobs = [{
    _id: 'job1', title: 'Backend Developer', company: 'Acme', location: 'Remote',
    requiredSkills: ['Node.js', 'Docker'], niceToHave: [], isActive: true,
    toObject() { return { ...this }; },
  }];
  const mockJobModel = {
    countDocuments: async () => fakeJobs.length,
    find: () => ({ sort: () => ({ skip: () => ({ limit: async () => fakeJobs }) }) }),
  };
  const jobMatchingService = require('../services/jobMatchingService');

  const resumeAgent = new ResumeAgent({ aiService: mockAiService, atsScoring: mockAtsScoring });
  const jobSearchAgent = new JobSearchAgent({ Job: mockJobModel, jobMatchingService });
  const skillGapAgent = new SkillGapAgent({ aiService: mockAiService });
  const interviewPrepAgent = new InterviewPrepAgent({ aiService: mockAiService });

  // Wrap each real agent's execute() to append to callLog without
  // changing what it actually does — proves the ORCHESTRATOR is the one
  // deciding which real services run, while still exercising each real
  // agent's own business logic (not a stand-in).
  [resumeAgent, jobSearchAgent, skillGapAgent, interviewPrepAgent].forEach((agent) => {
    const originalExecute = agent.execute.bind(agent);
    agent.execute = async (task, ctx) => {
      const result = await originalExecute(task, ctx);
      callLog.push({ agentName: agent.name, action: task.action });
      return result;
    };
    registry.register(agent);
  });

  return new OrchestratorAgent(registry);
};

const main = async () => {
  console.log('\nOrchestrator Intent Routing — the 4 required examples\n');

  console.log('1) "Analyze my resume" -> single: resume-agent.analyze-resume\n');

  await check('the catalog resolves this exact intent to resume-agent.analyze-resume', () => {
    const entry = findEntry('resume-agent', 'analyze-resume');
    assert.ok(entry, 'resume-agent.analyze-resume must be a real catalog entry');
  });

  await check('_runTasks dispatches ONLY resume-agent, nothing else', async () => {
    callLog = [];
    const orchestrator = buildOrchestrator();
    const routed = { mode: 'single', tasks: [{ agentName: 'resume-agent', action: 'analyze-resume', payload: {} }] };
    const result = await orchestrator._runTasks(routed, 'Analyze my resume', [], FAKE_USER, Date.now());
    assert.strictEqual(result.success, true);
    assert.deepStrictEqual(callLog, [{ agentName: 'resume-agent', action: 'analyze-resume' }]);
    assert.strictEqual(result.data.results[0].data.atsScore, 82);
  });

  console.log('\n2) "Find backend jobs" -> single: job-search-agent.search-jobs\n');

  await check('the catalog resolves this exact intent to job-search-agent.search-jobs', () => {
    const entry = findEntry('job-search-agent', 'search-jobs');
    assert.ok(entry);
  });

  await check('_runTasks dispatches ONLY job-search-agent, nothing else', async () => {
    callLog = [];
    const orchestrator = buildOrchestrator();
    const routed = { mode: 'single', tasks: [{ agentName: 'job-search-agent', action: 'search-jobs', payload: { search: 'backend' } }] };
    const result = await orchestrator._runTasks(routed, 'Find backend jobs', [], FAKE_USER, Date.now());
    assert.strictEqual(result.success, true);
    assert.deepStrictEqual(callLog, [{ agentName: 'job-search-agent', action: 'search-jobs' }]);
    assert.strictEqual(result.data.results[0].data.jobs.length, 1);
  });

  console.log('\n3) "Compare my resume with this job" -> flow: resume-job-comparison (Resume Analysis -> Skill Gap Analysis)\n');

  await check('the flow exists and is named exactly "resume-job-comparison"', () => {
    assert.ok(getFlow('resume-job-comparison'));
  });

  await check('_runFlow runs Resume Analysis THEN Skill Gap Analysis, in that order, and nothing else', async () => {
    callLog = [];
    const orchestrator = buildOrchestrator();
    const routed = {
      mode: 'flow',
      flow: 'resume-job-comparison',
      payload: { job: { title: 'Backend Developer', requiredSkills: ['Node.js', 'Docker'] } },
    };
    const result = await orchestrator._runFlow(routed, 'Compare my resume with this job', [], FAKE_USER, Date.now());
    assert.strictEqual(result.success, true);
    assert.strictEqual(result.data.results.length, 2, 'expects exactly 2 steps — nothing extra invoked');
    assert.deepStrictEqual(callLog, [
      { agentName: 'resume-agent', action: 'analyze-resume' },   // Resume Analysis (context: resumeText, defaulted from profile)
      { agentName: 'skill-gap-agent', action: 'compare-resume-to-job' }, // Skill Gap Analysis (context: resumeText + the stated job)
    ]);
    assert.strictEqual(result.data.results[0].data.atsScore, 82); // Resume Analysis result
    assert.ok(result.data.results[1].data.missingRequiredSkills.includes('docker')); // Skill Gap Analysis result, grounded in THIS job's requiredSkills
  });

  await check('resume-job-comparison asks a friendly clarifying question when no job is stated at all', async () => {
    callLog = [];
    const orchestrator = buildOrchestrator();
    const routed = { mode: 'flow', flow: 'resume-job-comparison', payload: {} };
    const result = await orchestrator._runFlow(routed, 'Compare my resume with this job', [], FAKE_USER, Date.now());
    assert.deepStrictEqual(callLog, [], 'nothing should be dispatched when the required "job" field is missing');
    assert.ok(result.data.reply.toLowerCase().includes('need'));
    assert.ok(/job/i.test(result.data.reply));
  });

  console.log('\n4) "Prepare me for interviews" -> flow: interview-preparation (Resume Analysis -> Interview Preparation)\n');

  await check('the flow exists and is named exactly "interview-preparation"', () => {
    assert.ok(getFlow('interview-preparation'));
  });

  await check('_runFlow runs Resume Analysis THEN Interview Preparation, in that order, and nothing else', async () => {
    callLog = [];
    const orchestrator = buildOrchestrator();
    const routed = { mode: 'flow', flow: 'interview-preparation', payload: {} };
    const result = await orchestrator._runFlow(routed, 'Prepare me for interviews', [], FAKE_USER, Date.now());
    assert.strictEqual(result.success, true);
    assert.strictEqual(result.data.results.length, 2, 'expects exactly 2 steps — nothing extra invoked');
    assert.deepStrictEqual(callLog, [
      { agentName: 'resume-agent', action: 'analyze-resume' },       // Resume Analysis (context: resumeText + targetRole, both from profile)
      { agentName: 'interview-prep-agent', action: 'prepare-interview' }, // Interview Preparation (context: role + resumeText, from profile)
    ]);
    assert.strictEqual(result.data.results[0].data.atsScore, 82); // Resume Analysis result
    assert.ok(Array.isArray(result.data.results[1].data.technical)); // Interview Preparation result (full pack)
    assert.ok(Array.isArray(result.data.results[1].data.hr));
    assert.ok(Array.isArray(result.data.results[1].data.coding));
    assert.ok(Array.isArray(result.data.results[1].data.projectBased));
  });

  await check('interview-preparation asks a friendly clarifying question with no resume AND no target role on file', async () => {
    callLog = [];
    const orchestrator = buildOrchestrator();
    const routed = { mode: 'flow', flow: 'interview-preparation', payload: {} };
    const result = await orchestrator._runFlow(routed, 'Prepare me for interviews', [], null, Date.now());
    assert.deepStrictEqual(callLog, []);
    assert.ok(result.data.reply.toLowerCase().includes('need'));
  });

  console.log(`\nAll ${passed} checks passed.\n`);
};

main().catch((err) => {
  console.error('\nFAILED:', err);
  process.exit(1);
});
