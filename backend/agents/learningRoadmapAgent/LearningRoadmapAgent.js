// agents/learningRoadmapAgent/LearningRoadmapAgent.js
//
// WHY THIS FILE EXISTS
// ---------------------
// Owns generating a phased learning plan, recommending courses/
// certifications/projects for a set of skills, and retrieving previously
// indexed learning content.
//
// Reuses, does not duplicate:
//   - utils/aiService.js                    → generateLearningRoadmap(), recommendProjects()
//   - utils/roadmapEngine.js                → buildRoadmapStructure() (called from inside aiService)
//   - utils/courseRecommendation.js         → recommendCoursesForSkills(), flattenAndDedupeCourses()
//   - services/learningRoadmapIndexService.js → indexRoadmapResult() (RAG write path, extracted from
//                                                controllers/aiController.js in this same phase)
//   - services/retrievalService.js          → retrieveChunks('learning', ...) (RAG read path over a
//                                                user's own past-generated roadmaps, learning_chunks)
//   - services/learningResourceRetrievalService.js → retrieveLearningResources() /
//                                                retrieveLearningResourcesPerSkill() (RAG read path
//                                                over the learning_resources CATALOG — real Coursera/
//                                                IBM SkillsBuild/Infosys Springboard/Udemy/GitHub
//                                                courses, projects, and certifications, matched
//                                                semantically against missing skills / target job /
//                                                career goal; see models/LearningResource.js)
//
// DESIGN NOTE — 'retrieve-learning-resources' vs. 'retrieve-relevant-resources':
// these query two DIFFERENT collections and are not interchangeable.
// 'retrieve-learning-resources' (pre-existing) searches learning_chunks —
// fragments of a specific user's own previously generated roadmaps.
// 'retrieve-relevant-resources' (new this phase) searches
// learning_resources — the shared, cross-user catalog of real external
// courses/projects/certifications. Both are thin pass-throughs to their
// respective retrieval service; this agent doesn't rank, merge, or
// otherwise combine the two here (that belongs to a future roadmap-
// generation phase, explicitly out of scope for now).
//
// DESIGN NOTE — auto-detecting skill gaps is NOT this agent's job:
// controllers/aiController.js's learningRoadmap() currently also decides
// *which* skill gaps to build a roadmap for (merging explicitly-typed
// skills with gaps auto-detected via aiService.analyzeSkillGap). That
// decision belongs to the Skill Gap Agent, not this one — folding it in
// here would duplicate Skill Gap Agent's own responsibility. This agent
// takes an already-decided list of skillGaps as input; producing that
// list by chaining Skill Gap Agent → Learning Roadmap Agent is exactly
// what OrchestratorAgent#executeSequential is for (see agents/README.md's
// sequence diagram). controllers/aiController.js's own auto-detection
// logic is untouched and still works exactly as before.
//
// Existing HTTP entry point that calls this logic today and remains
// UNCHANGED and fully working: controllers/aiController.js
// (learningRoadmap, route POST /api/ai/learning-roadmap).

const BaseAgent = require('../common/BaseAgent');
const { requireFields } = require('../common/validate');
const { AgentNotImplementedError, AgentInputError } = require('../common/AgentErrors');
const aiService = require('../../utils/aiService');
const courseRecommendation = require('../../utils/courseRecommendation');
const learningRoadmapIndexService = require('../../services/learningRoadmapIndexService');
const retrievalService = require('../../services/retrievalService');
const learningResourceRetrievalService = require('../../services/learningResourceRetrievalService');

// A catalog entry counts as "certification-eligible" if it visibly grants
// a credential — IBM SkillsBuild always does (digital credential on
// completion), and Coursera/Udemy entries whose title or pricing note
// mentions a certificate/credential explicitly. This is a thin view over
// data/courseCatalog.js's existing fields, not a new data source.
const isCertificationEligible = (course) =>
  course.platform === 'IBM SkillsBuild' ||
  /certificate|certified|credential/i.test(course.title) ||
  /credential|certificate/i.test(course.pricing?.note || '');

class LearningRoadmapAgent extends BaseAgent {
  /**
   * @param {Object} [overrides] - dependency-injection hook for tests (see scripts/testAgentImplementation.js);
   *   production wiring (agents/index.js) always constructs this agent with no arguments.
   */
  constructor(overrides = {}) {
    super({
      name: 'learning-roadmap-agent',
      description:
        'Generates phased learning roadmaps, recommends courses/certifications/projects for a set of skills, ' +
        'and retrieves previously indexed learning resources.',
      capabilities: [
        'generate-learning-roadmap',
        'recommend-courses',
        'recommend-certifications',
        'recommend-projects',
        'retrieve-learning-resources',
        'retrieve-relevant-resources',
      ],
    });
    this._deps = {
      aiService,
      courseRecommendation,
      learningRoadmapIndexService,
      retrievalService,
      learningResourceRetrievalService,
      ...overrides,
    };
  }

  async execute(task, context = {}) {
    const startedAt = Date.now();
    const { action, payload = {} } = task || {};
    const {
      aiService: ai,
      courseRecommendation: courses,
      learningRoadmapIndexService: indexer,
      retrievalService: retrieval,
      learningResourceRetrievalService: resourceRetrieval,
    } = this._deps;

    switch (action) {
      case 'generate-learning-roadmap': {
        requireFields(payload, ['skillGaps', 'targetJob'], this.name, action);
        const preferences = payload.preferences || {};
        const result = await ai.generateLearningRoadmap(
          payload.skillGaps,
          payload.targetJob,
          payload.duration || '6 months',
          preferences
        );
        // Best-effort RAG indexing — mirrors aiController.learningRoadmap's
        // behavior exactly, via the shared service extracted this phase.
        if (context.userId) {
          await indexer.indexRoadmapResult(result, payload.targetJob, context.userId);
        }
        return this.buildSuccess(action, result, startedAt);
      }

      case 'recommend-courses': {
        // Deterministic, catalog-driven — no AI call needed, matches
        // utils/courseRecommendation.js's own design intent.
        requireFields(payload, ['skillGaps'], this.name, action);
        const perSkill = courses.recommendCoursesForSkills(payload.skillGaps, payload.options || {});
        const flattened = courses.flattenAndDedupeCourses(perSkill);
        return this.buildSuccess(action, { perSkill, courses: flattened }, startedAt);
      }

      case 'recommend-certifications': {
        requireFields(payload, ['skillGaps'], this.name, action);
        const perSkill = courses.recommendCoursesForSkills(payload.skillGaps, payload.options || {});
        const flattened = courses.flattenAndDedupeCourses(perSkill);
        const certifications = flattened.filter(isCertificationEligible);
        return this.buildSuccess(action, { certifications }, startedAt);
      }

      case 'recommend-projects': {
        requireFields(payload, ['skills'], this.name, action);
        const result = await ai.recommendProjects(payload.skills, payload.targetJob || '', payload.count || 3);
        return this.buildSuccess(action, { projects: result }, startedAt);
      }

      case 'retrieve-learning-resources': {
        // RAG read path — MongoDB Atlas Vector Search over learning_chunks
        // (a user's own past-generated roadmaps). See the file header's
        // DESIGN NOTE for how this differs from 'retrieve-relevant-resources'.
        requireFields(payload, ['queryText'], this.name, action);
        const matches = await retrieval.retrieveChunks('learning', payload.queryText, payload.options || {});
        return this.buildSuccess(action, { matches }, startedAt);
      }

      case 'retrieve-relevant-resources': {
        // RAG read path — MongoDB Atlas Vector Search over the
        // learning_resources catalog (real Coursera/IBM SkillsBuild/
        // Infosys Springboard/Udemy/GitHub courses, projects, and
        // certifications). Accepts either payload.skillGaps (returns a
        // per-skill grouping) or a flat payload.missingSkills/targetJob/
        // careerGoal/queryText (returns one combined ranked list) — at
        // least one retrieval signal is required so the query is never
        // empty. This is the reusable semantic-retrieval service the
        // brief asks for; it does NOT build or rank a roadmap (out of
        // scope for this phase — see services/learningResourceRetrievalService.js).
        const hasAnySignal =
          (payload.skillGaps && payload.skillGaps.length) ||
          (payload.missingSkills && payload.missingSkills.length) ||
          payload.targetJob ||
          payload.careerGoal ||
          payload.queryText;
        if (!hasAnySignal) {
          throw new AgentInputError(
            this.name,
            action,
            'at least one of payload.skillGaps, payload.missingSkills, payload.targetJob, payload.careerGoal, or payload.queryText is required'
          );
        }

        const options = {
          targetJob: payload.targetJob,
          careerGoal: payload.careerGoal,
          resourceType: payload.resourceType,
          provider: payload.provider,
          difficulty: payload.difficulty,
          limit: payload.limit,
          minScore: payload.minScore,
        };

        if (payload.skillGaps?.length) {
          const perSkill = await resourceRetrieval.retrieveLearningResourcesPerSkill(payload.skillGaps, options);
          return this.buildSuccess(action, { perSkill }, startedAt);
        }

        const resources = await resourceRetrieval.retrieveLearningResources({
          ...options,
          missingSkills: payload.missingSkills || [],
          queryText: payload.queryText,
        });
        return this.buildSuccess(action, { resources }, startedAt);
      }

      default:
        throw new AgentNotImplementedError(this.name, action);
    }
  }
}

module.exports = LearningRoadmapAgent;
