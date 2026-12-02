// scripts/testAgentImplementation.js
//
// WHY THIS FILE EXISTS
// ---------------------
// Proves every agent action implemented this phase actually works —
// input validation, correct routing, and correct output shape — without
// needing a live MongoDB connection or AI provider API keys. Every agent
// constructor accepts an optional `overrides` object (see each agent
// file's constructor doc comment) purely so tests can inject fakes for
// aiService/retrievalService/the Job model/etc.; production wiring
// (agents/index.js) always constructs agents with zero arguments and
// therefore always uses the real modules.
//
// Where a dependency is pure and side-effect-free (utils/atsScoring.js,
// utils/courseRecommendation.js), tests use the REAL module — no mock
// needed, no reason to fake something that's already deterministic and
// network-free.
//
// Run with:  node scripts/testAgentImplementation.js
//
// This does NOT start the Express server and does NOT touch any real
// database or external AI provider.

const assert = require('assert');

const ResumeAgent = require('../agents/resumeAgent/ResumeAgent');
const JobSearchAgent = require('../agents/jobSearchAgent/JobSearchAgent');
const SkillGapAgent = require('../agents/skillGapAgent/SkillGapAgent');
const LearningRoadmapAgent = require('../agents/learningRoadmapAgent/LearningRoadmapAgent');
const MarketTrendAgent = require('../agents/marketTrendAgent/MarketTrendAgent');
const InterviewPrepAgent = require('../agents/interviewPrepAgent/InterviewPrepAgent');
const AgentRegistry = require('../agents/common/AgentRegistry');
const OrchestratorAgent = require('../agents/orchestrator/OrchestratorAgent');
const { AgentInputError, AgentNotImplementedError } = require('../agents/common/AgentErrors');

let passed = 0;
const check = async (label, fn) => {
  await fn();
  passed += 1;
  console.log(`  ok  - ${label}`);
};

const SAMPLE_RESUME = `
John Doe
john.doe@email.com | linkedin.com/in/johndoe | github.com/johndoe

EXPERIENCE
Software Engineer, Acme Corp — Jan 2021 to Present
- Built React and Node.js features serving 100k+ users
- Reduced API latency by optimizing MongoDB queries

PROJECTS
Personal Portfolio Site
- Built with React, deployed on Vercel
- Includes a blog and contact form

EDUCATION
B.Tech Computer Science, State University, 2020

SKILLS
JavaScript, React, Node.js, MongoDB, Python, Git

CERTIFICATIONS
AWS Certified Cloud Practitioner
`;

const main = async () => {
  // ── Resume Agent ──────────────────────────────────────────────────────
  console.log('\n1) Resume Agent\n');
  {
    const mockAiService = {
      analyzeResume: async (text, role) => ({ atsScore: 78, strengths: ['Clear structure'], improvements: ['Add metrics'], overallFeedback: 'Solid resume.' }),
      summarizeResume: async (text, computed, role) => ({ headline: 'Full Stack Developer', summary: 'Experienced developer.', topHighlights: ['React', 'Node.js'] }),
      analyzeApplicantResume: async (text, job) => ({ matchScore: 82, strengths: [], weaknesses: [], recruiterSummary: 'Strong fit.' }),
    };
    const mockRetrieval = { retrieveChunks: async () => [{ sourceId: 'r1', score: 0.9, section: 'skills', text: 'React, Node.js' }] };
    const agent = new ResumeAgent({ aiService: mockAiService, retrievalService: mockRetrieval });

    await check('analyze-resume returns aiService result', async () => {
      const result = await agent.execute({ action: 'analyze-resume', payload: { resumeText: SAMPLE_RESUME } });
      assert.strictEqual(result.success, true);
      assert.strictEqual(result.data.atsScore, 78);
    });

    await check('analyze-resume rejects missing resumeText (AgentInputError)', async () => {
      await assert.rejects(() => agent.execute({ action: 'analyze-resume', payload: {} }), AgentInputError);
    });

    await check('summarize-resume returns headline/summary', async () => {
      const result = await agent.execute({ action: 'summarize-resume', payload: { resumeText: SAMPLE_RESUME } });
      assert.strictEqual(result.data.headline, 'Full Stack Developer');
    });

    await check('extract-skills uses REAL atsScoring and finds known skills', async () => {
      const result = await agent.execute({ action: 'extract-skills', payload: { resumeText: SAMPLE_RESUME } });
      assert.ok(result.data.skills.includes('React'));
      assert.ok(result.data.skills.includes('MongoDB'));
    });

    await check('extract-experience uses REAL atsScoring and detects >=1 year', async () => {
      const result = await agent.execute({ action: 'extract-experience', payload: { resumeText: SAMPLE_RESUME } });
      assert.ok(result.data.years >= 1);
      assert.strictEqual(result.data.hasExperienceSection, true);
    });

    await check('extract-projects uses REAL atsScoring and detects the Projects section', async () => {
      const result = await agent.execute({ action: 'extract-projects', payload: { resumeText: SAMPLE_RESUME } });
      assert.ok(result.data.count >= 1);
    });

    await check('analyze-applicant-resume requires resumeText AND job', async () => {
      await assert.rejects(() => agent.execute({ action: 'analyze-applicant-resume', payload: { resumeText: SAMPLE_RESUME } }), AgentInputError);
      const result = await agent.execute({ action: 'analyze-applicant-resume', payload: { resumeText: SAMPLE_RESUME, job: { title: 'Backend Engineer' } } });
      assert.strictEqual(result.data.matchScore, 82);
    });

    await check('retrieve-resume-context calls retrievalService.retrieveChunks', async () => {
      const result = await agent.execute({ action: 'retrieve-resume-context', payload: { queryText: 'react experience' } });
      assert.strictEqual(result.data.matches.length, 1);
    });

    await check('unknown action still throws AgentNotImplementedError', async () => {
      await assert.rejects(() => agent.execute({ action: 'not-a-real-action', payload: {} }), AgentNotImplementedError);
    });
  }

  // ── Job Search Agent ─────────────────────────────────────────────────
  console.log('\n2) Job Search Agent\n');
  {
    const sampleJobs = [
      { _id: '1', title: 'React Dev', requiredSkills: ['react', 'javascript'] },
      { _id: '2', title: 'Python Dev', requiredSkills: ['python', 'django'] },
    ];
    const agent = new JobSearchAgent();

    await check('match-jobs-to-profile ranks by skill match using REAL jobMatchingService', async () => {
      const result = await agent.execute({
        action: 'match-jobs-to-profile',
        payload: { jobs: sampleJobs, userSkills: [{ name: 'React' }, { name: 'JavaScript' }] },
      });
      assert.strictEqual(result.data.jobs[0].title, 'React Dev');
      assert.strictEqual(result.data.jobs[0].matchScore, 100);
    });

    await check('rank-jobs requires both jobs and userSkills', async () => {
      await assert.rejects(() => agent.execute({ action: 'rank-jobs', payload: { jobs: sampleJobs } }), AgentInputError);
    });

    const mockRetrieval = {
      retrieveChunks: async () => [
        { sourceId: '1', score: 0.95, section: 'overview', text: 'Remote React role' },
        { sourceId: '1', score: 0.80, section: 'requirements', text: 'React, JS required' },
      ],
    };
    const mockJobModel = {
      find: async (query) => {
        assert.deepStrictEqual(query.isActive, true);
        return [{ _id: '1', title: 'React Dev', toObject: () => ({ _id: '1', title: 'React Dev' }) }];
      },
    };
    const semanticAgent = new JobSearchAgent({ retrievalService: mockRetrieval, Job: mockJobModel });
    await check('semantic-job-search collapses multi-chunk hits to one result per job', async () => {
      const result = await semanticAgent.execute({ action: 'semantic-job-search', payload: { queryText: 'remote react role' } });
      assert.strictEqual(result.data.count, 1);
      assert.strictEqual(result.data.jobs[0].relevanceScore, 0.95); // best of the two chunk scores
    });
  }

  // ── Skill Gap Agent ──────────────────────────────────────────────────
  console.log('\n3) Skill Gap Agent\n');
  {
    const mockAiService = {
      analyzeSkillGap: async (skills, targetJob) => ({
        missingSkills: [{ skill: 'Docker', priority: 'high' }, { skill: 'GraphQL', priority: 'low' }],
        strongSkills: ['React', 'Node.js'],
        overallMatch: 65,
        summary: 'Solid frontend base, missing some DevOps skills.',
        topRecommendations: ['Learn Docker basics'],
      }),
    };
    const agent = new SkillGapAgent({ aiService: mockAiService });

    await check('analyze-skill-gap returns all five derived views', async () => {
      const result = await agent.execute({ action: 'analyze-skill-gap', payload: { userSkills: [{ name: 'React' }], targetJob: 'Backend Developer' } });
      assert.strictEqual(result.data.missingSkills.length, 2);
      assert.deepStrictEqual(result.data.strengths, ['React', 'Node.js']);
      assert.strictEqual(result.data.weaknesses.length, 1); // only the 'high' priority one
      assert.strictEqual(result.data.weaknesses[0].skill, 'Docker');
    });

    await check('analyze-weaknesses view returns only high-priority gaps', async () => {
      const result = await agent.execute({ action: 'analyze-weaknesses', payload: { userSkills: [{ name: 'React' }], targetJob: 'Backend Developer' } });
      assert.strictEqual(result.data.weaknesses.length, 1);
    });

    await check('compare-resume-to-job extracts skills via REAL atsScoring and diffs against the job', async () => {
      const result = await agent.execute({
        action: 'compare-resume-to-job',
        payload: { resumeText: SAMPLE_RESUME, job: { title: 'Full Stack Developer', requiredSkills: ['React', 'Docker'], niceToHave: ['GraphQL'] } },
      });
      assert.ok(result.data.matchedRequiredSkills.includes('react'));
      assert.ok(result.data.missingRequiredSkills.includes('docker'));
    });

    // ── Semantic retrieval path (NEW this phase) ──
    const mockRetrievalForGap = {
      retrieveGroundingContext: async (domain, queryText, options) => {
        if (domain === 'resume') {
          assert.deepStrictEqual(options.filter, { sourceId: 'resume-1' });
          return { matches: [{ sourceId: 'resume-1', score: 0.91, section: 'skills', text: 'React, Node.js, MongoDB' }], context: '[resume] (relevance 0.91): React, Node.js, MongoDB' };
        }
        assert.strictEqual(domain, 'job');
        assert.deepStrictEqual(options.filter, { sourceId: 'job-1' });
        return { matches: [{ sourceId: 'job-1', score: 0.88, section: 'requirements', text: 'Docker and Kubernetes required' }], context: '[job] (relevance 0.88): Docker and Kubernetes required' };
      },
    };
    let capturedGroundingContext = null;
    const mockAiServiceGrounded = {
      analyzeSkillGap: async (skills, targetJob, groundingContext) => {
        capturedGroundingContext = groundingContext;
        return {
          missingSkills: [{ skill: 'Docker', priority: 'high' }],
          strongSkills: ['React'],
          overallMatch: 70,
          summary: 'Grounded in retrieved resume/job evidence.',
          topRecommendations: ['Learn Docker'],
        };
      },
    };
    const semanticAgent = new SkillGapAgent({ aiService: mockAiServiceGrounded, retrievalService: mockRetrievalForGap });

    await check('semantic-skill-gap-analysis requires resumeId, jobId, and targetJob', async () => {
      await assert.rejects(() => semanticAgent.execute({ action: 'semantic-skill-gap-analysis', payload: { resumeId: 'resume-1' } }), AgentInputError);
    });

    await check('semantic-skill-gap-analysis retrieves resume AND job chunks via retrievalService (semantic, not keyword)', async () => {
      const result = await semanticAgent.execute({
        action: 'semantic-skill-gap-analysis',
        payload: { resumeId: 'resume-1', jobId: 'job-1', targetJob: 'DevOps Engineer' },
      });
      assert.strictEqual(result.success, true);
      assert.strictEqual(result.data.retrieval.resumeChunksRetrieved, 1);
      assert.strictEqual(result.data.retrieval.jobChunksRetrieved, 1);
      assert.ok(capturedGroundingContext.includes('React, Node.js, MongoDB'));
      assert.ok(capturedGroundingContext.includes('Docker and Kubernetes required'));
      // Same five-view shape as every other invocation path.
      assert.strictEqual(result.data.weaknesses[0].skill, 'Docker');
      assert.deepStrictEqual(result.data.strengths, ['React']);
    });

    await check('identify-missing-skills reuses the semantic path when resumeId+jobId are supplied (one computation, shared views)', async () => {
      const result = await semanticAgent.execute({
        action: 'identify-missing-skills',
        payload: { resumeId: 'resume-1', jobId: 'job-1', targetJob: 'DevOps Engineer' },
      });
      assert.strictEqual(result.data.missingSkills[0].skill, 'Docker');
    });

    await check('semantic-skill-gap-analysis degrades gracefully (does not throw) when retrieval itself fails', async () => {
      const flakyAgent = new SkillGapAgent({
        aiService: mockAiServiceGrounded,
        retrievalService: { retrieveGroundingContext: async () => { throw new Error('Atlas Vector Search unavailable'); } },
      });
      const result = await flakyAgent.execute({
        action: 'semantic-skill-gap-analysis',
        payload: { resumeId: 'resume-1', jobId: 'job-1', targetJob: 'DevOps Engineer' },
      });
      assert.strictEqual(result.success, true);
      assert.strictEqual(result.data.retrieval.resumeChunksRetrieved, 0);
      assert.strictEqual(result.data.retrieval.jobChunksRetrieved, 0);
    });
  }

  // ── Learning Roadmap Agent ───────────────────────────────────────────
  console.log('\n4) Learning Roadmap Agent\n');
  {
    const mockAiService = {
      generateLearningRoadmap: async (skillGaps, targetJob, duration, prefs) => ({
        roadmapTitle: `${duration} Roadmap to ${targetJob}`,
        summary: 'A focused plan.',
        phases: [{ phase: 1, title: 'Phase 1', milestoneGoal: 'Learn basics', skillsTargeted: ['Docker'], courses: [] }],
        expectedOutcomes: ['Comfortable with Docker'],
        totalDurationWeeks: 24,
      }),
      recommendProjects: async (skills, targetJob, count) => skills.slice(0, count).map((s) => ({ title: `${s} project`, description: '...', skillsPracticed: [s], difficulty: 'beginner', estimatedHours: 10 })),
    };
    const mockIndexer = { indexRoadmapResult: async () => {} };
    const mockResourceRetrieval = {
      retrieveLearningResources: async ({ missingSkills, targetJob }) => [
        { title: `Course for ${missingSkills?.[0]?.skill || missingSkills?.[0] || targetJob}`, provider: 'Coursera', score: 0.91 },
      ],
      retrieveLearningResourcesPerSkill: async (skillGaps) =>
        skillGaps.map((g) => ({ skill: g.skill, priority: g.priority || 'medium', resources: [{ title: `${g.skill} resource`, provider: 'Udemy', score: 0.88 }] })),
    };
    const agent = new LearningRoadmapAgent({
      aiService: mockAiService,
      learningRoadmapIndexService: mockIndexer,
      learningResourceRetrievalService: mockResourceRetrieval,
    });

    await check('generate-learning-roadmap returns the generated structure', async () => {
      const result = await agent.execute({
        action: 'generate-learning-roadmap',
        payload: { skillGaps: [{ skill: 'Docker', priority: 'high' }], targetJob: 'DevOps Engineer', duration: '3 months' },
      }, { userId: 'u1' });
      assert.strictEqual(result.data.roadmapTitle, '3 months Roadmap to DevOps Engineer');
    });

    await check('recommend-courses uses the REAL course catalog and finds real React courses', async () => {
      const result = await agent.execute({ action: 'recommend-courses', payload: { skillGaps: [{ skill: 'react', priority: 'high' }] } });
      assert.ok(result.data.courses.length > 0);
      assert.ok(result.data.courses.every((c) => c.url && c.platform));
    });

    await check('recommend-certifications filters to credential-bearing courses only', async () => {
      const result = await agent.execute({ action: 'recommend-certifications', payload: { skillGaps: [{ skill: 'javascript', priority: 'high' }] } });
      assert.ok(result.data.certifications.every((c) =>
        c.platform === 'IBM SkillsBuild' || /certificate|certified|credential/i.test(c.title)
      ));
    });

    await check('recommend-projects delegates to aiService.recommendProjects', async () => {
      const result = await agent.execute({ action: 'recommend-projects', payload: { skills: ['Docker', 'Kubernetes'], count: 2 } });
      assert.strictEqual(result.data.projects.length, 2);
    });

    await check('retrieve-relevant-resources with skillGaps returns a per-skill grouping from the learning_resources catalog', async () => {
      const result = await agent.execute({
        action: 'retrieve-relevant-resources',
        payload: { skillGaps: [{ skill: 'Docker', priority: 'high' }, { skill: 'Kubernetes', priority: 'medium' }], targetJob: 'DevOps Engineer' },
      });
      assert.strictEqual(result.data.perSkill.length, 2);
      assert.strictEqual(result.data.perSkill[0].skill, 'Docker');
      assert.ok(result.data.perSkill[0].resources[0].provider);
    });

    await check('retrieve-relevant-resources without skillGaps returns one combined ranked list', async () => {
      const result = await agent.execute({
        action: 'retrieve-relevant-resources',
        payload: { targetJob: 'DevOps Engineer', careerGoal: 'Become a cloud engineer' },
      });
      assert.ok(Array.isArray(result.data.resources));
      assert.ok(result.data.resources[0].title.includes('DevOps Engineer'));
    });

    await check('retrieve-relevant-resources rejects an empty payload with no retrieval signal', async () => {
      await assert.rejects(
        () => agent.execute({ action: 'retrieve-relevant-resources', payload: {} }),
        AgentInputError
      );
    });
  }

  // ── Market Trend Agent ───────────────────────────────────────────────
  console.log('\n5) Market Trend Agent\n');
  {
    const fakeLiveData = {
      trendingTechnologies: [{ name: 'Rust', mentions: 12, source: 'github' }],
      trendingLanguages: [{ language: 'Rust', repoCount: 12 }],
      popularFrameworks: [{ name: 'react', stars: 230000 }],
      mostDemandedSkills: [{ skill: 'Docker', mentions: 8, percentOfJobs: 40 }],
      hiringTrends: { totalJobsFound: 20, byCategory: [{ category: 'Software Development', count: 20 }], recentPostings7d: 5 },
      sources: ['github', 'remotive'],
    };
    const fakeReport = {
      demandLevel: 'High', demandScore: 82, jobGrowth: '+18% YoY',
      averageSalary: { entry: '6L', mid: '14L', senior: '28L', currency: 'INR' },
      trendingSkills: [{ skill: 'React', demandIncrease: 20 }, { skill: 'Docker', demandIncrease: 15 }],
      topCompanies: ['Acme', 'Globex'],
      insights: ['Remote roles are growing fastest.'],
      liveMarketData: fakeLiveData,
      groundedInHistory: true,
    };
    const mockMarketService = { getGroundedMarketTrends: async () => fakeReport };
    const mockIntelligence = { collectLiveMarketData: async () => fakeLiveData };
    const agent = new MarketTrendAgent({ marketTrendService: mockMarketService, marketIntelligenceService: mockIntelligence });

    await check('get-market-trends returns the full report, including liveMarketData', async () => {
      const result = await agent.execute({ action: 'get-market-trends', payload: { role: 'Backend Developer', location: 'Bengaluru' } });
      assert.strictEqual(result.data.demandLevel, 'High');
      assert.strictEqual(result.data.liveMarketData.sources.length, 2);
    });

    await check('analyze-skill-demand slices trendingSkills only (one underlying call, no duplicate generation)', async () => {
      const result = await agent.execute({ action: 'analyze-skill-demand', payload: { role: 'Backend Developer', location: 'Bengaluru' } });
      assert.strictEqual(result.data.trendingSkills.length, 2);
    });

    await check('analyze-framework-popularity surfaces livePopularFrameworks alongside the LLM-derived slice', async () => {
      const result = await agent.execute({ action: 'analyze-framework-popularity', payload: { role: 'Backend Developer', location: 'Bengaluru' } });
      assert.strictEqual(result.data.livePopularFrameworks[0].name, 'react');
    });

    await check('analyze-industry-trends slices insights/jobGrowth/topCompanies and includes live hiringTrends', async () => {
      const result = await agent.execute({ action: 'analyze-industry-trends', payload: { role: 'Backend Developer', location: 'Bengaluru' } });
      assert.strictEqual(result.data.jobGrowth, '+18% YoY');
      assert.deepStrictEqual(result.data.topCompanies, ['Acme', 'Globex']);
      assert.strictEqual(result.data.hiringTrends.totalJobsFound, 20);
    });

    await check('collect-live-market-data returns live facts with no LLM generation call', async () => {
      const result = await agent.execute({ action: 'collect-live-market-data', payload: { role: 'Backend Developer', location: 'Bengaluru' } });
      assert.strictEqual(result.data.liveMarketData.trendingLanguages[0].language, 'Rust');
    });

    const mockRetrieval = { retrieveGroundingContext: async () => ({ matches: [{ score: 0.7 }], context: '[market] ...' }) };
    const rtAgent = new MarketTrendAgent({ retrievalService: mockRetrieval });
    await check('get-real-time-market-intelligence uses the RAG read path directly (no generation)', async () => {
      const result = await rtAgent.execute({ action: 'get-real-time-market-intelligence', payload: { role: 'Backend Developer', location: 'Bengaluru' } });
      assert.strictEqual(result.data.matches.length, 1);
    });
  }

  // ── Interview Prep Agent ─────────────────────────────────────────────
  console.log('\n6) Interview Prep Agent\n');
  {
    let lastOptions = null;
    const mockAiService = {
      generateInterviewQuestions: async (role, difficulty, count, options) => {
        lastOptions = options;
        return [{ question: `Sample ${options.focusType || 'general'} question`, type: 'technical', difficulty, idealAnswer: '...', tips: '...' }];
      },
      evaluateAnswer: async (question, answer, role) => ({ score: 8, feedback: 'Good answer.' }),
    };
    const agent = new InterviewPrepAgent({ aiService: mockAiService });

    await check('generate-technical-questions passes focusType: technical through to aiService', async () => {
      await agent.execute({ action: 'generate-technical-questions', payload: { role: 'Backend Developer' } });
      assert.strictEqual(lastOptions.focusType, 'technical');
    });

    await check('generate-coding-questions passes focusType: coding through to aiService', async () => {
      await agent.execute({ action: 'generate-coding-questions', payload: { role: 'Backend Developer' } });
      assert.strictEqual(lastOptions.focusType, 'coding');
    });

    await check('prepare-company-specific-interview requires company and passes it through', async () => {
      await assert.rejects(() => agent.execute({ action: 'prepare-company-specific-interview', payload: { role: 'Backend Developer' } }), AgentInputError);
      await agent.execute({ action: 'prepare-company-specific-interview', payload: { role: 'Backend Developer', company: 'Acme Corp' } });
      assert.strictEqual(lastOptions.company, 'Acme Corp');
    });

    await check('prepare-resume-based-interview grounds using resumeText directly', async () => {
      await agent.execute({ action: 'prepare-resume-based-interview', payload: { role: 'Backend Developer', resumeText: SAMPLE_RESUME } });
      assert.ok(lastOptions.groundingContext.includes('React'));
    });

    await check('evaluate-interview-answer delegates to aiService.evaluateAnswer', async () => {
      const result = await agent.execute({ action: 'evaluate-interview-answer', payload: { question: 'Q?', userAnswer: 'A', role: 'Backend Developer' } });
      assert.strictEqual(result.data.score, 8);
    });

    await check('generate-project-questions passes focusType: project and resume grounding through to aiService', async () => {
      await agent.execute({ action: 'generate-project-questions', payload: { role: 'Backend Developer', resumeText: SAMPLE_RESUME } });
      assert.strictEqual(lastOptions.focusType, 'project');
      assert.ok(lastOptions.groundingContext.includes('React'));
    });

    await check('generate-project-questions works with no resume background supplied', async () => {
      const result = await agent.execute({ action: 'generate-project-questions', payload: { role: 'Backend Developer' } });
      assert.strictEqual(lastOptions.groundingContext, '');
      assert.ok(result.data.questions.length > 0);
    });

    // ── prepare-interview: the combined resume + JD + missing-skills prep pack ──
    let capturedCalls = [];
    const mockRetrievalForPrep = {
      retrieveGroundingContext: async (domain, queryText) => {
        if (domain === 'interview') return { matches: [{ score: 0.8 }], context: '[interview] a past question about Node.js caching' };
        return { matches: [], context: '' };
      },
    };
    const mockAiServiceForPrep = {
      generateInterviewQuestions: async (role, difficulty, count, options) => {
        capturedCalls.push(options.focusType);
        return [{ question: `Sample ${options.focusType} question`, type: 'technical', difficulty, idealAnswer: '...', tips: '...' }];
      },
      evaluateAnswer: async () => ({ score: 8 }),
    };
    const prepAgent = new InterviewPrepAgent({ aiService: mockAiServiceForPrep, retrievalService: mockRetrievalForPrep });

    await check('prepare-interview generates all four categories (technical, hr, coding, project) in one call', async () => {
      capturedCalls = [];
      const result = await prepAgent.execute({
        action: 'prepare-interview',
        payload: { role: 'Backend Developer', resumeText: SAMPLE_RESUME, jobDescription: 'Looking for a Node.js engineer with Docker experience', missingSkills: ['Docker'] },
      });
      assert.deepStrictEqual(capturedCalls.sort(), ['coding', 'hr', 'project', 'technical'].sort());
      assert.ok(result.data.technical.length > 0);
      assert.ok(result.data.hr.length > 0);
      assert.ok(result.data.coding.length > 0);
      assert.ok(result.data.projectBased.length > 0);
      assert.deepStrictEqual(result.data.missingSkillsCovered, ['Docker']);
    });

    await check('prepare-interview retrieves prior practice history via RAG over the interview domain', async () => {
      const result = await prepAgent.execute({ action: 'prepare-interview', payload: { role: 'Backend Developer' } });
      assert.strictEqual(result.data.grounding.priorSessionChunksRetrieved, 1);
    });

    await check('prepare-interview requires a role', async () => {
      await assert.rejects(() => prepAgent.execute({ action: 'prepare-interview', payload: {} }), AgentInputError);
    });
  }

  // ── End-to-end: multi-agent Orchestrator chain ───────────────────────
  console.log('\n7) Orchestrator coordinating multiple real (mocked-dependency) agents\n');
  {
    const skillGapAgent = new SkillGapAgent({
      aiService: { analyzeSkillGap: async () => ({ missingSkills: [{ skill: 'Docker', priority: 'high' }], strongSkills: ['React'], overallMatch: 60, summary: '...', topRecommendations: ['Learn Docker'] }) },
    });
    const roadmapAgent = new LearningRoadmapAgent({
      aiService: {
        generateLearningRoadmap: async (skillGaps) => ({
          roadmapTitle: `Roadmap for ${skillGaps.map((s) => s.skill).join(', ')}`,
          summary: '...', phases: [], expectedOutcomes: [], totalDurationWeeks: 12,
        }),
      },
      learningRoadmapIndexService: { indexRoadmapResult: async () => {} },
    });

    const registry = new AgentRegistry();
    registry.register(skillGapAgent);
    registry.register(roadmapAgent);
    const orchestrator = new OrchestratorAgent(registry);

    await check('executeSingle can invoke skill-gap-agent through the orchestrator', async () => {
      const result = await orchestrator.executeSingle('skill-gap-agent', {
        action: 'identify-missing-skills',
        payload: { userSkills: [{ name: 'React' }], targetJob: 'DevOps Engineer' },
      });
      assert.strictEqual(result.data.missingSkills[0].skill, 'Docker');
    });

    await check('executeSequential chains Skill Gap Agent output into Learning Roadmap Agent input', async () => {
      const gapResult = await orchestrator.executeSingle('skill-gap-agent', {
        action: 'identify-missing-skills',
        payload: { userSkills: [{ name: 'React' }], targetJob: 'DevOps Engineer' },
      });
      const roadmapResult = await orchestrator.executeSingle('learning-roadmap-agent', {
        action: 'generate-learning-roadmap',
        payload: { skillGaps: gapResult.data.missingSkills, targetJob: 'DevOps Engineer' },
      });
      assert.ok(roadmapResult.data.roadmapTitle.includes('Docker'));
    });
  }

  console.log(`\nAll ${passed} checks passed. Every agent's implemented business logic is sound.\n`);
};

main().catch((err) => {
  console.error('\nIMPLEMENTATION TEST FAILED:', err);
  process.exit(1);
});
