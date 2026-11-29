// agents/interviewPrepAgent/InterviewPrepAgent.js
//
// WHY THIS FILE EXISTS
// ---------------------
// Owns mock-interview question generation (general, technical, HR,
// coding, project-based, resume-grounded, and company-specific), full
// prep-pack assembly from a candidate's resume + a job description +
// their known skill gaps, and answer evaluation.
//
// Reuses, does not duplicate:
//   - utils/aiService.js            → generateInterviewQuestions() (extended across two phases with a
//                                      backward-compatible `options` param — see that file's header
//                                      comment on the function — so every focus below, including
//                                      'project', is the SAME function with different steering, not a
//                                      pile of near-identical prompts), evaluateAnswer()
//   - services/retrievalService.js  → retrieveGroundingContext() — the SAME RAG read path
//                                      ResumeAgent/JobSearchAgent/SkillGapAgent/MarketTrendAgent already
//                                      use, over THREE domains here:
//                                        'resume'    — candidate's own background (used by
//                                                      'prepare-resume-based-interview',
//                                                      'generate-project-questions', and 'prepare-interview')
//                                        'job'       — the target job posting (used by 'prepare-interview'
//                                                      when given a jobId/jobQueryText instead of raw JD text)
//                                        'interview' — the candidate's OWN prior practice sessions
//                                                      (interview_chunks, populated by
//                                                      controllers/aiController.js's startInterview/
//                                                      submitAnswer) — this is the literal "retrieve
//                                                      interview questions using RAG" responsibility:
//                                                      pulling back previously-asked questions and
//                                                      previously-given (and scored) answers so a fresh
//                                                      prep pack doesn't just repeat what was already
//                                                      covered and can lean into what scored low last time.
//
// DESIGN NOTE — 'prepare-interview' is the one responsibility this file adds beyond the
// per-category actions that already existed:
// "Generate interview preparation based on Resume / Job Description / Missing Skills" +
// "Retrieve interview questions using RAG" + "Recommend Technical / HR / Coding /
// Project-based questions" are one combined workflow, not four separate calls a
// caller has to orchestrate by hand. 'prepare-interview' resolves all the grounding
// once (resume, job description, prior-session RAG) and then fans that SAME grounding
// out across four aiService.generateInterviewQuestions() calls (one per focusType), so
// every category is answering from the same candidate/role picture. The narrower
// per-category actions ('generate-technical-questions' etc.) remain for a caller that
// only wants one category without paying for the other three.
//
// Existing HTTP entry points that call this logic today and remain
// UNCHANGED and fully working: controllers/aiController.js (startInterview,
// submitAnswer, getInterviews — routes under /api/interview). Those
// continue to call aiService.generateInterviewQuestions with exactly 3
// positional arguments, which is why the 4th `options` parameter added to
// that function defaults to `{}` and reproduces the original, unsteered
// prompt when omitted.

const BaseAgent = require('../common/BaseAgent');
const { requireFields } = require('../common/validate');
const { AgentNotImplementedError, AgentInputError } = require('../common/AgentErrors');
const aiService = require('../../utils/aiService');
const retrievalService = require('../../services/retrievalService');

const DEFAULT_RETRIEVAL_LIMIT = 5;
// Default semantic query used to pull back a candidate's own prior mock-interview
// activity when the caller doesn't supply a more specific one — phrased to surface
// both past questions and past (possibly low-scoring) answers, not just one or the other.
const DEFAULT_INTERVIEW_HISTORY_QUERY = 'previously asked interview questions and my past answers to them';
const DEFAULT_JOB_QUERY = 'required skills, qualifications, and responsibilities for this role';

class InterviewPrepAgent extends BaseAgent {
  /**
   * @param {Object} [overrides] - dependency-injection hook for tests (see scripts/testAgentImplementation.js);
   *   production wiring (agents/index.js) always constructs this agent with no arguments.
   */
  constructor(overrides = {}) {
    super({
      name: 'interview-prep-agent',
      description:
        'Generates mock-interview questions (general, technical, HR, coding, project-based, resume-grounded, ' +
        'or company-specific) for a role/difficulty; assembles a full RAG-grounded interview prep pack from a ' +
        "candidate's resume, a job description, and their known skill gaps; and evaluates candidate answers " +
        'with structured feedback.',
      capabilities: [
        'generate-interview-questions',
        'generate-technical-questions',
        'generate-hr-questions',
        'generate-coding-questions',
        'generate-project-questions',
        'prepare-resume-based-interview',
        'prepare-company-specific-interview',
        'prepare-interview',
        'evaluate-interview-answer',
      ],
    });
    this._deps = { aiService, retrievalService, ...overrides };
  }

  /**
   * Resolves a groundingContext string for one RAG domain from whichever
   * input shape the caller supplied: raw text directly (cheapest, no
   * retrieval round trip), or a queryText run through the RAG read path
   * over that domain's chunk collection. Shared by every action below
   * that grounds in resume or job-posting content, so the "raw text vs.
   * retrieved" branching lives in exactly one place.
   *
   * @param {'resume'|'job'|'interview'} domain
   * @param {string} [rawText] - e.g. payload.resumeText / payload.jobDescription
   * @param {string} [queryText] - e.g. payload.queryText / payload.jobQueryText
   * @param {Object} [retrievalOptions]
   * @returns {Promise<{context: string, matches: Array<Object>}>}
   * @private
   */
  async _resolveGrounding(domain, rawText, queryText, retrievalOptions = {}) {
    const { retrievalService: retrieval } = this._deps;
    if (rawText) {
      return { context: rawText.substring(0, 2000), matches: [] };
    }
    if (queryText) {
      const retrieved = await retrieval.retrieveGroundingContext(domain, queryText, retrievalOptions);
      return { context: retrieved.context, matches: retrieved.matches };
    }
    return { context: '', matches: [] };
  }

  async execute(task, context = {}) {
    const startedAt = Date.now();
    const { action, payload = {} } = task || {};
    const { aiService: ai, retrievalService: retrieval } = this._deps;

    switch (action) {
      case 'generate-interview-questions': {
        // General-purpose entry point — same call
        // aiController.startInterview already makes (with options
        // defaulting to {}, reproducing the original unsteered prompt).
        requireFields(payload, ['role'], this.name, action);
        const questions = await ai.generateInterviewQuestions(
          payload.role,
          payload.difficulty || 'medium',
          payload.count || 5,
          { focusType: payload.focusType || 'general', company: payload.company || '', groundingContext: payload.groundingContext || '' }
        );
        return this.buildSuccess(action, { questions }, startedAt);
      }

      case 'generate-technical-questions': {
        requireFields(payload, ['role'], this.name, action);
        const questions = await ai.generateInterviewQuestions(payload.role, payload.difficulty || 'medium', payload.count || 5, { focusType: 'technical' });
        return this.buildSuccess(action, { questions }, startedAt);
      }

      case 'generate-hr-questions': {
        requireFields(payload, ['role'], this.name, action);
        const questions = await ai.generateInterviewQuestions(payload.role, payload.difficulty || 'medium', payload.count || 5, { focusType: 'hr' });
        return this.buildSuccess(action, { questions }, startedAt);
      }

      case 'generate-coding-questions': {
        requireFields(payload, ['role'], this.name, action);
        const questions = await ai.generateInterviewQuestions(payload.role, payload.difficulty || 'medium', payload.count || 5, { focusType: 'coding' });
        return this.buildSuccess(action, { questions }, startedAt);
      }

      case 'generate-project-questions': {
        // Project-based questions ("walk me through a project where...")
        // grounded in the candidate's own resume — accepts either raw
        // resumeText directly, or a queryText run through the RAG read
        // path over resume_chunks, exactly like
        // 'prepare-resume-based-interview' below. Grounding is optional
        // here (unlike that action) — aiService's 'project' focus
        // instructions already fall back to generic-but-role-realistic
        // project questions when no background is supplied.
        requireFields(payload, ['role'], this.name, action);
        const { context: groundingContext } = await this._resolveGrounding(
          'resume', payload.resumeText, payload.queryText, payload.options || { limit: DEFAULT_RETRIEVAL_LIMIT }
        );
        const questions = await ai.generateInterviewQuestions(
          payload.role, payload.difficulty || 'medium', payload.count || 5, { focusType: 'project', groundingContext }
        );
        return this.buildSuccess(action, { questions }, startedAt);
      }

      case 'prepare-resume-based-interview': {
        // Grounds question generation in the candidate's own resume.
        // Accepts either raw resumeText directly, or a queryText to run
        // through the RAG read path over resume_chunks (MongoDB Atlas
        // Vector Search) — whichever the caller has available.
        requireFields(payload, ['role'], this.name, action);
        if (!payload.resumeText && !payload.queryText) {
          throw new AgentInputError(this.name, action, 'payload.resumeText or payload.queryText is required');
        }
        const { context: groundingContext } = await this._resolveGrounding(
          'resume', payload.resumeText, payload.queryText, payload.options || { limit: DEFAULT_RETRIEVAL_LIMIT }
        );
        const questions = await ai.generateInterviewQuestions(
          payload.role, payload.difficulty || 'medium', payload.count || 5, { groundingContext }
        );
        return this.buildSuccess(action, { questions }, startedAt);
      }

      case 'prepare-company-specific-interview': {
        requireFields(payload, ['role', 'company'], this.name, action);
        const questions = await ai.generateInterviewQuestions(
          payload.role, payload.difficulty || 'medium', payload.count || 5, { company: payload.company }
        );
        return this.buildSuccess(action, { questions }, startedAt);
      }

      case 'prepare-interview': {
        // THE combined responsibility: a full prep pack — technical, HR,
        // coding, AND project-based questions in one call — generated
        // from the candidate's resume, the target job description, and
        // their known missing skills, with prior practice history
        // retrieved via RAG so the pack doesn't just repeat old ground.
        //
        // Every grounding input below is OPTIONAL and independent: a
        // caller can supply just a role, or a role plus any subset of
        // resume/JD/missingSkills/history — whatever it has available —
        // and still gets back all four question categories.
        requireFields(payload, ['role'], this.name, action);
        const difficulty = payload.difficulty || 'medium';
        const countPerCategory = payload.countPerCategory || payload.count || 5;
        const retrievalOptions = { limit: payload.limit || DEFAULT_RETRIEVAL_LIMIT };

        // Resume grounding (raw text, or RAG retrieval over resume_chunks).
        let resumeContext = '';
        let resumeMatches = [];
        // Job-description grounding (raw text, or RAG retrieval over job_chunks).
        let jobContext = '';
        let jobMatches = [];
        // Prior-session grounding — the RAG "retrieve interview questions"
        // read path proper: this candidate's own past questions/answers
        // over interview_chunks, scoped to their account when available.
        let historyContext = '';
        let historyMatches = [];

        // Retrieval is a best-effort grounding signal, not a hard
        // dependency — if Atlas Vector Search or the embeddings provider
        // is unavailable, degrade to whatever raw text/inputs were
        // supplied directly rather than failing the whole prep pack.
        // Mirrors the same try/catch-and-continue pattern
        // SkillGapAgent's semantic path already uses.
        try {
          const [resumeResolved, jobResolved, historyResolved] = await Promise.all([
            this._resolveGrounding('resume', payload.resumeText, payload.resumeQueryText, {
              ...retrievalOptions,
              filter: payload.resumeId ? { sourceId: payload.resumeId } : undefined,
            }),
            this._resolveGrounding('job', payload.jobDescription, payload.jobQueryText || (payload.jobId ? DEFAULT_JOB_QUERY : undefined), {
              ...retrievalOptions,
              filter: payload.jobId ? { sourceId: payload.jobId } : undefined,
            }),
            payload.skipHistory
              ? { context: '', matches: [] }
              : retrieval.retrieveGroundingContext(
                  'interview',
                  payload.historyQueryText || DEFAULT_INTERVIEW_HISTORY_QUERY,
                  { ...retrievalOptions, filter: context.userId ? { owner: context.userId } : undefined }
                ),
          ]);
          resumeContext = resumeResolved.context;
          resumeMatches = resumeResolved.matches;
          jobContext = jobResolved.context;
          jobMatches = jobResolved.matches;
          historyContext = historyResolved.context;
          historyMatches = historyResolved.matches;
        } catch (err) {
          // Logged, not thrown — a real (if less-grounded) prep pack still
          // beats failing the whole action outright.
          // eslint-disable-next-line no-console
          console.error(`[${this.name}] retrieval failed while preparing interview, falling back to raw-text-only grounding:`, err.message);
        }

        const groundingContext = [
          resumeContext ? `Candidate resume:\n${resumeContext}` : '',
          historyContext ? `Candidate's prior practice sessions (build on these — avoid pure repeats, dig deeper or into what scored lower):\n${historyContext}` : '',
        ].filter(Boolean).join('\n\n');

        const sharedOptions = {
          groundingContext,
          jobDescription: jobContext,
          missingSkills: payload.missingSkills || [],
          company: payload.company || '',
        };

        const [technical, hr, coding, projectBased] = await Promise.all([
          ai.generateInterviewQuestions(payload.role, difficulty, countPerCategory, { ...sharedOptions, focusType: 'technical' }),
          ai.generateInterviewQuestions(payload.role, difficulty, countPerCategory, { ...sharedOptions, focusType: 'hr' }),
          ai.generateInterviewQuestions(payload.role, difficulty, countPerCategory, { ...sharedOptions, focusType: 'coding' }),
          ai.generateInterviewQuestions(payload.role, difficulty, countPerCategory, { ...sharedOptions, focusType: 'project' }),
        ]);

        return this.buildSuccess(action, {
          role: payload.role,
          difficulty,
          technical,
          hr,
          coding,
          projectBased,
          missingSkillsCovered: (payload.missingSkills || []).map((s) => (typeof s === 'string' ? s : s?.skill)).filter(Boolean),
          grounding: {
            resumeChunksRetrieved: resumeMatches.length,
            jobChunksRetrieved: jobMatches.length,
            priorSessionChunksRetrieved: historyMatches.length,
          },
        }, startedAt);
      }

      case 'evaluate-interview-answer': {
        requireFields(payload, ['question', 'userAnswer', 'role'], this.name, action);
        const evaluation = await ai.evaluateAnswer(payload.question, payload.userAnswer, payload.role);
        return this.buildSuccess(action, evaluation, startedAt);
      }

      default:
        throw new AgentNotImplementedError(this.name, action);
    }
  }
}

module.exports = InterviewPrepAgent;
