// services/externalApis/githubMarketService.js
//
// WHY THIS FILE EXISTS
// ---------------------
// GitHub's Search API is used as this app's proxy for "what's trending in
// software right now": there's no official public "trending" endpoint, so
// this mirrors the well-known technique (the same one github-trending
// scrapers use) of querying `search/repositories` for repos *created*
// recently and sorting by stars — a repo with a lot of stars in a short
// window is trending by definition. That gives trending LANGUAGES (via
// the `language` field distribution across those repos) directly.
//
// Popular FRAMEWORKS aren't something GitHub's search can rank on its
// own (there's no "framework" facet), so this queries a fixed, curated
// list of framework topic tags (see FRAMEWORK_TOPICS below) and ranks
// them by total stargazer count — a reasonable, explainable popularity
// signal that doesn't require guessing what counts as a "framework" from
// free-text repo names.
//
// Every call here goes through services/cacheService.js — this module
// never calls axios more than once per cache TTL, keeping this comfortably
// within GitHub's unauthenticated 60 requests/hour limit (or the
// authenticated 5,000/hour limit if GITHUB_TOKEN is set).

const axios = require('axios');
const cacheService = require('../cacheService');
const { withRetry } = require('../../utils/retry');

const GITHUB_API_BASE = 'https://api.github.com';
const REQUEST_TIMEOUT_MS = 10000;

// How long a trending-languages / popular-frameworks snapshot stays
// cached. These are global (not role/location-specific) and genuinely
// don't move meaningfully faster than every few hours, so a longer TTL
// than the job-board data (see remotiveMarketService.js) is appropriate.
const LANGUAGES_TTL_SECONDS = 6 * 60 * 60; // 6 hours
const FRAMEWORKS_TTL_SECONDS = 6 * 60 * 60; // 6 hours

// Curated because GitHub's search API has no "is this a framework"
// facet. Deliberately spans frontend/backend/mobile so popularity isn't
// skewed toward one ecosystem.
const FRAMEWORK_TOPICS = [
  'react', 'vue', 'angular', 'svelte', 'nextjs', 'nuxt',
  'express', 'django', 'flask', 'fastapi', 'spring-boot',
  'laravel', 'dotnet', 'nestjs', 'flutter', 'react-native',
];

const githubHeaders = () => {
  const headers = { Accept: 'application/vnd.github+json', 'User-Agent': 'ai-job-platform-market-trend-agent' };
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  return headers;
};

/**
 * Fetches recently-created, highly-starred repositories and aggregates
 * them by primary language to approximate "trending programming
 * languages" right now.
 * @returns {Promise<Array<{language: string, repoCount: number}>>}
 */
const fetchTrendingLanguages = async () => {
  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10); // last 30 days
  const { data } = await withRetry(
    () => axios.get(`${GITHUB_API_BASE}/search/repositories`, {
      params: { q: `created:>${since} stars:>100`, sort: 'stars', order: 'desc', per_page: 100 },
      headers: githubHeaders(),
      timeout: REQUEST_TIMEOUT_MS,
    }),
    { label: 'GitHub trending-languages search' }
  );

  const counts = {};
  for (const repo of data.items || []) {
    if (!repo.language) continue;
    counts[repo.language] = (counts[repo.language] || 0) + 1;
  }

  return Object.entries(counts)
    .map(([language, repoCount]) => ({ language, repoCount }))
    .sort((a, b) => b.repoCount - a.repoCount)
    .slice(0, 15);
};

/**
 * Fetches stargazer counts for a fixed set of framework topics and ranks
 * them, approximating current framework popularity.
 * @returns {Promise<Array<{name: string, stars: number}>>}
 */
const fetchPopularFrameworks = async () => {
  const results = await Promise.all(
    FRAMEWORK_TOPICS.map(async (topic) => {
      try {
        const { data } = await withRetry(
          () => axios.get(`${GITHUB_API_BASE}/search/repositories`, {
            params: { q: `topic:${topic}`, sort: 'stars', order: 'desc', per_page: 1 },
            headers: githubHeaders(),
            timeout: REQUEST_TIMEOUT_MS,
          }),
          { label: `GitHub framework topic "${topic}"`, retries: 1 }
        );
        const top = data.items?.[0];
        return { name: topic, stars: top?.stargazers_count || 0 };
      } catch (err) {
        // One bad/rate-limited topic query shouldn't blank out the rest.
        console.warn(`githubMarketService: framework topic "${topic}" failed:`, err.message);
        return { name: topic, stars: 0 };
      }
    })
  );

  return results.filter((r) => r.stars > 0).sort((a, b) => b.stars - a.stars);
};

/** Cached wrapper around fetchTrendingLanguages(). */
const getTrendingLanguages = async () => {
  const { data } = await cacheService.getOrFetch(
    'github:trending-languages',
    'github',
    LANGUAGES_TTL_SECONDS,
    fetchTrendingLanguages
  );
  return data;
};

/** Cached wrapper around fetchPopularFrameworks(). */
const getPopularFrameworks = async () => {
  const { data } = await cacheService.getOrFetch(
    'github:popular-frameworks',
    'github',
    FRAMEWORKS_TTL_SECONDS,
    fetchPopularFrameworks
  );
  return data;
};

module.exports = { getTrendingLanguages, getPopularFrameworks };
