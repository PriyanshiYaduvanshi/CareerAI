// services/learningResourceRetrievalService.js - semantic retrieval over the learning resource catalog
//
// WHY THIS FILE EXISTS
// ---------------------
// This is services/retrievalService.js's counterpart for
// `learning_resources` (models/LearningResource.js) rather than an
// addition to retrievalService.js itself, because retrievalService is
// deliberately scoped to the five *chunk* collections (see its
// CHUNK_MODELS_BY_DOMAIN map in services/chunkService.js) — a catalog of
// whole, standalone resources is a different retrieval shape (query by
// missing skills / target job / career goal, not "find chunks similar to
// this document"), even though it's built from the exact same two
// primitives:
//   - services/embeddingService.js's embedText() — same text-embedding-004
//     model, same 768-dim vectors, no separate credential/config needed.
//   - services/vectorSearchService.js's vectorSearch() — same
//     $vectorSearch aggregation wrapper every other collection uses,
//     just pointed at LearningResource instead of a chunk Model (it's
//     already collection-agnostic by design).
//
// This is the "reusable backend service for semantic retrieval" the
// Learning Roadmap Agent's new 'retrieve-relevant-resources' action
// (agents/learningRoadmapAgent/LearningRoadmapAgent.js) calls into, and
// is intentionally the ONLY place that builds a query against
// learning_resources — future callers (e.g. a future roadmap-generation
// phase, a course search endpoint) should call this, not re-implement
// the same $vectorSearch call.
//
// ROADMAP GENERATION IS OUT OF SCOPE for this phase (per the brief) —
// this module only retrieves; it does not rank resources into phases,
// dedupe against a roadmap, or call any LLM.

const { embedText } = require('./embeddingService');
const { vectorSearch } = require('./vectorSearchService');
const LearningResource = require('../models/LearningResource');

const DEFAULT_LIMIT = 5;

/**
 * Renders the three retrieval signals the brief calls out — missing
 * skills, target job, career goal — into one natural-language query
 * string suitable for embedding. All three are optional; whichever are
 * supplied are combined, so a caller with only a target job (no
 * skill-gap list yet) still gets a meaningful query.
 *
 * @param {Object} params
 * @param {Array<string|{skill: string}>} [params.missingSkills]
 * @param {string} [params.targetJob]
 * @param {string} [params.careerGoal]
 * @param {string} [params.extra] - free-form additional query text (e.g. a specific ask)
 * @returns {string}
 */
const buildResourceQueryText = ({ missingSkills = [], targetJob = '', careerGoal = '', extra = '' } = {}) => {
  const skillNames = missingSkills.map((s) => (typeof s === 'string' ? s : s?.skill)).filter(Boolean);
  const parts = [
    skillNames.length ? `Missing skills to learn: ${skillNames.join(', ')}.` : '',
    targetJob ? `Target job: ${targetJob}.` : '',
    careerGoal ? `Career goal: ${careerGoal}.` : '',
    extra || '',
  ];
  return parts.filter(Boolean).join(' ');
};

/**
 * Semantic retrieval of the most relevant learning resources for a given
 * set of missing skills / target job / career goal (or an arbitrary
 * pre-built queryText, for callers with a more specific need).
 *
 * @param {Object} params
 * @param {Array<string|{skill: string}>} [params.missingSkills]
 * @param {string} [params.targetJob]
 * @param {string} [params.careerGoal]
 * @param {string} [params.queryText] - overrides the auto-built query text entirely, if supplied
 * @param {'course'|'project'|'certification'|string} [params.resourceType] - pre-filter (see models/LearningResource.js's KNOWN_RESOURCE_TYPES)
 * @param {string} [params.provider] - pre-filter, e.g. 'Coursera'
 * @param {'beginner'|'intermediate'|'advanced'} [params.difficulty] - pre-filter
 * @param {number} [params.limit] - default 5
 * @param {number} [params.minScore] - drop matches below this cosine-similarity score
 * @param {boolean} [params.includeInactive] - include soft-deactivated resources (default false)
 * @returns {Promise<Array<Object>>} matching LearningResource documents (embedding omitted) with a `score` field
 */
const retrieveLearningResources = async (params = {}) => {
  const {
    missingSkills = [],
    targetJob = '',
    careerGoal = '',
    queryText,
    resourceType,
    provider,
    difficulty,
    limit = DEFAULT_LIMIT,
    minScore,
    includeInactive = false,
  } = params;

  const effectiveQueryText = queryText || buildResourceQueryText({ missingSkills, targetJob, careerGoal });
  if (!effectiveQueryText.trim()) return [];

  const filter = {};
  if (!includeInactive) filter.isActive = true;
  if (resourceType) filter.resourceType = resourceType;
  if (provider) filter.provider = provider;
  if (difficulty) filter.difficulty = difficulty;

  const queryEmbedding = await embedText(effectiveQueryText);
  return vectorSearch(LearningResource, queryEmbedding, { filter, limit, minScore });
};

/**
 * Per-skill variant: runs retrieveLearningResources once per missing
 * skill (each query also grounded in targetJob/careerGoal so results
 * stay relevant to the overall goal, not just the bare skill name), and
 * returns a per-skill grouping shaped like
 * utils/courseRecommendation.js's recommendCoursesForSkills() output —
 * { skill, priority, resources } — so a future roadmap-building step can
 * consume either the deterministic catalog matches or these semantic
 * ones with the same downstream shape.
 *
 * @param {Array<{skill: string, priority?: string}>} skillGaps
 * @param {Object} [options] - same as retrieveLearningResources, minus missingSkills/queryText
 * @returns {Promise<Array<{skill: string, priority: string, resources: Array<Object>}>>}
 */
const retrieveLearningResourcesPerSkill = async (skillGaps = [], options = {}) => {
  const perSkillLimit = options.limit || DEFAULT_LIMIT;

  const results = await Promise.all(
    skillGaps.map((gap) =>
      retrieveLearningResources({
        ...options,
        missingSkills: [gap],
        targetJob: options.targetJob,
        careerGoal: options.careerGoal,
        limit: perSkillLimit,
      })
    )
  );

  return skillGaps.map((gap, i) => ({
    skill: typeof gap === 'string' ? gap : gap.skill,
    priority: (typeof gap === 'object' && gap.priority) || 'medium',
    resources: results[i],
  }));
};

module.exports = {
  buildResourceQueryText,
  retrieveLearningResources,
  retrieveLearningResourcesPerSkill,
};
