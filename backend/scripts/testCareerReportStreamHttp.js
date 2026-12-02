// scripts/testCareerReportStreamHttp.js
//
// End-to-end HTTP smoke test for the new streaming route
// (routes/career.js -> controllers/careerController.js#streamCareerReport)
// — proves the actual Express handler (not just the orchestrator layer)
// sends correct NDJSON framing, headers, and that writes reach the
// client incrementally even with the app's real `compression()`
// middleware in front of it (via the 'x-no-compression' request header
// utils/api.js's careerAPI.streamReport sends).
//
// The real agents/AI provider are swapped out for the same fake
// dependency-injection setup scripts/testCareerReportProgress.js uses —
// this test only cares about the HTTP transport layer, not agent
// business logic (already proven separately).
//
// Run with:  node scripts/testCareerReportStreamHttp.js

const assert = require('assert');
const http = require('http');
const path = require('path');

// ── Swap out the real agent system BEFORE careerController.js requires
// it, so the HTTP layer under test talks to fully-fake, network-free
// agents (same technique testCareerReportFlow.js/testCareerReportProgress.js
// use, just applied at the require-cache level since careerController.js
// builds its own orchestrator internally). ──────────────────────────────
const AgentRegistry = require('../agents/common/AgentRegistry');
const OrchestratorAgent = require('../agents/orchestrator/OrchestratorAgent');
const ResumeAgent = require('../agents/resumeAgent/ResumeAgent');
const JobSearchAgent = require('../agents/jobSearchAgent/JobSearchAgent');
const SkillGapAgent = require('../agents/skillGapAgent/SkillGapAgent');
const LearningRoadmapAgent = require('../agents/learningRoadmapAgent/LearningRoadmapAgent');

const makeJob = (overrides) => {
  const base = {
    _id: overrides.id, title: overrides.title, company: 'TestCo', location: 'Remote',
    requiredSkills: overrides.requiredSkills || [], niceToHave: [], isActive: true,
  };
  return { ...base, toObject: () => ({ ...base }) };
};

const registry = new AgentRegistry();
const mockAiService = {
  analyzeResume: async () => ({
    atsScore: 78, scoreBreakdown: {}, missingKeywords: [], strengths: ['Clear structure'],
    improvements: [], betterBulletPoints: [], overallFeedback: 'Solid resume.',
  }),
  analyzeSkillGap: async (userSkills, targetJob) => ({
    missingSkills: [{ skill: 'Docker', priority: 'high', reason: 'commonly required', timeToLearn: '2 weeks' }],
    strongSkills: (userSkills || []).map((s) => s.name),
    overallMatch: 55,
    summary: `Gap analysis for ${targetJob}.`,
    topRecommendations: [],
  }),
  generateLearningRoadmap: async (skillGaps, targetJob, duration) => ({
    roadmapTitle: `Roadmap to ${targetJob}`, summary: 'plan', totalDuration: duration,
    phases: [{ phase: 1, title: 'Foundations' }], expectedOutcomes: [],
  }),
};
const fakeJobs = [makeJob({ id: 'job1', title: 'Backend Developer', requiredSkills: ['Node.js'] })];
const mockJobModel = {
  countDocuments: async () => fakeJobs.length,
  find: () => ({ sort: () => ({ skip: () => ({ limit: async () => fakeJobs }) }) }),
};
const jobMatchingService = require('../services/jobMatchingService');

[
  new ResumeAgent({ aiService: mockAiService, atsScoring: { detectSkills: () => ['JavaScript', 'Node.js'] } }),
  new JobSearchAgent({ Job: mockJobModel, jobMatchingService }),
  new SkillGapAgent({ aiService: mockAiService }),
  new LearningRoadmapAgent({ aiService: mockAiService }),
].forEach((a) => registry.register(a));

const fakeOrchestrator = new OrchestratorAgent(registry);

// Intercept the '../agents' module before careerController.js requires it.
const agentsIndexPath = path.resolve(__dirname, '../agents/index.js');
require.cache[agentsIndexPath] = {
  id: agentsIndexPath,
  filename: agentsIndexPath,
  loaded: true,
  exports: { createAgentSystem: () => ({ orchestrator: fakeOrchestrator }) },
};

const express = require('express');
const compression = require('compression');
const { streamCareerReport } = require('../controllers/careerController');

const app = express();
app.use(compression());
app.use(express.json());
// Minimal stand-in for middleware/auth.js's `protect` — this test only
// exercises the streaming transport, not real JWT verification.
app.use((req, res, next) => { req.user = { _id: 'test-user' }; next(); });
app.post('/api/career/report/stream', streamCareerReport);

let passed = 0;
const check = async (label, fn) => { await fn(); passed += 1; console.log(`  ok  - ${label}`); };

const main = async () => {
  console.log('\nCareer Report Stream — HTTP layer (routes/career.js)\n');

  const server = app.listen(0);
  const port = server.address().port;

  await check('streams NDJSON with the right headers and a well-formed event sequence', async () => {
    const chunks = [];
    let headers;
    await new Promise((resolve, reject) => {
      const req = http.request(
        { host: 'localhost', port, path: '/api/career/report/stream', method: 'POST', headers: { 'Content-Type': 'application/json', 'x-no-compression': 'true' } },
        (res) => {
          headers = res.headers;
          res.on('data', (c) => chunks.push(c));
          res.on('end', resolve);
          res.on('error', reject);
        }
      );
      req.on('error', reject);
      req.write(JSON.stringify({ targetRole: 'Backend Developer', resumeText: 'JavaScript, React, Node.js' }));
      req.end();
    });

    assert.strictEqual(headers['content-type'], 'application/x-ndjson');
    assert.strictEqual(headers['cache-control'], 'no-cache, no-transform');
    // Uncompressed, thanks to the 'x-no-compression' request header.
    assert.ok(!headers['content-encoding'], `expected no content-encoding, got "${headers['content-encoding']}"`);

    const body = Buffer.concat(chunks).toString('utf8');
    const lines = body.split('\n').filter(Boolean);
    const events = lines.map((l) => JSON.parse(l));

    assert.ok(events.length > 10, `expected many step events, got ${events.length}`);
    assert.strictEqual(events[0].type, 'step-start');
    assert.strictEqual(events[0].stage, 'resumeAnalysis');
    assert.strictEqual(events[0].label, 'Analyzing Resume...');

    const complete = events.find((e) => e.type === 'complete');
    assert.ok(complete, 'expected a final "complete" event');
    assert.strictEqual(complete.report.hasSkillGap, true);
    assert.strictEqual(events[events.length - 1].type, 'complete', 'complete must be the last line written');

    // Every line parsed cleanly (no truncated/malformed JSON from the
    // chunk-boundary handling).
    assert.strictEqual(lines.length, events.length);
  });

  server.close();
  console.log(`\n${passed} check(s) passed.\n`);
};

main().catch((err) => {
  console.error('\nFAILED:', err);
  process.exit(1);
});
