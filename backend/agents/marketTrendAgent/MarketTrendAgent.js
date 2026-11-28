// agents/marketTrendAgent/MarketTrendAgent.js
//
// WHY THIS FILE EXISTS
// ---------------------
// Owns job-market analysis (demand, salary bands, trending skills,
// industry insight) for a role/location.
//
// Reuses, does not duplicate:
//   - services/marketTrendService.js       → getGroundedMarketTrends() (the retrieve → collect live data →
//                                             generate → index RAG loop, extracted from controllers/aiController.js
//                                             so this agent and the controller share one implementation)
//   - services/retrievalService.js         → retrieveGroundingContext('market', ...) (used inside the service above,
//                                             and exposed directly here for a retrieval-only action)
//   - services/marketIntelligenceService.js → collectLiveMarketData() — GitHub + Remotive/Adzuna live collection
//                                             (also used inside marketTrendService, and exposed directly here for
//                                             actions that want fast live facts without an LLM generation call)
//
// DESIGN NOTE — five responsibilities, one underlying generation:
// "Technology Trend Analysis / Skill Demand Analysis / Framework
// Popularity / Industry Trend Analysis / Real-time Market Intelligence"
// are five ways of *looking at* one grounded market-trends report, not
// five separate AI calls for the same role/location — aiService.
// getMarketTrends() (via marketTrendService.getGroundedMarketTrends())
// already returns demandLevel/demandScore/jobGrowth, averageSalary,
// trendingSkills, topCompanies, and insights in one call, now enriched
// with `liveMarketData` (real GitHub/job-board facts — see that
// service's header comment). Calling it five times per role/location
// would multiply latency and cost for no benefit and is exactly the
// duplication this brief asks to avoid. So:
//   - 'get-market-trends' returns the full report (all facets),
//     internal-RAG- AND live-API-grounded.
//   - 'analyze-skill-demand', 'analyze-framework-popularity', and
//     'analyze-industry-trends' are thin, synchronous *views* that slice
//     the same report's existing fields (trendingSkills for skill demand
//     and framework popularity; insights + jobGrowth for industry trends)
//     — no extra AI call, no extra latency.
//   - 'get-real-time-market-intelligence' is the RAG-retrieval-only
//     action (raw matches from market_chunks, no generation), for a
//     caller that specifically wants "what's already been retrieved/
//     indexed" rather than a fresh generated report.
//   - 'collect-live-market-data' is the LIVE-only collection action
//     (GitHub + Remotive/Adzuna, cached, no LLM call at all — see
//     marketIntelligenceService.collectLiveMarketData) for a caller that
//     wants fast, cheap "what's trending right now" facts (trending
//     technologies, languages, frameworks, most-demanded skills, hiring
//     trends) without paying for a full narrative generation.
//
// Existing HTTP entry point that calls this logic today and remains
// UNCHANGED and fully working: controllers/aiController.js
// (marketTrends, route POST /api/ai/market-trends).

const BaseAgent = require('../common/BaseAgent');
const { requireFields } = require('../common/validate');
const { AgentNotImplementedError } = require('../common/AgentErrors');
const marketTrendService = require('../../services/marketTrendService');
const retrievalService = require('../../services/retrievalService');
const marketIntelligenceService = require('../../services/marketIntelligenceService');

class MarketTrendAgent extends BaseAgent {
  /**
   * @param {Object} [overrides] - dependency-injection hook for tests (see scripts/testAgentImplementation.js);
   *   production wiring (agents/index.js) always constructs this agent with no arguments.
   */
  constructor(overrides = {}) {
    super({
      name: 'market-trend-agent',
      description:
        'Produces job market analysis for a role and location, combining internal RAG (prior indexed market ' +
        'analyses) with live external data (GitHub, Remotive/Adzuna): overall demand, salary bands, trending ' +
        'technologies/languages/frameworks, most-demanded skills, hiring trends, and industry insight.',
      capabilities: [
        'get-market-trends',
        'analyze-skill-demand',
        'analyze-framework-popularity',
        'analyze-industry-trends',
        'get-real-time-market-intelligence',
        'collect-live-market-data',
      ],
    });
    this._deps = { marketTrendService, retrievalService, marketIntelligenceService, ...overrides };
  }

  async execute(task, context = {}) {
    const startedAt = Date.now();
    const { action, payload = {} } = task || {};
    const { marketTrendService: market, retrievalService: retrieval, marketIntelligenceService: intelligence } = this._deps;

    // Every "view" action needs the same underlying report, so it's
    // computed once here (still exactly one aiService.getMarketTrends
    // call per invocation of this agent, same as before).
    const computeReport = async () => {
      requireFields(payload, ['role', 'location'], this.name, action);
      return market.getGroundedMarketTrends(payload.role, payload.location, { ownerId: context.userId });
    };

    switch (action) {
      case 'get-market-trends': {
        const result = await computeReport();
        return this.buildSuccess(action, result, startedAt);
      }

      case 'analyze-skill-demand': {
        const result = await computeReport();
        return this.buildSuccess(action, { trendingSkills: result.trendingSkills || [] }, startedAt);
      }

      case 'analyze-framework-popularity': {
        // Same underlying trendingSkills data as skill-demand — framework
        // popularity is skill demand narrowed to framework/library-shaped
        // entries. No separate catalog of "frameworks" exists (or should
        // exist) elsewhere in the codebase, so this filters the one
        // trending-skills list the report already produces. The report's
        // `liveMarketData.popularFrameworks` (real GitHub star counts,
        // not LLM-estimated) is surfaced alongside it as the sourced,
        // numeric counterpart to the LLM's framework-shaped skill picks.
        const result = await computeReport();
        const frameworkKeywords = ['react', 'angular', 'vue', 'next', 'express', 'django', 'flask', 'spring', 'laravel', '.net', 'node'];
        const frameworks = (result.trendingSkills || []).filter((s) =>
          frameworkKeywords.some((kw) => s.skill?.toLowerCase().includes(kw))
        );
        return this.buildSuccess(action, {
          frameworkTrends: frameworks,
          allTrendingSkills: result.trendingSkills || [],
          livePopularFrameworks: result.liveMarketData?.popularFrameworks || [],
        }, startedAt);
      }

      case 'analyze-industry-trends': {
        const result = await computeReport();
        return this.buildSuccess(action, {
          jobGrowth: result.jobGrowth,
          demandLevel: result.demandLevel,
          demandScore: result.demandScore,
          insights: result.insights || [],
          topCompanies: result.topCompanies || [],
          hiringTrends: result.liveMarketData?.hiringTrends || null,
        }, startedAt);
      }

      case 'get-real-time-market-intelligence': {
        // RAG read path only — raw retrieved matches from market_chunks,
        // no fresh generation, for callers that want prior indexed
        // intelligence specifically.
        requireFields(payload, ['role', 'location'], this.name, action);
        const { matches, context: groundingContext } = await retrieval.retrieveGroundingContext(
          'market',
          `${payload.role} job market in ${payload.location}`,
          payload.options || { limit: 5 }
        );
        return this.buildSuccess(action, { matches, groundingContext }, startedAt);
      }

      case 'collect-live-market-data': {
        // Live-only path: GitHub + Remotive/Adzuna, cached, NO LLM call.
        // This is the direct "collect trending technologies/languages/
        // frameworks/most-demanded skills/hiring trends" action the brief
        // asks for — cheap and fast enough to power a "Trending Now"
        // widget that doesn't need (or want to wait for/pay for) a full
        // narrative report.
        requireFields(payload, ['role', 'location'], this.name, action);
        const liveMarketData = await intelligence.collectLiveMarketData(payload.role, payload.location, {
          ownerId: context.userId,
        });
        return this.buildSuccess(action, { liveMarketData }, startedAt);
      }

      default:
        throw new AgentNotImplementedError(this.name, action);
    }
  }
}

module.exports = MarketTrendAgent;
