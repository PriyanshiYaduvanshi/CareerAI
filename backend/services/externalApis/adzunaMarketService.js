// services/externalApis/adzunaMarketService.js
//
// WHY THIS FILE EXISTS
// ---------------------
// Adzuna is the optional SECOND job-board source (Remotive, which needs
// no key, is the default/always-on one — see remotiveMarketService.js).
// Adzuna requires a free app_id/app_key pair and is used here specifically
// for average-salary data, which Remotive's API doesn't expose. This
// module is a no-op (returns null, contributes nothing) whenever
// ADZUNA_APP_ID/ADZUNA_APP_KEY aren't configured, so the rest of the
// live-data pipeline (services/marketIntelligenceService.js) works
// out of the box on Remotive + GitHub alone and simply gets richer if a
// deployment adds Adzuna credentials.

const axios = require('axios');
const cacheService = require('../cacheService');
const { withRetry } = require('../../utils/retry');

const REQUEST_TIMEOUT_MS = 10000;
const HIRING_STATS_TTL_SECONDS = 60 * 60; // 1 hour, same cadence as Remotive job data

// Adzuna's search endpoint is scoped per country. Only the handful this
// app's target locations are likely to use are mapped; anything unmapped
// falls back to 'us' rather than failing the whole live-data collection.
const COUNTRY_CODE_MAP = {
  india: 'in', usa: 'us', 'united states': 'us', us: 'us',
  uk: 'gb', 'united kingdom': 'gb', canada: 'ca', australia: 'au',
  germany: 'de', france: 'fr', singapore: 'sg', global: 'us',
};

const isConfigured = () => Boolean(process.env.ADZUNA_APP_ID && process.env.ADZUNA_APP_KEY);

const resolveCountryCode = (location = '') => {
  const key = location.trim().toLowerCase();
  return COUNTRY_CODE_MAP[key] || 'us';
};

/**
 * Fetches job-count and average-salary stats for a role/location from
 * Adzuna's search endpoint. Returns null (rather than throwing) when
 * Adzuna isn't configured, so callers can treat "no Adzuna data" as a
 * normal, expected outcome rather than an error to handle.
 * @param {string} role
 * @param {string} location
 * @returns {Promise<{totalJobsFound: number, avgSalary: {value: number, currency: string}} | null>}
 */
const fetchHiringStats = async (role, location) => {
  if (!isConfigured()) return null;

  const country = resolveCountryCode(location);
  const { data } = await withRetry(
    () => axios.get(`https://api.adzuna.com/v1/api/jobs/${country}/search/1`, {
      params: {
        app_id: process.env.ADZUNA_APP_ID,
        app_key: process.env.ADZUNA_APP_KEY,
        what: role,
        results_per_page: 1,
        content_type: 'application/json',
      },
      timeout: REQUEST_TIMEOUT_MS,
    }),
    { label: `Adzuna hiring stats for "${role}"` }
  );

  // Adzuna's Jan 2026-era currency-by-country is stable enough to hard-map
  // for the handful of countries this app supports; a country outside the
  // map already defaulted to 'us'/USD above.
  const CURRENCY_BY_COUNTRY = { in: 'INR', us: 'USD', gb: 'GBP', ca: 'CAD', au: 'AUD', de: 'EUR', fr: 'EUR', sg: 'SGD' };

  return {
    totalJobsFound: data.count || 0,
    avgSalary: data.mean
      ? { value: Math.round(data.mean), currency: CURRENCY_BY_COUNTRY[country] || 'USD' }
      : null,
  };
};

const getHiringStats = async (role, location) => {
  if (!isConfigured()) return null;
  const key = `adzuna:hiring-stats:${role.trim().toLowerCase()}:${location.trim().toLowerCase()}`;
  const { data } = await cacheService.getOrFetch(key, 'adzuna', HIRING_STATS_TTL_SECONDS, () => fetchHiringStats(role, location));
  return data;
};

module.exports = { getHiringStats, isConfigured };
