// services/externalApis/remotiveMarketService.js
//
// WHY THIS FILE EXISTS
// ---------------------
// Remotive's public job-board API (https://remotive.com/api/remote-jobs)
// needs no API key, so it's this app's default/always-on source for
// "what's actually being hired for right now" — most-demanded skills
// (by scanning live job titles/tags/descriptions against the same skill
// vocabulary utils/atsScoring.js already scores resumes against) and
// hiring-trend counts (postings per category, postings in the last 7
// days). Adzuna (services/externalApis/adzunaMarketService.js) is the
// optional second source, used when the deployment has app credentials
// for it, for salary-band data Remotive doesn't expose.

const axios = require('axios');
const cacheService = require('../cacheService');
const { ALL_SKILLS } = require('../../utils/atsScoring');
const { withRetry } = require('../../utils/retry');

const REMOTIVE_API_BASE = 'https://remotive.com/api/remote-jobs';
const REQUEST_TIMEOUT_MS = 10000;

// Per-role job listings move faster than GitHub's language/framework
// snapshot (new postings appear throughout the day), so a shorter TTL.
const JOBS_TTL_SECONDS = 60 * 60; // 1 hour

const cacheKeyForRole = (role) => `remotive:jobs:${role.trim().toLowerCase().replace(/\s+/g, '-')}`;

/**
 * Fetches live remote job postings matching `role`, cached per role.
 * @param {string} role
 * @returns {Promise<Array<Object>>} raw Remotive job objects
 */
const fetchJobsForRole = async (role) => {
  const { data } = await withRetry(
    () => axios.get(REMOTIVE_API_BASE, {
      params: { search: role, limit: 100 },
      timeout: REQUEST_TIMEOUT_MS,
    }),
    { label: `Remotive jobs for "${role}"` }
  );
  return data.jobs || [];
};

const getJobsForRole = async (role) => {
  const { data } = await cacheService.getOrFetch(
    cacheKeyForRole(role),
    'remotive',
    JOBS_TTL_SECONDS,
    () => fetchJobsForRole(role)
  );
  return data;
};

/**
 * Scans job titles/tags/descriptions for mentions of known skills (the
 * same SKILL_TAXONOMY vocabulary atsScoring.js scores resumes against)
 * and ranks them by how many distinct job postings mention each one.
 * @param {Array<Object>} jobs - Remotive job objects
 * @returns {Array<{skill: string, mentions: number, percentOfJobs: number}>}
 */
const deriveMostDemandedSkills = (jobs) => {
  if (!jobs.length) return [];

  const counts = {};
  for (const job of jobs) {
    // Strip HTML tags from Remotive's rich-text description before
    // matching, so e.g. a `<div class="react-wrapper">` attribute never
    // counts as a "React" mention.
    const haystack = [
      job.title,
      ...(job.tags || []),
      String(job.description || '').replace(/<[^>]*>/g, ' '),
    ].join(' ').toLowerCase();

    for (const skill of ALL_SKILLS) {
      const escaped = skill.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const re = new RegExp(`(?:^|[^a-z0-9+#.])${escaped}(?:$|[^a-z0-9+#.])`, 'i');
      if (re.test(haystack)) counts[skill] = (counts[skill] || 0) + 1;
    }
  }

  return Object.entries(counts)
    .map(([skill, mentions]) => ({
      skill,
      mentions,
      percentOfJobs: Math.round((mentions / jobs.length) * 100),
    }))
    .sort((a, b) => b.mentions - a.mentions)
    .slice(0, 20);
};

/**
 * Aggregates hiring-trend signals out of a set of job postings: total
 * volume, breakdown by Remotive's own job category, and how many were
 * published in the last 7 days as a freshness/momentum indicator.
 * @param {Array<Object>} jobs
 * @returns {{totalJobsFound: number, byCategory: Array<{category: string, count: number}>, recentPostings7d: number}}
 */
const deriveHiringTrends = (jobs) => {
  const categoryCounts = {};
  let recentPostings7d = 0;
  const sevenDaysAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;

  for (const job of jobs) {
    const category = job.category || 'Uncategorized';
    categoryCounts[category] = (categoryCounts[category] || 0) + 1;

    const publishedAt = job.publication_date ? new Date(job.publication_date).getTime() : NaN;
    if (!Number.isNaN(publishedAt) && publishedAt >= sevenDaysAgo) recentPostings7d += 1;
  }

  const byCategory = Object.entries(categoryCounts)
    .map(([category, count]) => ({ category, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 10);

  return { totalJobsFound: jobs.length, byCategory, recentPostings7d };
};

module.exports = { getJobsForRole, deriveMostDemandedSkills, deriveHiringTrends };
