// agents/orchestrator/ragContext.js
//
// WHY THIS FILE EXISTS
// ---------------------
// Adds a Retrieval-Augmented Generation step to the Orchestrator's OWN
// reply layer (agents/orchestrator/replyComposer.js), on top of whatever
// live specialized-agent results already ran. Every specialized agent
// already does its own domain-specific RAG internally — ResumeAgent /
// SkillGapAgent -> resume_chunks, JobSearchAgent -> job_chunks,
// LearningRoadmapAgent -> learning_chunks, InterviewPrepAgent ->
// interview_chunks, MarketTrendAgent -> market_chunks (see
// agents/README.md's RAG table) — this file does NOT re-implement any of
// that. It's the one additional retrieval pass that looks across ALL FIVE
// chunk collections at once for whatever the candidate actually typed, so
// the Orchestrator's final chat reply can be grounded in retrieved
// knowledge even when the classifier only routed to some (or none) of the
// specialized agents that would otherwise have retrieved it themselves.
//
// The only moving part reused here is services/retrievalService.js's
// `retrieveGroundingContext` — the exact same MongoDB Atlas Vector Search
// read path (embed query -> vectorSearchService.vectorSearch ->
// grounding-string rendering) every specialized agent already calls. No
// new embedding call, no new $vectorSearch aggregation, no new chunk
// model import lives in this file.

const { retrieveGroundingContextForDomains } = require('../../services/retrievalService');
const cacheService = require('../../services/cacheService');

// Cross-domain RAG context for a given message rarely changes second to
// second (the underlying resume/job/learning/interview/market chunks don't
// churn that fast), so a short-TTL cache lets an identical or repeated
// question (retried request, a follow-up that re-asks the same thing, the
// same message reused across composeChatReply/composeFromResults in one
// turn) skip the embedding + vector-search round trip entirely. Kept
// deliberately short so a candidate who just uploaded a new resume or a new
// job posting never waits long to see it reflected.
const RAG_CACHE_TTL_SECONDS = 120;

/** The five chunk collections the brief calls out, in the exact domain names services/chunkService.js already uses. */
const RAG_DOMAINS = ['resume', 'job', 'learning', 'interview', 'market'];

// Resume and interview chunks are personal to one candidate (their own
// resume, their own past practice sessions) — scope those two to the
// acting user, exactly like InterviewPrepAgent's 'prepare-interview'
// action already does (`filter: context.userId ? { owner: context.userId } : undefined`).
// Job postings, the learning-resource catalog, and market reports are
// platform-wide knowledge, so they're searched unfiltered — same as
// JobSearchAgent's own 'semantic-job-search' and MarketTrendAgent's own
// retrieval, neither of which filters by owner either.
const OWNER_SCOPED_DOMAINS = new Set(['resume', 'interview']);

const DEFAULT_LIMIT_PER_DOMAIN = 3;

/**
 * Retrieves the most relevant chunks for `queryText` across every RAG
 * domain, independently and in parallel via `Promise.allSettled` — one
 * domain's failure (a domain with no data yet, or a transient Atlas/
 * embeddings-provider issue) never blocks the others. Mirrors the same
 * defensive pattern OrchestratorAgent#executeParallel already uses for
 * live agent dispatch, and the same try/catch-and-continue philosophy
 * InterviewPrepAgent's 'prepare-interview' action already uses around its
 * own multi-domain retrieval.
 *
 * @param {string} queryText - typically the candidate's raw chat message
 * @param {{userId?: string, limitPerDomain?: number}} [options]
 * @returns {Promise<{
 *   context: string,
 *   byDomain: Object<string, {matches: Array<Object>, context: string}>,
 *   retrievedCount: number
 * }>} `context` is a single ready-to-drop-into-a-prompt string, already
 *   labelled per domain (see retrievalService.js's own `[domain] (relevance ...)`
 *   rendering) — empty when nothing relevant was found anywhere, so
 *   callers can skip adding a RAG block entirely rather than special-casing "no results."
 */
const retrieveCrossDomainContext = async (queryText, options = {}) => {
  if (!queryText || !queryText.trim()) {
    return { context: '', byDomain: {}, retrievedCount: 0 };
  }
  const limit = options.limitPerDomain || DEFAULT_LIMIT_PER_DOMAIN;

  // Cache key is the normalized query text + who it's scoped to (owner-scoped
  // domains return different results per user) + the limit — anything that
  // could change the answer is part of the key, so a cache hit is always
  // safe to reuse as-is.
  const cacheKey = `orchestrator:rag:${cacheService.hashKey(queryText.trim().toLowerCase(), options.userId || '', limit)}`;

  try {
    const { data } = await cacheService.getOrFetch(cacheKey, 'orchestrator-rag', RAG_CACHE_TTL_SECONDS, async () => {
      const optionsByDomain = {};
      RAG_DOMAINS.forEach((domain) => {
        optionsByDomain[domain] = {
          limit,
          filter: OWNER_SCOPED_DOMAINS.has(domain) && options.userId ? { owner: options.userId } : undefined,
        };
      });

      // One embedding call shared across all five domains (see
      // services/retrievalService.js#retrieveGroundingContextForDomains) —
      // previously this was 5 separate embedding calls for the identical
      // queryText, one per domain.
      const byDomain = await retrieveGroundingContextForDomains(RAG_DOMAINS, queryText, optionsByDomain);

      let retrievedCount = 0;
      RAG_DOMAINS.forEach((domain) => {
        retrievedCount += byDomain[domain]?.matches.length || 0;
      });
      const context = RAG_DOMAINS.map((d) => byDomain[d]?.context).filter(Boolean).join('\n');
      return { context, byDomain, retrievedCount };
    });
    return data;
  } catch (err) {
    // Logged, never thrown — a chat reply degrades to whatever live agent
    // data it already has rather than failing outright, the same
    // graceful-degradation philosophy as everywhere else in
    // agents/orchestrator/.
    // eslint-disable-next-line no-console
    console.error('[orchestrator] cross-domain RAG retrieval failed:', err.message);
    return { context: '', byDomain: {}, retrievedCount: 0 };
  }
};

module.exports = { retrieveCrossDomainContext, RAG_DOMAINS };
