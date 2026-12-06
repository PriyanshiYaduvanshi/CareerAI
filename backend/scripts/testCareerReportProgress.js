// scripts/testCareerReportProgress.js
//
// Proves the NEW `onStep` progress-callback plumbing added to
// agents/orchestrator/careerReportFlow.js#runCareerReportSteps (and
// threaded through OrchestratorAgent#runCareerReportFlow) emits exactly
// the real-time event sequence the chatbot's streaming integration
// depends on (controllers/careerController.js#streamCareerReport ->
// components/common/ChatbotWorkflowStep.js) — WITHOUT touching any real
// business logic. Same fake-agent dependency-injection approach as
// scripts/testCareerReportFlow.js.
//
// Run with:  node scripts/testCareerReportProgress.js

const assert = require('assert');

const AgentRegistry = require('../agents/common/AgentRegistry');
const OrchestratorAgent = require('../agents/orchestrator/OrchestratorAgent');
const ResumeAgent = require('../agents/resumeAgent/ResumeAgent');
const JobSearchAgent = require('../agents/jobSearchAgent/JobSearchAgent');
const SkillGapAgent = require('../agents/skillGapAgent/SkillGapAgent');
const LearningRoadmapAgent = require('../agents/learningRoadmapAgent/LearningRoadmapAgent');

let passed = 0;
const check = async (label, fn) => {
  await fn();
  passed += 1;
  console.log(`  ok  - ${label}`);
};

const SAMPLE_RESUME = `
Jane Doe
SKILLS
JavaScript, React, Node.js, MongoDB
`;

const makeJob = (overrides) => {
  const base = {
    _id: overrides.id,
    title: overrides.title,
    company: overrides.company || 'TestCo',
    location: overrides.location || 'Remote',
    requiredSkills: overrides.requiredSkills || [],
    niceToHave: overrides.niceToHave || [],
    isActive: true,
  };
  return { ...base, toObject: () => ({ ...base }) };
};

const buildOrchestrator = ({ missingSkillsCount }) => {
  const registry = new AgentRegistry();

  const mockAiService = {
    analyzeResume: async () => ({
      atsScore: 78,
      scoreBreakdown: { keywords: 80, formatting: 90, experience: 70, education: 85, skills: 75 },
      missingKeywords: [],
      strengths: ['Clear structure'],
      improvements: [],
      betterBulletPoints: [],
      overallFeedback: 'Solid resume, ATS score 78.',
    }),
    analyzeSkillGap: async (userSkills, targetJob) => {
      const missingSkills = Array.from({ length: missingSkillsCount }, (_, i) => ({
        skill: `Missing Skill ${i + 1}`,
        priority: 'high',
        reason: 'commonly required',
        timeToLearn: '4 weeks',
      }));
      return {
        missingSkills,
        strongSkills: (userSkills || []).map((s) => s.name),
        overallMatch: missingSkillsCount ? 55 : 92,
        summary: `Gap analysis for ${targetJob}.`,
        topRecommendations: [],
      };
    },
    generateLearningRoadmap: async (skillGaps, targetJob, duration) => ({
      roadmapTitle: `Roadmap to ${targetJob}`,
      summary: `A ${duration} plan.`,
      totalDuration: duration,
      phases: [{ phase: 1, title: 'Foundations', durationWeeks: 4 }],
      expectedOutcomes: ['Job-ready'],
    }),
  };

  const mockAtsScoring = { detectSkills: () => ['JavaScript', 'React', 'Node.js'] };

  const fakeJobs = [makeJob({ id: 'job1', title: 'Backend Developer', requiredSkills: ['Node.js'] })];
  const mockJobModel = {
    countDocuments: async () => fakeJobs.length,
    find: () => ({ sort: () => ({ skip: () => ({ limit: async () => fakeJobs }) }) }),
  };

  const jobMatchingService = require('../services/jobMatchingService');

  const resumeAgent = new ResumeAgent({ aiService: mockAiService, atsScoring: mockAtsScoring });
  const jobSearchAgent = new JobSearchAgent({ Job: mockJobModel, jobMatchingService });
  const skillGapAgent = new SkillGapAgent({ aiService: mockAiService });
  const learningRoadmapAgent = new LearningRoadmapAgent({ aiService: mockAiService });

  [resumeAgent, jobSearchAgent, skillGapAgent, learningRoadmapAgent].forEach((a) => registry.register(a));
  return new OrchestratorAgent(registry);
};

// Exactly the labels careerReportFlow.js's STAGE_LABELS defines, in the
// exact order the prompt's required progress list specifies.
const EXPECTED_LABEL_SEQUENCE_WITH_ROADMAP = [
  'Analyzing Resume...', 'Display Resume Summary',
  'Extracting Skills...', 'Display Extracted Skills',
  'Searching Matching Jobs...', 'Display Matching Jobs and Match Scores',
  'Comparing Resume with Job Requirements...', 'Display Matching Skills and Missing Skills',
  'Analyzing Skill Gap...', 'Display Readiness Score and Missing Skills',
  'Generating Learning Roadmap...', 'Display Learning Roadmap',
  'Generating Unified Career Report...', 'Display Final Career Report',
];

const main = async () => {
  console.log('\nCareer Report Progress Events (onStep callback)\n');

  await check('emits the full start/done label sequence in order when a skill gap exists', async () => {
    const orchestrator = buildOrchestrator({ missingSkillsCount: 2 });
    const events = [];
    const result = await orchestrator.runCareerReportFlow(
      { targetRole: 'Backend Developer', resumeText: SAMPLE_RESUME },
      {},
      (event) => events.push(event)
    );

    assert.strictEqual(result.success, true);
    assert.deepStrictEqual(events.map((e) => e.label), EXPECTED_LABEL_SEQUENCE_WITH_ROADMAP);
    assert.deepStrictEqual(events.map((e) => e.phase), [
      'start', 'done', 'start', 'done', 'start', 'done', 'start', 'done', 'start', 'done', 'start', 'done', 'start', 'done',
    ]);
    // No 'skipped' phase anywhere when a gap exists.
    assert.ok(!events.some((e) => e.phase === 'skipped'));

    // Each 'done' event's data lines up with the stage it belongs to.
    const doneByStage = Object.fromEntries(events.filter((e) => e.phase === 'done').map((e) => [e.stage, e]));
    assert.strictEqual(doneByStage.resumeAnalysis.data.atsScore, 78);
    assert.deepStrictEqual(doneByStage.skillsExtraction.data.skills, ['JavaScript', 'React', 'Node.js']);
    assert.strictEqual(doneByStage.jobMatching.data.count, 1);
    assert.strictEqual(doneByStage.skillGapAnalysis.data.missingSkills.length, 2);
    assert.strictEqual(doneByStage.learningRoadmap.data.roadmapTitle, 'Roadmap to Backend Developer');
    assert.strictEqual(doneByStage.finalReport.data.hasSkillGap, true);
  });

  await check('skips the roadmap step (phase "skipped") and continues straight to the final report when there is no gap', async () => {
    const orchestrator = buildOrchestrator({ missingSkillsCount: 0 });
    const events = [];
    const result = await orchestrator.runCareerReportFlow(
      { targetRole: 'Backend Developer', resumeText: SAMPLE_RESUME },
      {},
      (event) => events.push(event)
    );

    assert.strictEqual(result.success, true);

    const roadmapEvents = events.filter((e) => e.stage === 'learningRoadmap');
    assert.strictEqual(roadmapEvents.length, 2, 'expects a start event and a skipped event, nothing else');
    assert.strictEqual(roadmapEvents[0].phase, 'start');
    assert.strictEqual(roadmapEvents[1].phase, 'skipped');
    assert.ok(/no skill gap detected/i.test(roadmapEvents[1].reason));

    // The workflow must NOT stop after the skip — finalReport still runs.
    const finalReportEvents = events.filter((e) => e.stage === 'finalReport');
    assert.strictEqual(finalReportEvents.length, 2);
    assert.strictEqual(finalReportEvents[1].phase, 'done');
    assert.strictEqual(finalReportEvents[1].data.hasSkillGap, false);

    // And it must be the very last event emitted.
    assert.strictEqual(events[events.length - 1].stage, 'finalReport');
    assert.strictEqual(events[events.length - 1].phase, 'done');
  });

  await check('omitting onStep entirely (the non-streaming /report route) still works exactly as before', async () => {
    const orchestrator = buildOrchestrator({ missingSkillsCount: 1 });
    const result = await orchestrator.runCareerReportFlow(
      { targetRole: 'Backend Developer', resumeText: SAMPLE_RESUME },
      {}
      // no onStep argument at all
    );
    assert.strictEqual(result.success, true);
    assert.strictEqual(result.data.report.targetRole, 'Backend Developer');
  });

  console.log(`\n${passed} check(s) passed.\n`);
};

main().catch((err) => {
  console.error('\nFAILED:', err);
  process.exit(1);
});
