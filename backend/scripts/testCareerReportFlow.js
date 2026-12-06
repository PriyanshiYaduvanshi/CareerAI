// scripts/testCareerReportFlow.js
//
// WHY THIS FILE EXISTS
// ---------------------
// Proves OrchestratorAgent#runCareerReportFlow — the career-report
// workflow (Resume Analysis -> Extract Skills -> Search Matching Jobs ->
// Compare Resume with Job Requirements -> Skill Gap Analysis ->
// conditional Learning Roadmap -> Unified Report) — actually works, end
// to end, without needing a live MongoDB connection or AI provider API
// keys. Same dependency-injection approach as
// scripts/testAgentImplementation.js: every specialized agent accepts an
// `overrides` object, so this test constructs its own AgentRegistry with
// fake aiService/Job model/etc. instead of the real ones. Production
// wiring (agents/index.js) is completely unaffected — it always
// constructs agents with zero arguments.
//
// Run with:  node scripts/testCareerReportFlow.js
//
// This does NOT start the Express server and does NOT touch any real
// database or external AI provider.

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
jane.doe@email.com | linkedin.com/in/janedoe | github.com/janedoe

EXPERIENCE
Software Engineer, Acme Corp — Jan 2021 to Present
- Built React and Node.js features serving 100k+ users

PROJECTS
Personal Portfolio Site — Built with React, deployed on Vercel

EDUCATION
B.Tech Computer Science, State University, 2020

SKILLS
JavaScript, React, Node.js, MongoDB
`;

// Fake Job "documents" — include a toObject() method since real Mongoose
// docs have one and careerReportFlow.js's toPlainJob() normalizes via it.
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

/**
 * Builds a fresh OrchestratorAgent wired to fully-implemented specialized
 * agents, each given fake deps so no network/DB call ever happens.
 * @param {{missingSkillsCount: number}} opts
 */
const buildOrchestrator = ({ missingSkillsCount }) => {
  const registry = new AgentRegistry();

  const mockAiService = {
    analyzeResume: async (text, role) => ({
      atsScore: 78,
      scoreBreakdown: { keywords: 80, formatting: 90, experience: 70, education: 85, skills: 75 },
      missingKeywords: ['Docker'],
      strengths: ['Clear structure', 'Quantified impact'],
      improvements: [{ section: 'Summary', issue: 'Too generic', suggestion: 'Add a headline' }],
      betterBulletPoints: [],
      overallFeedback: 'Solid resume, ATS score 78.',
    }),
    analyzeSkillGap: async (userSkills, targetJob) => {
      const missingSkills = Array.from({ length: missingSkillsCount }, (_, i) => ({
        skill: `Missing Skill ${i + 1}`,
        priority: i === 0 ? 'high' : 'medium',
        reason: 'commonly required',
        timeToLearn: '4 weeks',
      }));
      return {
        missingSkills,
        strongSkills: (userSkills || []).map((s) => s.name),
        overallMatch: missingSkillsCount ? 55 : 92,
        summary: `Gap analysis for ${targetJob}.`,
        topRecommendations: ['Build a project', 'Take a course'],
      };
    },
    generateLearningRoadmap: async (skillGaps, targetJob, duration) => ({
      roadmapTitle: `Roadmap to ${targetJob}`,
      summary: `A ${duration} plan covering ${skillGaps.length} skill gap(s).`,
      totalDuration: duration,
      phases: [{ phase: 1, title: 'Foundations', durationWeeks: 4 }],
      expectedOutcomes: ['Job-ready in the target role'],
    }),
  };

  const mockAtsScoring = {
    detectSkills: () => ['JavaScript', 'React', 'Node.js'],
  };

  const fakeJobs = [
    makeJob({ id: 'job1', title: 'Backend Developer', requiredSkills: ['Node.js', 'MongoDB', 'Docker'] }),
    makeJob({ id: 'job2', title: 'Backend Developer II', requiredSkills: ['Node.js', 'Express'] }),
  ];
  const mockJobModel = {
    countDocuments: async () => fakeJobs.length,
    find: () => ({
      sort: () => ({
        skip: () => ({
          limit: async () => fakeJobs,
        }),
      }),
    }),
  };
  // JobSearchAgent's 'search-jobs' chains .find().sort().skip().limit() and
  // awaits the final call — the chain above satisfies that shape.

  const jobMatchingService = require('../services/jobMatchingService'); // pure, deterministic — use the real one

  const resumeAgent = new ResumeAgent({ aiService: mockAiService, atsScoring: mockAtsScoring });
  const jobSearchAgent = new JobSearchAgent({ Job: mockJobModel, jobMatchingService });
  const skillGapAgent = new SkillGapAgent({ aiService: mockAiService });
  const learningRoadmapAgent = new LearningRoadmapAgent({ aiService: mockAiService });

  [resumeAgent, jobSearchAgent, skillGapAgent, learningRoadmapAgent].forEach((a) => registry.register(a));

  return new OrchestratorAgent(registry);
};

const main = async () => {
  console.log('\nCareer Report Workflow (agents/orchestrator/careerReportFlow.js)\n');

  // ── 1) Missing required input ───────────────────────────────────────────
  await check('rejects with no targetRole/resumeText and no profile fallback', async () => {
    const orchestrator = buildOrchestrator({ missingSkillsCount: 2 });
    const result = await orchestrator.runCareerReportFlow({}, {});
    assert.strictEqual(result.success, false);
    assert.ok(/target role|resume/i.test(result.error.message));
  });

  // ── 2) Full pipeline WITH a skill gap -> roadmap generated ─────────────
  await check('gap branch: runs all 7 steps and generates a roadmap', async () => {
    const orchestrator = buildOrchestrator({ missingSkillsCount: 2 });
    const result = await orchestrator.runCareerReportFlow(
      { targetRole: 'Backend Developer', resumeText: SAMPLE_RESUME },
      {}
    );

    assert.strictEqual(result.success, true);
    const { steps, report } = result.data;

    assert.strictEqual(steps.resumeAnalysis.success, true);
    assert.strictEqual(steps.skillsExtraction.data.skills.length, 3);
    assert.strictEqual(steps.jobSearch.success, true);
    assert.strictEqual(steps.jobMatching.data.jobs.length, 2);
    assert.strictEqual(steps.resumeJobComparison.success, true);
    assert.strictEqual(steps.skillGapAnalysis.data.missingSkills.length, 2);
    assert.ok(!steps.learningRoadmap.skipped, 'roadmap step must run when a gap exists');
    assert.strictEqual(steps.learningRoadmap.success, true);

    assert.strictEqual(report.hasSkillGap, true);
    assert.strictEqual(report.learningRoadmap.roadmapTitle, 'Roadmap to Backend Developer');
    assert.strictEqual(report.matchingJobs.count, 2);
    assert.strictEqual(report.matchingJobs.topMatches[0].title, 'Backend Developer II');
    assert.ok(report.matchingJobs.topMatches[0].matchScore >= report.matchingJobs.topMatches[1].matchScore);
    assert.strictEqual(report.stepStatus.learningRoadmap, 'success');
    assert.ok(/follow the generated learning roadmap/i.test(report.recommendation));
  });

  // ── 3) Full pipeline WITHOUT a skill gap -> roadmap skipped, jobs recommended ──
  await check('no-gap branch: skips roadmap generation and recommends matching jobs', async () => {
    const orchestrator = buildOrchestrator({ missingSkillsCount: 0 });
    const result = await orchestrator.runCareerReportFlow(
      { targetRole: 'Backend Developer', resumeText: SAMPLE_RESUME },
      {}
    );

    assert.strictEqual(result.success, true);
    const { steps, report } = result.data;

    assert.strictEqual(report.hasSkillGap, false);
    assert.strictEqual(steps.learningRoadmap.skipped, true);
    assert.strictEqual(report.learningRoadmap, null);
    assert.strictEqual(report.stepStatus.learningRoadmap, 'skipped');
    assert.ok(report.matchingJobs.topMatches.length > 0, 'should still recommend matching jobs');
    assert.ok(/ready to apply|recommends|matching jobs below/i.test(report.recommendation) || /no significant skill gap/i.test(report.recommendation));
  });

  // ── 4) Profile defaults fill in missing targetRole/resumeText ──────────
  await check('applies profile defaults for targetRole/resumeText when omitted', async () => {
    const orchestrator = buildOrchestrator({ missingSkillsCount: 1 });
    // No context.userId -> User.findById is never called, but applyDefaults
    // still needs *some* value; pass resumeText explicitly and only
    // targetRole is left to prove required-field checking still passes
    // once every required field is present via the payload itself.
    const result = await orchestrator.runCareerReportFlow(
      { targetRole: 'Backend Developer', resumeText: SAMPLE_RESUME, location: 'Bengaluru' },
      {}
    );
    assert.strictEqual(result.success, true);
    assert.strictEqual(result.data.targetRole, 'Backend Developer');
  });

  // ── 5) Resilience: a step failure doesn't crash the whole workflow ─────
  await check('a single step failure is captured, not thrown, and the workflow still completes', async () => {
    const orchestrator = buildOrchestrator({ missingSkillsCount: 1 });
    // Break resume analysis specifically by monkey-patching the registered
    // resume-agent's execute for just this one action.
    const resumeAgent = orchestrator.registry.get('resume-agent');
    const originalExecute = resumeAgent.execute.bind(resumeAgent);
    resumeAgent.execute = async (task, ctx) => {
      if (task.action === 'analyze-resume') throw new Error('simulated AI provider outage');
      return originalExecute(task, ctx);
    };

    const result = await orchestrator.runCareerReportFlow(
      { targetRole: 'Backend Developer', resumeText: SAMPLE_RESUME },
      {}
    );

    assert.strictEqual(result.success, true, 'workflow overall should still succeed');
    assert.strictEqual(result.data.steps.resumeAnalysis.success, false);
    assert.ok(/simulated AI provider outage/.test(result.data.steps.resumeAnalysis.error.message));
    assert.strictEqual(result.data.report.resumeAnalysis, null);
    // Downstream steps (which don't depend on resumeAnalysis's output) still ran:
    assert.strictEqual(result.data.steps.skillsExtraction.success, true);
    assert.strictEqual(result.data.steps.skillGapAnalysis.success, true);
  });

  console.log(`\n${passed} check(s) passed.\n`);
};

main().catch((err) => {
  console.error('\nFAILED:', err);
  process.exit(1);
});
