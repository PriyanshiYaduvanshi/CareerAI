// agents/jobSearchAgent/JobSearchAgent.js
//
// WHY THIS FILE EXISTS
// ---------------------
// Owns job discovery: keyword/filter-based search, skill-match scoring
// and ranking against a candidate's profile, and semantic ("find jobs
// like this") search over indexed job chunks.
//
// Reuses, does not duplicate:
//   - models/Job.js                    → the Job collection itself
//   - services/jobMatchingService.js   → calculateMatchScore / effectiveWorkMode / effectiveEmploymentType /
//                                         rankJobsBySkillMatch (extracted from controllers/jobsController.js
//                                         in this same phase specifically so this agent and the controller
//                                         share one implementation instead of two)
//   - services/retrievalService.js     → retrieveChunks('job', ...) (RAG read path, MongoDB Atlas Vector Search)
//
// Existing HTTP entry points that call the underlying data/logic today
// and remain UNCHANGED and fully working: controllers/jobsController.js
// (getJobs, getRecommendedJobs, semanticSearchJobs). getRecommendedJobs
// now imports calculateMatchScore/effectiveWorkMode/effectiveEmploymentType
// from services/jobMatchingService.js instead of defining them inline —
// its request handling, filters, pagination, and response shape are
// otherwise byte-for-byte unchanged (verified against the original
// inline implementation before this phase's refactor).

const BaseAgent = require('../common/BaseAgent');
const { requireFields } = require('../common/validate');
const { AgentNotImplementedError } = require('../common/AgentErrors');
const Job = require('../../models/Job');
const jobMatchingService = require('../../services/jobMatchingService');
const retrievalService = require('../../services/retrievalService');
const { safeContainsRegex } = require('../../utils/regexHelpers');

class JobSearchAgent extends BaseAgent {
  /**
   * @param {Object} [overrides] - dependency-injection hook for tests (see scripts/testAgentImplementation.js);
   *   production wiring (agents/index.js) always constructs this agent with no arguments.
   */
  constructor(overrides = {}) {
    super({
      name: 'job-search-agent',
      description:
        'Job discovery: filtered/keyword search, skill-match scoring and ranking against a candidate profile, ' +
        'and semantic search over indexed job postings.',
      capabilities: ['search-jobs', 'match-jobs-to-profile', 'rank-jobs', 'semantic-job-search'],
    });
    this._deps = { Job, jobMatchingService, retrievalService, ...overrides };
  }

  async execute(task, context = {}) {
    const startedAt = Date.now();
    const { action, payload = {} } = task || {};
    const { Job: JobModel, jobMatchingService: matching, retrievalService: retrieval } = this._deps;

    switch (action) {
      case 'search-jobs': {
        // Keyword/filter search over active postings — mirrors
        // jobsController.getJobs' query shape (search/location/experience/
        // type + pagination), reused here as a callable action rather than
        // an HTTP handler.
        const { search, location, experience, type, page = 1, limit = 10 } = payload;
        const query = { isActive: true };
        if (location) query.location = safeContainsRegex(location);
        if (experience) query.experience = experience;
        if (type) query.type = type;
        if (search) query.$text = { $search: search };

        const total = await JobModel.countDocuments(query);
        const jobs = await JobModel.find(query)
          .sort({ postedAt: -1 })
          .skip((page - 1) * limit)
          .limit(Number(limit))
          .lean();

        return this.buildSuccess(action, {
          count: total,
          page: Number(page),
          pages: Math.ceil(total / limit) || 1,
          jobs,
        }, startedAt);
      }

      case 'match-jobs-to-profile': {
        // Skill-match scoring against a candidate's profile. Accepts
        // either an explicit job list (e.g. from a prior 'search-jobs'
        // task in a sequential Orchestrator chain — see
        // context.priorResults) or falls back to querying active jobs
        // itself so this action is independently usable too.
        requireFields(payload, ['userSkills'], this.name, action);
        const jobs = payload.jobs || await JobModel.find({ isActive: true }).sort({ postedAt: -1 }).limit(300).lean();
        const ranked = matching.rankJobsBySkillMatch(jobs, payload.userSkills);
        return this.buildSuccess(action, { jobs: ranked }, startedAt);
      }

      case 'rank-jobs': {
        // Re-rank an already-fetched job list by skill match, without
        // re-querying the database — useful when chained after
        // 'search-jobs' or 'semantic-job-search' in the same request.
        requireFields(payload, ['jobs', 'userSkills'], this.name, action);
        const ranked = matching.rankJobsBySkillMatch(payload.jobs, payload.userSkills);
        return this.buildSuccess(action, { jobs: ranked }, startedAt);
      }

      case 'semantic-job-search': {
        // RAG read path — MongoDB Atlas Vector Search over job_chunks,
        // collapsed to one best-scoring result per job posting. Mirrors
        // jobsController.semanticSearchJobs' chunk-collapsing behavior.
        requireFields(payload, ['queryText'], this.name, action);
        const limit = Math.min(Math.max(Number(payload.limit) || 10, 1), 25);
        const matches = await retrieval.retrieveChunks('job', payload.queryText, { limit: limit * 4 });

        if (!matches.length) return this.buildSuccess(action, { count: 0, jobs: [] }, startedAt);

        const bestBySource = new Map();
        for (const match of matches) {
          const key = String(match.sourceId);
          const existing = bestBySource.get(key);
          if (!existing || match.score > existing.score) bestBySource.set(key, match);
        }
        const ranked = [...bestBySource.values()].sort((a, b) => b.score - a.score);
        const jobIds = ranked.map((m) => m.sourceId);

        const jobs = await JobModel.find({ _id: { $in: jobIds }, isActive: true }).lean();
        const jobById = new Map(jobs.map((j) => [String(j._id), j]));

        const results = ranked
          .filter((m) => jobById.has(String(m.sourceId)))
          .slice(0, limit)
          .map((m) => ({
            ...jobById.get(String(m.sourceId)),
            relevanceScore: Number(m.score.toFixed(4)),
            matchedSection: m.section,
            matchedSnippet: m.text.length > 280 ? `${m.text.slice(0, 280)}…` : m.text,
          }));

        return this.buildSuccess(action, { count: results.length, jobs: results }, startedAt);
      }

      default:
        throw new AgentNotImplementedError(this.name, action);
    }
  }
}

module.exports = JobSearchAgent;
