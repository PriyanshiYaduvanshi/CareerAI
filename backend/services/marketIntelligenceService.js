// services/marketIntelligenceService.js
//
// WHY THIS FILE EXISTS
// ---------------------
// This is the one place the Market Trend Agent's five "collect"
// responsibilities (trending technologies, trending languages, popular
// frameworks, most-demanded skills, hiring trends) get assembled from the
// three external API clients (services/externalApis/{github,remotive,
// adzuna}MarketService.js) into one normalized shape, then durably
// recorded two different ways:
//
//   1. models/MarketSnapshot.js — the structured result, as-is, so it's
//      queryable/chartable and forms a historical time series.
//   2. market_chunks (via services/chunkService.indexMarketText) — the
//      same result rendered as text and embedded, so it's retrievable as
//      RAG grounding context by services/retrievalService.js the next
//      time anyone (a fresh collection run, or the LLM-generated report
//      in services/marketTrendService.js) asks about this role.
//
// Each external source is fetched inside its own try/catch: GitHub being
// rate-limited, Remotive being briefly down, or Adzuna not being
// configured at all must never take down the other two — the collected
// result simply omits whatever source failed and records which sources
// *did* contribute in `sources`.

const githubMarketService = require('./externalApis/githubMarketService');
const remotiveMarketService = require('./externalApis/remotiveMarketService');
const adzunaMarketService = require('./externalApis/adzunaMarketService');
const chunkService = require('./chunkService');
const MarketSnapshot = require('../models/MarketSnapshot');
const { runInBackground } = require('../utils/backgroundTask');
const logger = require('../utils/logger').scope('marketIntelligenceService');

/**
 * Renders a normalized live-data result as text under the section
 * headings utils/textChunker.js's 'market' domain now recognizes
 * (technologies / languages / frameworks / hiring — see that file),
 * so it chunks and indexes the same way the LLM-generated narrative
 * report already does (see marketTrendService.buildMarketIndexText).
 *
 * Each section is written as a full sentence, not a bare comma-list, for
 * two reasons: it reads better as retrieved RAG grounding context (a
 * sentence, not a fragment, embeds/matches more naturally), and it
 * guarantees section content stays above textChunker's MIN_CHUNK_CHARS
 * (40) floor even when a source only returned one or two items — a bare
 * list like "Rust (42 new repos), Go (30 new repos)" can fall under that
 * floor and get silently dropped as a "near-empty fragment" otherwise.
 */
const buildLiveMarketIndexText = (role, location, live) => [
  live.trendingTechnologies.length
    ? `Trending technologies\nAcross GitHub and current job listings, the technologies gaining the most traction right now are: ${live.trendingTechnologies.map((t) => `${t.name} (${t.mentions} mentions, source: ${t.source})`).join(', ')}.`
    : '',
  live.trendingLanguages.length
    ? `Trending programming languages\nBased on recently-created, highly-starred GitHub repositories, the trending programming languages are: ${live.trendingLanguages.map((l) => `${l.language} (${l.repoCount} new repos)`).join(', ')}.`
    : '',
  live.popularFrameworks.length
    ? `Popular frameworks\nRanked by GitHub stargazer count, the most popular frameworks/libraries right now are: ${live.popularFrameworks.map((f) => `${f.name} (${f.stars.toLocaleString()} stars)`).join(', ')}.`
    : '',
  live.mostDemandedSkills.length
    ? `Most demanded skills\nScanning current job postings for "${role}", the most-mentioned skills are: ${live.mostDemandedSkills.map((s) => `${s.skill} (${s.percentOfJobs}% of listings)`).join(', ')}.`
    : '',
  `Hiring trends\nFor "${role}" in ${location}: ${live.hiringTrends.totalJobsFound} open remote listings found` +
    `${live.hiringTrends.recentPostings7d ? `, ${live.hiringTrends.recentPostings7d} posted in the last 7 days` : ''}` +
    `${live.hiringTrends.avgSalary ? `, average salary ${live.hiringTrends.avgSalary.value} ${live.hiringTrends.avgSalary.currency}` : ''}.` +
    `${live.hiringTrends.byCategory.length ? ` Top categories: ${live.hiringTrends.byCategory.slice(0, 5).map((c) => `${c.category} (${c.count})`).join(', ')}.` : ''}`,
].filter(Boolean).join('\n\n');

/**
 * Collects live market intelligence for a role/location by calling all
 * configured external sources in parallel, normalizing their output, and
 * persisting the result (both structurally, in MarketSnapshot, and as
 * embedded text, in market_chunks). Every individual source is
 * best-effort; this function only throws if EVERY source fails (nothing
 * useful was collected at all).
 *
 * @param {string} role
 * @param {string} location
 * @param {Object} [opts]
 * @param {string} [opts.ownerId] - user id to attribute the indexed chunk to (mirrors marketTrendService's ownerId)
 * @returns {Promise<Object>} normalized live market data (see shape below)
 */
const collectLiveMarketData = async (role, location, opts = {}) => {
  const { ownerId } = opts;
  const sources = [];

  const [languagesResult, frameworksResult, jobsResult, adzunaResult] = await Promise.allSettled([
    githubMarketService.getTrendingLanguages(),
    githubMarketService.getPopularFrameworks(),
    remotiveMarketService.getJobsForRole(role),
    adzunaMarketService.getHiringStats(role, location),
  ]);

  const trendingLanguages = languagesResult.status === 'fulfilled' ? languagesResult.value : [];
  if (languagesResult.status === 'rejected') {
    logger.error('GitHub trending-languages fetch failed:', languagesResult.reason?.message);
  }

  const popularFrameworks = frameworksResult.status === 'fulfilled' ? frameworksResult.value : [];
  if (frameworksResult.status === 'rejected') {
    logger.error('GitHub popular-frameworks fetch failed:', frameworksResult.reason?.message);
  }

  // GitHub is credited as a contributing source if either of its two
  // calls came back — a caller only cares "did GitHub data make it into
  // this result at all", not which specific facet succeeded.
  if (languagesResult.status === 'fulfilled' || frameworksResult.status === 'fulfilled') sources.push('github');

  const jobs = jobsResult.status === 'fulfilled' ? jobsResult.value : [];
  let mostDemandedSkills = [];
  let hiringTrends = { totalJobsFound: 0, byCategory: [], recentPostings7d: 0 };
  if (jobsResult.status === 'fulfilled') {
    sources.push('remotive');
    mostDemandedSkills = remotiveMarketService.deriveMostDemandedSkills(jobs);
    hiringTrends = remotiveMarketService.deriveHiringTrends(jobs);
  } else {
    logger.error('Remotive fetch failed:', jobsResult.reason?.message);
  }

  const adzunaStats = adzunaResult.status === 'fulfilled' ? adzunaResult.value : null;
  if (adzunaStats) {
    sources.push('adzuna');
    hiringTrends = { ...hiringTrends, totalJobsFound: adzunaStats.totalJobsFound || hiringTrends.totalJobsFound, avgSalary: adzunaStats.avgSalary };
  }

  if (!sources.length) {
    throw new Error('All external market-data sources failed (GitHub, Remotive, Adzuna) — no live data collected.');
  }

  // "Trending technologies" is deliberately its own top-level facet,
  // distinct from "trending languages"/"popular frameworks": it's the
  // union of both, re-ranked by a single combined signal, for a caller
  // that just wants "what's hot right now" without caring whether it's a
  // language or a framework.
  const trendingTechnologies = [
    ...trendingLanguages.map((l) => ({ name: l.language, mentions: l.repoCount, source: 'github' })),
    ...popularFrameworks.slice(0, 10).map((f) => ({ name: f.name, mentions: Math.round(f.stars / 1000), source: 'github' })),
  ].sort((a, b) => b.mentions - a.mentions).slice(0, 15);

  const live = { trendingTechnologies, trendingLanguages, popularFrameworks, mostDemandedSkills, hiringTrends, sources, fetchedAt: new Date() };

  // Persist the structured snapshot — best-effort, runs in the background
  // so a slow/unavailable write never adds latency to this response.
  runInBackground(
    () => MarketSnapshot.create({ role, location, ...live }),
    'MarketSnapshot persistence'
  );

  // Embed and index for RAG — same best-effort, background pattern.
  runInBackground(
    () => chunkService.indexMarketText(buildLiveMarketIndexText(role, location, live), {
      sourceId: `live:${role}:${location}:${Date.now()}`,
      owner: ownerId,
      metadata: { targetRole: role, location, kind: 'live_market_data', sources },
    }),
    'live market data RAG indexing'
  );

  return live;
};

module.exports = { collectLiveMarketData, buildLiveMarketIndexText };
