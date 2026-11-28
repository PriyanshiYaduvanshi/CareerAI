// agents/resumeAgent/ResumeAgent.js
//
// WHY THIS FILE EXISTS
// ---------------------
// Owns everything to do with resumes: candidate-side self-check analysis
// and summarization, structured skill/experience/project extraction,
// recruiter-side applicant-resume analysis, and retrieving previously
// indexed resume chunks for grounding.
//
// This agent does NOT duplicate any existing logic — every action below
// is a thin, validated wrapper around code that already exists and is
// already exercised by working controllers:
//   - utils/aiService.js       → analyzeResume(), analyzeApplicantResume(), summarizeResume()
//   - utils/atsScoring.js      → scoreResume() (used inside aiService), plus the extraction
//                                 primitives (detectSkills, estimateExperienceYears, detectSections,
//                                 detectProjects) reused directly here for the extraction actions
//   - services/chunkService.js → indexResumeText() (RAG write path — unchanged, still owned by whichever
//                                 controller performs the actual resume upload/save)
//   - services/retrievalService.js → retrieveChunks('resume', ...) (RAG read path)
//
// Existing HTTP entry points that call this logic today and remain
// UNCHANGED and fully working: controllers/resumeController.js
// (analyzeResume), controllers/applicationsController.js (applyToJob →
// runResumeAnalysis), controllers/businessApplicantsController.js
// (analyzeApplicantResume). Those controllers are not touched by this
// phase — they still call utils/aiService.js directly, exactly as
// before. This agent is an additional, parallel way to reach the same
// logic, ready for the Orchestrator/chatbot integration in a later
// phase, and does not change what those controllers do today.

const BaseAgent = require('../common/BaseAgent');
const { requireFields } = require('../common/validate');
const { AgentNotImplementedError } = require('../common/AgentErrors');
const aiService = require('../../utils/aiService');
const atsScoring = require('../../utils/atsScoring');
const chunkService = require('../../services/chunkService');
const retrievalService = require('../../services/retrievalService');

class ResumeAgent extends BaseAgent {
  /**
   * @param {Object} [overrides] - dependency-injection hook for tests (see scripts/testAgentImplementation.js);
   *   production wiring (agents/index.js) always constructs this agent with no arguments.
   */
  constructor(overrides = {}) {
    super({
      name: 'resume-agent',
      description:
        'Candidate-side resume analysis and summarization, structured skill/experience/project extraction, ' +
        'recruiter-side applicant-resume analysis, and retrieval of previously indexed resume context.',
      capabilities: [
        'analyze-resume',
        'summarize-resume',
        'extract-skills',
        'extract-experience',
        'extract-projects',
        'analyze-applicant-resume',
        'retrieve-resume-context',
      ],
    });
    this._deps = { aiService, atsScoring, chunkService, retrievalService, ...overrides };
  }

  /**
   * @param {import('../common/AgentTypes').AgentTask} task
   * @param {import('../common/AgentTypes').AgentContext} [context]
   */
  async execute(task, context = {}) {
    const startedAt = Date.now();
    const { action, payload = {} } = task || {};
    const { aiService: ai, atsScoring: ats, retrievalService: retrieval } = this._deps;

    switch (action) {
      case 'analyze-resume': {
        // Candidate-side self-check — same call resumeController.js's
        // analyzeResume already makes.
        requireFields(payload, ['resumeText'], this.name, action);
        const result = await ai.analyzeResume(payload.resumeText, payload.targetRole || '');
        return this.buildSuccess(action, result, startedAt);
      }

      case 'summarize-resume': {
        requireFields(payload, ['resumeText'], this.name, action);
        // Let summarizeResume compute atsScoring.scoreResume internally
        // unless the caller already has it (e.g. chained after
        // 'analyze-resume' in a sequential Orchestrator run) and wants to
        // avoid re-computing the same deterministic extraction twice.
        const result = await ai.summarizeResume(payload.resumeText, payload.computedAnalysis || null, payload.targetRole || '');
        return this.buildSuccess(action, result, startedAt);
      }

      case 'extract-skills': {
        requireFields(payload, ['resumeText'], this.name, action);
        const skills = ats.detectSkills(payload.resumeText);
        return this.buildSuccess(action, { skills }, startedAt);
      }

      case 'extract-experience': {
        requireFields(payload, ['resumeText'], this.name, action);
        const sections = ats.detectSections(payload.resumeText);
        const { years } = ats.estimateExperienceYears(payload.resumeText);
        return this.buildSuccess(action, { years, hasExperienceSection: Boolean(sections.experience) }, startedAt);
      }

      case 'extract-projects': {
        requireFields(payload, ['resumeText'], this.name, action);
        const sections = ats.detectSections(payload.resumeText);
        const { count, text } = ats.detectProjects(payload.resumeText, sections);
        return this.buildSuccess(action, { count, projectsSectionText: text }, startedAt);
      }

      case 'analyze-applicant-resume': {
        // Recruiter-side analysis against a specific job posting — same
        // call businessApplicantsController.js's analyzeApplicantResume
        // already makes.
        requireFields(payload, ['resumeText', 'job'], this.name, action);
        const result = await ai.analyzeApplicantResume(payload.resumeText, payload.job);
        return this.buildSuccess(action, result, startedAt);
      }

      case 'retrieve-resume-context': {
        // RAG read path — MongoDB Atlas Vector Search over resume_chunks.
        requireFields(payload, ['queryText'], this.name, action);
        const matches = await retrieval.retrieveChunks('resume', payload.queryText, payload.options || {});
        return this.buildSuccess(action, { matches }, startedAt);
      }

      default:
        throw new AgentNotImplementedError(this.name, action);
    }
  }
}

module.exports = ResumeAgent;
