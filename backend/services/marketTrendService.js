// services/marketTrendService.js
//
// WHY THIS FILE EXISTS
// ---------------------
// controllers/aiController.js's marketTrends() contains the one fully
// retrieval-augmented loop in this codebase: retrieve related
// market_chunks -> generate via aiService.getMarketTrends -> index the
// freshly generated report for future retrieval. The Market Trend Agent
// (agents/marketTrendAgent/MarketTrendAgent.js) needs that exact same
// loop — not a second copy of it — so it's extracted here into a plain,
// framework-free function both the controller and the agent call.
//
// This is a pure extraction: getGroundedMarketTrends() below has the
// exact same retrieval query, grounding behavior, generation call, and
// best-effort indexing (including the same buildMarketIndexText section
// headings utils/textChunker.js's 'market' domain expects) that used to
// live inline in aiController.js. controllers/aiController.js was updated
// to call this function instead of containing the logic directly —
// request handling, response shape, and behavior are unchanged.
//
// LIVE DATA — the third input alongside retrieval and generation:
// getGroundedMarketTrends() now also calls
// services/marketIntelligenceService.js, which collects real, current
// facts from the GitHub and Remotive/Adzuna APIs (trending technologies/
// languages, popular frameworks, most-demanded skills, hiring trends —
// see that module). Those facts are folded into the SAME grounding block
// the retrieved market_chunks already feed into aiService.getMarketTrends,
// so the LLM narrative it generates is grounded in both: what's been
// learned before (internal RAG, from market_chunks) and what's true right
// now (live API data). The raw structured live facts are also returned
// alongside the narrative as `liveMarketData`, so a caller/UI can display
// hard numbers the LLM didn't just infer.

const aiService = require('../utils/aiService');
const chunkService = require('./chunkService');
const retrievalService = require('./retrievalService');
const marketIntelligenceService = require('./marketIntelligenceService');
const { runInBackground } = require('../utils/backgroundTask');
const logger = require('../utils/logger').scope('marketTrendService');

// Composes the generated report under the same section headings
// utils/textChunker.js's 'market' domain knows how to detect (Demand /
// Salary / Trending skills / Top companies / Insights).
const buildMarketIndexText = (result) => [
  `Demand\n${result.demandLevel} demand (score ${result.demandScore}/100). Job growth: ${result.jobGrowth}.`,
  `Salary\nEntry: ${result.averageSalary?.entry}, Mid: ${result.averageSalary?.mid}, Senior: ${result.averageSalary?.senior} (${result.averageSalary?.currency}).`,
  result.trendingSkills?.length
    ? `Trending skills\n${result.trendingSkills.map((s) => `${s.skill} (+${s.demandIncrease}%)`).join(', ')}`
    : '',
  result.topCompanies?.length ? `Top companies\n${result.topCompanies.join(', ')}` : '',
  result.insights?.length ? `Insights\n${result.insights.join(' ')}` : '',
].filter(Boolean).join('\n\n');

/**
 * Runs the full RAG + live-data loop for market trend analysis:
 * retrieve grounding context for this role/location (internal RAG) ->
 * collect live external data (GitHub + Remotive/Adzuna) -> generate the
 * report grounded in BOTH -> best-effort index the result (narrative +
 * live facts) for future retrieval. Never throws on a retrieval,
 * live-data, or indexing failure (all degrade gracefully — retrieval
 * degrades exactly as it did inline in aiController.js; a total live-data
 * failure degrades to an RAG-only-grounded report, same as before this
 * agent's live-data integration existed) — only a failure in the
 * generation step itself propagates to the caller.
 *
 * @param {string} targetRole
 * @param {string} targetLocation
 * @param {Object} [opts]
 * @param {string} [opts.ownerId] - user id to tag indexed chunks with (mirrors req.user._id in aiController.js)
 * @returns {Promise<Object>} same shape as aiService.getMarketTrends(), plus `liveMarketData` and `groundedInHistory`
 */
const getGroundedMarketTrends = async (targetRole, targetLocation, opts = {}) => {
  const { ownerId } = opts;

  let groundingContext = '';
  let historicalMatchCount = 0;
  try {
    const retrieved = await retrievalService.retrieveGroundingContext(
      'market',
      `${targetRole} job market in ${targetLocation}`,
      { limit: 5 }
    );
    groundingContext = retrieved.context;
    historicalMatchCount = retrieved.matches.length;
  } catch (err) {
    logger.error('RAG retrieval failed for market trends:', err.message);
  }

  let liveMarketData = null;
  try {
    liveMarketData = await marketIntelligenceService.collectLiveMarketData(targetRole, targetLocation, { ownerId });
  } catch (err) {
    logger.error('Live market-data collection failed for market trends:', err.message);
  }

  // Fold the live facts into the same grounding block the retrieved
  // market_chunks already populate, so aiService.getMarketTrends sees one
  // combined "ground your answer in this" context — it doesn't need (or
  // get) a separate code path for "RAG-grounded" vs. "live-data-grounded".
  const liveContextBlock = liveMarketData
    ? marketIntelligenceService.buildLiveMarketIndexText(targetRole, targetLocation, liveMarketData)
    : '';
  const combinedGroundingContext = [groundingContext, liveContextBlock].filter(Boolean).join('\n\n');

  const result = await aiService.getMarketTrends(targetRole, targetLocation, combinedGroundingContext);

  // Attach the raw structured live facts (not just the narrative that
  // absorbed them) so a caller/UI can show hard, sourced numbers
  // alongside the LLM's synthesis, and flag whether this report was
  // informed by any prior indexed analysis.
  result.liveMarketData = liveMarketData;
  result.groundedInHistory = historicalMatchCount > 0;

  // Only the generated narrative is indexed here — the live facts
  // (liveContextBlock) were already embedded and indexed as their own
  // market_chunks entry inside collectLiveMarketData() above, so
  // indexing them a second time here would duplicate the same content
  // (and its embedding cost) under two different sourceIds.
  runInBackground(() => chunkService.indexMarketText(buildMarketIndexText(result), {
    sourceId: `${targetRole}:${targetLocation}:${Date.now()}`,
    owner: ownerId,
    metadata: { targetRole, location: targetLocation },
  }), 'market trends report RAG indexing');

  return result;
};

module.exports = { getGroundedMarketTrends, buildMarketIndexText };
