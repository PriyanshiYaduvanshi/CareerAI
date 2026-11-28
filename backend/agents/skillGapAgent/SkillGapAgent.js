// agents/skillGapAgent/SkillGapAgent.js
//
// WHY THIS FILE EXISTS
// ---------------------
// Owns comparing a candidate's skills against a target role/job and
// surfacing what's missing, what's strong, and what to do about it.
//
// Reuses, does not duplicate:
//   - utils/aiService.js        → analyzeSkillGap() (the one AI call every action below is built on;
//                                   gained an additive `groundingContext` 3rd param this phase — see
//                                   that function's header comment — so it can be grounded in
//                                   semantically retrieved evidence instead of only a flat skill list)
//   - utils/atsScoring.js       → detectSkills() (kept ONLY as the pre-existing keyword fallback for
//                                   'compare-resume-to-job' when the caller has raw resume text and no
//                                   indexed chunk ids yet — see "Three ways in" below)
//   - services/retrievalService.js → retrieveChunks()/retrieveGroundingContext() (RAG read path, the
//                                   SAME MongoDB Atlas Vector Search wrapper ResumeAgent and
//                                   JobSearchAgent already use — this agent doesn't talk to
//                                   vectorSearchService/embeddingService/the chunk Mongoose models
//                                   directly, only through this one shared service)
//
// DESIGN NOTE — five responsibilities, one underlying computation:
// "Resume vs Job Comparison / Missing Skill Identification / Strength
// Analysis / Weakness Analysis / Improvement Suggestions" are five
// *facets* of a single skill-gap analysis, not five independent AI
// computations — aiService.analyzeSkillGap() already returns
// missingSkills, strongSkills, overallMatch, summary, and
// topRecommendations in one grounded call. Calling it five separate
// times with five separate prompts for the same inputs would be the
// duplication this brief explicitly asks to avoid. Instead:
//   - 'analyze-skill-gap', 'compare-resume-to-job', and
//     'semantic-skill-gap-analysis' are the three ways to *invoke* the
//     underlying analysis (see "Three ways in" below).
//   - 'identify-missing-skills', 'analyze-strengths', 'analyze-weaknesses',
//     and 'suggest-improvements' are pure, synchronous *views* over an
//     already-computed result (deriveGapViews below) — no additional AI
//     call, no additional latency, just picking the right field(s), and
//     they work the same way no matter which of the three paths above
//     computed the underlying result.
//
// THREE WAYS IN (computeGap(), below) — resolved in this order:
//   1. Semantic retrieval (NEW this phase) — payload.resumeId + payload.jobId.
//      Retrieves resume chunks from resume_chunks and job chunks from
//      job_chunks via services/retrievalService.js (MongoDB Atlas Vector
//      Search — semantic similarity, not substring/keyword matching),
//      then grounds aiService.analyzeSkillGap() in that retrieved
//      evidence. This is the path 'semantic-skill-gap-analysis' always
//      uses, and the path the other four actions use whenever the caller
//      supplies resumeId+jobId — i.e. this is now the PREFERRED way to
//      run a resume-vs-job comparison.
//   2. Keyword extraction (PRE-EXISTING, UNCHANGED) — payload.resumeText +
//      payload.job, no resumeId/jobId. Exactly the same
//      atsScoring.detectSkills() + deterministic requiredSkills/
//      niceToHave set-diff this agent has always done. Kept as-is so
//      any existing caller that only has raw resume text and a job
//      object (no indexed chunks yet) keeps working unchanged.
//   3. Structured profile skills (PRE-EXISTING, UNCHANGED) —
//      payload.userSkills + payload.targetJob. Same call
//      controllers/aiController.js's skillGapAnalysis makes today.
//
// Existing HTTP entry point that calls this logic today and remains
// UNCHANGED and fully working: controllers/aiController.js
// (skillGapAnalysis, route POST /api/ai/skill-gap) — it calls
// aiService.analyzeSkillGap() directly (path 3's underlying call),
// completely independent of this agent file.

const BaseAgent = require('../common/BaseAgent');
const { requireFields } = require('../common/validate');
const { AgentNotImplementedError } = require('../common/AgentErrors');
const aiService = require('../../utils/aiService');
const atsScoring = require('../../utils/atsScoring');
const retrievalService = require('../../services/retrievalService');

// Default semantic queries used to pull the most relevant chunks out of
// each collection when the caller doesn't supply a more specific one.
// The resume side is queried with the target job itself, so retrieval
// surfaces whichever parts of the candidate's resume are most relevant
// to *that* role; the job side is queried for the sections of a posting
// that actually talk about required capabilities, so retrieval doesn't
// just return the first chunk (often the intro/about-us boilerplate).
const DEFAULT_JOB_CHUNK_QUERY = 'required skills, qualifications, and responsibilities for this role';
const DEFAULT_RETRIEVAL_LIMIT = 5;

/**
 * Derives the four "view" facets (missing/strengths/weaknesses/
 * improvements) from one aiService.analyzeSkillGap() result. Pure,
 * synchronous, no AI call — "weaknesses" is the one facet
 * analyzeSkillGap doesn't return directly, so it's derived here as the
 * high-priority subset of missingSkills (the gaps that matter most,
 * i.e. a candidate's real current weaknesses relative to the target).
 *
 * @param {Object} gapResult - aiService.analyzeSkillGap() output (optionally
 *   carrying a `retrieval` and/or `matchedRequiredSkills`-shaped block
 *   attached by computeGap() below; passed through untouched here since
 *   those already live on gapResult via object spread at each call site)
 */
const deriveGapViews = (gapResult) => {
  const missingSkills = gapResult.missingSkills || [];
  return {
    missingSkills,
    strengths: gapResult.strongSkills || [],
    weaknesses: missingSkills.filter((s) => s.priority === 'high'),
    improvements: gapResult.topRecommendations || [],
    overallMatch: gapResult.overallMatch,
    summary: gapResult.summary,
  };
};

class SkillGapAgent extends BaseAgent {
  /**
   * @param {Object} [overrides] - dependency-injection hook for tests (see scripts/testAgentImplementation.js);
   *   production wiring (agents/index.js) always constructs this agent with no arguments.
   */
  constructor(overrides = {}) {
    super({
      name: 'skill-gap-agent',
      description:
        "Compares a candidate's skills (profile, resume, or semantically retrieved resume/job chunks) " +
        'against a target role/job and identifies missing skills, strengths, weaknesses, and improvement ' +
        'suggestions.',
      capabilities: [
        'analyze-skill-gap',
        'compare-resume-to-job',
        'semantic-skill-gap-analysis',
        'identify-missing-skills',
        'analyze-strengths',
        'analyze-weaknesses',
        'suggest-improvements',
      ],
    });
    this._deps = { aiService, atsScoring, retrievalService, ...overrides };
  }

  async execute(task, context = {}) {
    const startedAt = Date.now();
    const { action, payload = {} } = task || {};
    const { aiService: ai, atsScoring: ats, retrievalService: retrieval } = this._deps;

    // The three "invoke" actions and all four "view" actions resolve to
    // the same underlying computation before being shaped differently,
    // so it's computed once here and reused below. See "THREE WAYS IN"
    // in the file header for what each branch does and why.
    const computeGap = async () => {
      // ── Path 1 (NEW): semantic retrieval over indexed resume/job chunks ──
      if (action === 'semantic-skill-gap-analysis' || (payload.resumeId && payload.jobId)) {
        requireFields(payload, ['resumeId', 'jobId', 'targetJob'], this.name, action);

        const retrievalOptions = { limit: payload.limit || DEFAULT_RETRIEVAL_LIMIT };

        // Retrieval is a best-effort grounding signal, not a hard
        // dependency — if Atlas Vector Search or the embeddings provider
        // is unavailable, degrade to an ungrounded analyzeSkillGap() call
        // rather than failing the whole action outright. Mirrors the same
        // try/catch-and-continue pattern services/marketTrendService.js
        // already uses around its own retrieveGroundingContext() call.
        let resumeMatches = [];
        let resumeContext = '';
        let jobMatches = [];
        let jobContext = '';
        try {
          const [resumeRetrieved, jobRetrieved] = await Promise.all([
            retrieval.retrieveGroundingContext(
              'resume',
              payload.resumeQueryText || payload.targetJob,
              { ...retrievalOptions, filter: { sourceId: payload.resumeId } }
            ),
            retrieval.retrieveGroundingContext(
              'job',
              payload.jobQueryText || DEFAULT_JOB_CHUNK_QUERY,
              { ...retrievalOptions, filter: { sourceId: payload.jobId } }
            ),
          ]);
          resumeMatches = resumeRetrieved.matches;
          resumeContext = resumeRetrieved.context;
          jobMatches = jobRetrieved.matches;
          jobContext = jobRetrieved.context;
        } catch (err) {
          // Logged, not thrown — see comment above. The agent still
          // returns a real (if less-grounded) analysis instead of erroring.
          // eslint-disable-next-line no-console
          console.error(`[${this.name}] semantic retrieval failed, falling back to ungrounded analysis:`, err.message);
        }

        const combinedContext = [
          resumeContext ? `Candidate resume — semantically retrieved relevant sections:\n${resumeContext}` : '',
          jobContext ? `Target job posting — semantically retrieved relevant sections:\n${jobContext}` : '',
        ].filter(Boolean).join('\n\n');

        const gapResult = await ai.analyzeSkillGap(payload.userSkills || [], payload.targetJob, combinedContext);

        return {
          ...gapResult,
          retrieval: {
            resumeChunksRetrieved: resumeMatches.length,
            jobChunksRetrieved: jobMatches.length,
            resumeMatches,
            jobMatches,
          },
        };
      }

      // ── Path 2 (pre-existing, unchanged): keyword extraction from raw resume text ──
      if (action === 'compare-resume-to-job' || payload.resumeText) {
        requireFields(payload, ['resumeText', 'job'], this.name, action);
        const extractedSkills = ats.detectSkills(payload.resumeText).map((name) => ({ name, proficiency: 'unspecified' }));
        const targetJob = payload.job.title || payload.job;
        const gapResult = await ai.analyzeSkillGap(extractedSkills, targetJob);
        // Layer in a deterministic (non-AI) comparison against the specific
        // job posting's own requiredSkills/niceToHave lists, since those are
        // exact strings we already have — no need to ask the model to
        // re-derive what a straightforward set comparison already answers.
        const requiredSkills = (payload.job.requiredSkills || []).map((s) => s.toLowerCase());
        const niceToHave = (payload.job.niceToHave || []).map((s) => s.toLowerCase());
        const extractedLower = extractedSkills.map((s) => s.name.toLowerCase());
        return {
          ...gapResult,
          matchedRequiredSkills: requiredSkills.filter((s) => extractedLower.includes(s)),
          missingRequiredSkills: requiredSkills.filter((s) => !extractedLower.includes(s)),
          niceToHaveCoverage: niceToHave.filter((s) => extractedLower.includes(s)),
        };
      }

      // ── Path 3 (pre-existing, unchanged): structured profile skills ──
      requireFields(payload, ['userSkills', 'targetJob'], this.name, action);
      return ai.analyzeSkillGap(payload.userSkills, payload.targetJob);
    };

    switch (action) {
      case 'analyze-skill-gap':
      case 'compare-resume-to-job':
      case 'semantic-skill-gap-analysis': {
        const gapResult = await computeGap();
        return this.buildSuccess(action, { ...gapResult, ...deriveGapViews(gapResult) }, startedAt);
      }

      case 'identify-missing-skills': {
        const gapResult = await computeGap();
        return this.buildSuccess(action, { missingSkills: deriveGapViews(gapResult).missingSkills }, startedAt);
      }

      case 'analyze-strengths': {
        const gapResult = await computeGap();
        return this.buildSuccess(action, { strengths: deriveGapViews(gapResult).strengths }, startedAt);
      }

      case 'analyze-weaknesses': {
        const gapResult = await computeGap();
        return this.buildSuccess(action, { weaknesses: deriveGapViews(gapResult).weaknesses }, startedAt);
      }

      case 'suggest-improvements': {
        const gapResult = await computeGap();
        return this.buildSuccess(action, { improvements: deriveGapViews(gapResult).improvements }, startedAt);
      }

      default:
        throw new AgentNotImplementedError(this.name, action);
    }
  }
}

module.exports = SkillGapAgent;
