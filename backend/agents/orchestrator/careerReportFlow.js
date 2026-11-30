// agents/orchestrator/careerReportFlow.js
//
// WHY THIS FILE EXISTS
// ---------------------
// Implements the "Orchestrator workflow" requested as the platform's
// central execution layer:
//
//   Target Role -> Resume Analysis -> Extract Skills -> Search Matching
//   Jobs -> Compare Resume with Job Requirements -> Skill Gap Analysis ->
//   Generate Learning Roadmap (only if a gap exists) -> Generate Unified
//   Career Report
//
// Every step below is a thin dispatch to an EXISTING, already-implemented
// specialized agent action (see agents/README.md's action tables) via the
// `executeSingle` primitive the Orchestrator already exposes — nothing
// here re-implements resume scoring, skill extraction, job matching,
// skill-gap analysis, or roadmap generation. This file only owns:
//   1. The sequencing and per-step payload wiring (a later step's input
//      built from an earlier step's REAL output, same pattern as
//      agents/orchestrator/flows.js's 'skill-gap-to-roadmap' chain).
//   2. The one piece of conditional branching the brief asks for
//      (skip the roadmap step when no skill gap was found).
//   3. A pure, synchronous aggregation of everything already computed
//      into one "unified career report" object — no additional AI call,
//      matching the "one computation, many views" pattern
//      agents/skillGapAgent/SkillGapAgent.js and
//      agents/marketTrendAgent/MarketTrendAgent.js already establish.
//
// Resilient by design: a single step's failure is logged and recorded
// (never thrown), and every later step defends against missing prior
// data with a safe fallback — so a partial upstream failure (e.g. no
// active jobs to match against) still yields a complete, useful report
// instead of aborting the whole workflow. This mirrors the
// graceful-degradation philosophy OrchestratorAgent.execute() already
// applies to the chatbot path.

const { dedupeStrings } = require('./responseAggregator');

const CAREER_REPORT_REQUIRED_FIELDS = ['targetRole', 'resumeText'];

const CAREER_REPORT_PROFILE_DEFAULTS = {
  targetRole: 'targetJob',
  resumeText: 'resumeText',
  location: 'location',
};

/** Mongoose documents don't spread cleanly (jobMatchingService.rankJobsBySkillMatch
 *  does `{ ...job, matchScore }`) — normalize to plain objects once, here,
 *  rather than inside the (unchanged) agent code. */
const toPlainJob = (job) => (job && typeof job.toObject === 'function' ? job.toObject() : job);

/**
 * Runs one workflow step via the Orchestrator's existing dispatch
 * primitive, never throwing — failures are logged and recorded as a
 * failed AgentResult so the workflow can continue past them.
 *
 * @param {Object} ctx
 * @param {Function} ctx.executeSingle - bound OrchestratorAgent#executeSingle
 * @param {Object} ctx.logger
 * @param {Object} ctx.steps - accumulator object, mutated in place: stepKey -> AgentResult|{skipped:true,reason}
 * @param {string} stepKey
 * @param {string} agentName
 * @param {string} action
 * @param {Function} buildPayload - () => payload object
 * @param {{skip?: {condition: boolean, reason: string}}} [options]
 */
const runStep = async ({ executeSingle, logger, steps }, stepKey, agentName, action, buildPayload, options = {}) => {
  if (options.skip && options.skip.condition) {
    steps[stepKey] = { skipped: true, agentName, action, reason: options.skip.reason };
    logger.info(`career-report: step "${stepKey}" skipped (${options.skip.reason})`);
    return null;
  }

  try {
    const result = await executeSingle(agentName, { action, payload: buildPayload() });
    steps[stepKey] = result;
    logger.info(`career-report: step "${stepKey}" completed -> ${agentName}.${action}`);
    return result;
  } catch (err) {
    logger.error(`career-report: step "${stepKey}" failed -> ${agentName}.${action}: ${err.message}`);
    steps[stepKey] = {
      success: false,
      agentName,
      action,
      data: null,
      error: { message: err.message, name: err.name },
      meta: { durationMs: 0, timestamp: new Date().toISOString() },
    };
    return null;
  }
};

// Display metadata for the chatbot's real-time progress UI (components/
// common/Chatbot.js). Deliberately kept OUT of runStep's actual control
// flow — `onStep` below is only ever a notification, never consulted by
// anything that decides which agent gets called or what payload it
// receives, so it cannot change the workflow's behavior or output, only
// what gets narrated about it while it runs.
const STAGE_LABELS = {
  resumeAnalysis: { running: 'Analyzing Resume...', done: 'Display Resume Summary' },
  skillsExtraction: { running: 'Extracting Skills...', done: 'Display Extracted Skills' },
  jobMatching: { running: 'Searching Matching Jobs...', done: 'Display Matching Jobs and Match Scores' },
  resumeJobComparison: {
    running: 'Comparing Resume with Job Requirements...',
    done: 'Display Matching Skills and Missing Skills',
  },
  skillGapAnalysis: { running: 'Analyzing Skill Gap...', done: 'Display Readiness Score and Missing Skills' },
  learningRoadmap: { running: 'Generating Learning Roadmap...', done: 'Display Learning Roadmap' },
  finalReport: { running: 'Generating Unified Career Report...', done: 'Display Final Career Report' },
};

/** No-op default so callers that don't care about progress (e.g. the existing test script) need no changes. */
const noopOnStep = () => {};

/**
 * Executes the full sequential workflow. Never rejects — every failure
 * mode is captured per-step so the caller always gets a `steps` map plus
 * a best-effort unified `report`.
 *
 * @param {{executeSingle: Function, payload: {targetRole: string, resumeText: string, location?: string, duration?: string}, logger: Object, onStep?: Function}} args
 *   `onStep`, if provided, is called with `{phase: 'start'|'done'|'skipped', stage, label, status?, data?, reason?}`
 *   at each display stage boundary — purely for real-time chatbot progress narration (see STAGE_LABELS above);
 *   it never influences which agents run or what they're called with.
 * @returns {Promise<{steps: Object, report: Object}>}
 */
const runCareerReportSteps = async ({ executeSingle, payload, logger, onStep = noopOnStep }) => {
  const steps = {};
  const runCtx = { executeSingle, logger, steps };

  // ---------------------------------------------------------------------
  // PARALLELIZATION NOTE
  // ---------------------------------------------------------------------
  // The workflow's *narration* to the chatbot (the onStep 'start'/'done'
  // events below, in STAGE_LABELS order) is kept byte-for-byte identical to
  // before -- the chatbot UI still sees exactly the same stage order and
  // content, so its existing step-by-step behavior is unchanged. What
  // changed is WHEN the underlying agent dispatch for each stage actually
  // starts: several stages don't truly depend on each other and are now
  // kicked off together instead of one at a time, so the wall-clock time
  // to reach 'done' for later stages drops, without moving anything in the
  // visible sequence.
  //
  // True dependency graph (from what each step's buildPayload actually reads):
  //   resumeAnalysis      <- resumeText, targetRole                    (independent)
  //   skillsExtraction    <- resumeText                                (independent)
  //   jobSearch           <- targetRole, location                      (independent)
  //   rank-jobs           <- jobSearch's jobs, skillsExtraction's userSkills
  //   skillGapAnalysis    <- skillsExtraction's userSkills, targetRole (NOT the jobs chain)
  //   resumeJobComparison <- rank-jobs' topJob
  //   learningRoadmap     <- skillGapAnalysis' missingSkills
  //   finalReport         <- everything above (pure aggregation, no AI call)
  //
  // So: {resumeAnalysis, skillsExtraction, jobSearch} start together; once
  // skillsExtraction resolves, {rank-jobs (+ its resumeJobComparison
  // follow-up), skillGapAnalysis} run as two independent concurrent
  // branches instead of one long chain.

  // Kick off every step whose inputs come straight from the caller's
  // payload, all at once.
  const resumeAnalysisPromise = runStep(runCtx, 'resumeAnalysis', 'resume-agent', 'analyze-resume', () => ({
    resumeText: payload.resumeText,
    targetRole: payload.targetRole,
  }));
  const skillsExtractionPromise = runStep(runCtx, 'skillsExtraction', 'resume-agent', 'extract-skills', () => ({
    resumeText: payload.resumeText,
  }));
  const jobSearchPromise = runStep(runCtx, 'jobSearch', 'job-search-agent', 'search-jobs', () => ({
    search: payload.targetRole,
    location: payload.location || undefined,
    limit: 20,
  }));

  // 1) Resume Analysis
  onStep({ phase: 'start', stage: 'resumeAnalysis', label: STAGE_LABELS.resumeAnalysis.running });
  const resumeAnalysis = await resumeAnalysisPromise;
  onStep({
    phase: 'done',
    stage: 'resumeAnalysis',
    label: STAGE_LABELS.resumeAnalysis.done,
    status: stepStatus(resumeAnalysis),
    data: resumeAnalysis?.success ? resumeAnalysis.data : null,
  });

  // 2) Extract Skills
  onStep({ phase: 'start', stage: 'skillsExtraction', label: STAGE_LABELS.skillsExtraction.running });
  const skillsExtraction = await skillsExtractionPromise;
  const extractedSkillNames = skillsExtraction?.data?.skills || [];
  onStep({
    phase: 'done',
    stage: 'skillsExtraction',
    label: STAGE_LABELS.skillsExtraction.done,
    status: stepStatus(skillsExtraction),
    data: { skills: extractedSkillNames },
  });
  // Downstream agents (job-search-agent, skill-gap-agent) expect the
  // structured `{name, proficiency}` shape their own actions already use
  // elsewhere (e.g. SkillGapAgent's own keyword-fallback path) — this is
  // the same one-line reshape, not new matching/analysis logic.
  const userSkills = extractedSkillNames.map((name) => ({ name, proficiency: 'unspecified' }));

  // Now that userSkills is known, kick off the two branches that only
  // depend on it -- the job-matching chain (rank-jobs, once the
  // already-in-flight jobSearch resolves) and the broader skill-gap
  // analysis -- CONCURRENTLY, since neither depends on the other's output.
  const jobMatchingChainPromise = jobSearchPromise.then(async (jobSearch) => {
    const searchedJobs = (jobSearch?.data?.jobs || []).map(toPlainJob);
    const jobMatching = await runStep(runCtx, 'jobMatching', 'job-search-agent', 'rank-jobs', () => ({
      jobs: searchedJobs,
      userSkills,
    }));
    return { jobSearch, searchedJobs, jobMatching };
  });
  const skillGapAnalysisPromise = runStep(runCtx, 'skillGapAnalysis', 'skill-gap-agent', 'analyze-skill-gap', () => ({
    userSkills,
    targetJob: payload.targetRole,
  }));

  // 3) Search Matching Jobs — filter active postings by the target role,
  // then rank that result set by skill match against the extracted
  // skills. Two thin agent calls composing one logical stage, exactly
  // like flows.js's existing "search then rank" composition pattern, and
  // narrated to the chatbot as the single "Searching Matching Jobs..."
  // display stage.
  onStep({ phase: 'start', stage: 'jobMatching', label: STAGE_LABELS.jobMatching.running });
  const { jobSearch, searchedJobs, jobMatching } = await jobMatchingChainPromise;
  const matchingJobs = jobMatching?.data?.jobs || [];
  const topJob = matchingJobs[0] || searchedJobs[0] || null;
  onStep({
    phase: 'done',
    stage: 'jobMatching',
    label: STAGE_LABELS.jobMatching.done,
    status: stepStatus(jobSearch) === 'failed' ? 'failed' : stepStatus(jobMatching),
    data: { count: matchingJobs.length, topMatches: matchingJobs.slice(0, 5) },
  });

  // 4) Compare Resume with Job Requirements — against the best-matching
  // posting found above. Skipped gracefully if no job was found to
  // compare against (e.g. no active postings for this role yet). This can
  // only start once `topJob` is known (right above), so there was never
  // an earlier point it could have been kicked off from — already optimal.
  onStep({ phase: 'start', stage: 'resumeJobComparison', label: STAGE_LABELS.resumeJobComparison.running });
  const resumeJobComparison = await runStep(
    runCtx,
    'resumeJobComparison',
    'skill-gap-agent',
    'compare-resume-to-job',
    () => ({ resumeText: payload.resumeText, job: topJob }),
    { skip: { condition: !topJob, reason: 'no matching job posting found to compare the resume against' } }
  );
  if (!topJob) {
    onStep({
      phase: 'skipped',
      stage: 'resumeJobComparison',
      label: STAGE_LABELS.resumeJobComparison.done,
      reason: 'no matching job posting found to compare the resume against',
    });
  } else {
    onStep({
      phase: 'done',
      stage: 'resumeJobComparison',
      label: STAGE_LABELS.resumeJobComparison.done,
      status: stepStatus(resumeJobComparison),
      data: resumeJobComparison?.success ? resumeJobComparison.data : null,
    });
  }

  // 5) Skill Gap Analysis — broader, target-role-level gap analysis
  // (independent of any single job posting), which is what decides
  // whether step 6 runs at all. Already kicked off above, concurrently
  // with the entire jobMatching -> resumeJobComparison chain, since it
  // doesn't depend on either.
  onStep({ phase: 'start', stage: 'skillGapAnalysis', label: STAGE_LABELS.skillGapAnalysis.running });
  const skillGapAnalysis = await skillGapAnalysisPromise;
  const missingSkills = skillGapAnalysis?.data?.missingSkills || [];
  const hasSkillGap = missingSkills.length > 0;
  onStep({
    phase: 'done',
    stage: 'skillGapAnalysis',
    label: STAGE_LABELS.skillGapAnalysis.done,
    status: stepStatus(skillGapAnalysis),
    data: skillGapAnalysis?.success ? { overallMatch: skillGapAnalysis.data.overallMatch, missingSkills } : null,
  });

  // 6) Generate Learning Roadmap — ONLY when a skill gap actually exists.
  onStep({ phase: 'start', stage: 'learningRoadmap', label: STAGE_LABELS.learningRoadmap.running });
  const learningRoadmap = await runStep(
    runCtx,
    'learningRoadmap',
    'learning-roadmap-agent',
    'generate-learning-roadmap',
    () => ({ skillGaps: missingSkills, targetJob: payload.targetRole, duration: payload.duration || '6 months' }),
    { skip: { condition: !hasSkillGap, reason: 'no skill gap detected — roadmap generation not needed' } }
  );
  if (!hasSkillGap) {
    onStep({
      phase: 'skipped',
      stage: 'learningRoadmap',
      label: STAGE_LABELS.learningRoadmap.done,
      reason: 'no skill gap detected — roadmap generation not needed',
    });
  } else {
    onStep({
      phase: 'done',
      stage: 'learningRoadmap',
      label: STAGE_LABELS.learningRoadmap.done,
      status: stepStatus(learningRoadmap),
      data: learningRoadmap?.success ? learningRoadmap.data : null,
    });
  }

  // 7) Generate Unified Career Report — pure aggregation, no AI call.
  onStep({ phase: 'start', stage: 'finalReport', label: STAGE_LABELS.finalReport.running });
  const report = composeUnifiedReport({
    payload,
    resumeAnalysis,
    skillsExtraction,
    extractedSkillNames,
    jobSearch,
    jobMatching,
    matchingJobs,
    topJob,
    resumeJobComparison,
    skillGapAnalysis,
    hasSkillGap,
    missingSkills,
    learningRoadmap,
  });
  onStep({ phase: 'done', stage: 'finalReport', label: STAGE_LABELS.finalReport.done, status: 'success', data: report });

  return { steps, report };
};

/** @param {import('../common/AgentTypes').AgentResult|null} result */
const stepStatus = (result) => {
  if (!result) return 'skipped';
  return result.success ? 'success' : 'failed';
};

/**
 * Merges every step's already-computed output into one candidate-facing
 * report. Deterministic and synchronous — see file header for why this
 * deliberately isn't another AI call.
 */
const composeUnifiedReport = ({
  payload,
  resumeAnalysis,
  skillsExtraction,
  extractedSkillNames,
  jobSearch,
  jobMatching,
  matchingJobs,
  topJob,
  resumeJobComparison,
  skillGapAnalysis,
  hasSkillGap,
  missingSkills,
  learningRoadmap,
}) => {
  const topMatches = matchingJobs.slice(0, 5).map((job) => ({
    jobId: job._id,
    title: job.title,
    company: job.company,
    location: job.location,
    matchScore: job.matchScore,
  }));

  const recommendation = hasSkillGap
    ? `A skill gap was found for ${payload.targetRole} — follow the generated learning roadmap to close it, then revisit the top matching jobs below.`
    : `No significant skill gap was found for ${payload.targetRole} — the candidate's profile is ready; see the matching jobs below to apply.`;

  return {
    targetRole: payload.targetRole,
    generatedAt: new Date().toISOString(),

    resumeAnalysis: resumeAnalysis?.success
      ? {
          atsScore: resumeAnalysis.data.atsScore,
          scoreBreakdown: resumeAnalysis.data.scoreBreakdown,
          strengths: resumeAnalysis.data.strengths,
          improvements: resumeAnalysis.data.improvements,
          overallFeedback: resumeAnalysis.data.overallFeedback,
        }
      : null,

    // De-duplicated (case/whitespace-insensitive) — resume text can repeat a
    // skill in the summary, a bullet, AND the skills section, and this is
    // otherwise the one field several later steps (job matching, skill gap,
    // roadmap) all derive from, so any repeat here would echo everywhere.
    extractedSkills: dedupeStrings(extractedSkillNames),

    matchingJobs: {
      count: matchingJobs.length,
      topMatches,
    },

    resumeJobComparison: resumeJobComparison?.success
      ? {
          comparedAgainst: topJob ? { jobId: topJob._id, title: topJob.title, company: topJob.company } : null,
          overallMatch: resumeJobComparison.data.overallMatch,
          matchedRequiredSkills: dedupeStrings(resumeJobComparison.data.matchedRequiredSkills),
          missingRequiredSkills: dedupeStrings(resumeJobComparison.data.missingRequiredSkills),
          summary: resumeJobComparison.data.summary,
        }
      : null,

    skillGapAnalysis: skillGapAnalysis?.success
      ? {
          overallMatch: skillGapAnalysis.data.overallMatch,
          missingSkills,
          strengths: dedupeStrings(skillGapAnalysis.data.strengths),
          summary: skillGapAnalysis.data.summary,
        }
      : null,

    hasSkillGap,

    learningRoadmap: learningRoadmap?.success
      ? {
          roadmapTitle: learningRoadmap.data.roadmapTitle,
          summary: learningRoadmap.data.summary,
          totalDuration: learningRoadmap.data.totalDuration,
          phases: learningRoadmap.data.phases,
          expectedOutcomes: learningRoadmap.data.expectedOutcomes,
        }
      : null,

    recommendation,

    stepStatus: {
      resumeAnalysis: stepStatus(resumeAnalysis),
      skillsExtraction: stepStatus(skillsExtraction),
      jobSearch: stepStatus(jobSearch),
      jobMatching: stepStatus(jobMatching),
      resumeJobComparison: stepStatus(resumeJobComparison),
      skillGapAnalysis: stepStatus(skillGapAnalysis),
      learningRoadmap: hasSkillGap ? stepStatus(learningRoadmap) : 'skipped',
    },
  };
};

module.exports = {
  CAREER_REPORT_REQUIRED_FIELDS,
  CAREER_REPORT_PROFILE_DEFAULTS,
  runCareerReportSteps,
  composeUnifiedReport,
};
