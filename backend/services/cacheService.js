// services/cacheService.js - generic get-or-fetch TTL cache
//
// WHY THIS FILE EXISTS
// ---------------------
// services/externalApis/*.js each call third-party APIs (GitHub, Remotive,
// Adzuna) that are rate-limited and slow relative to the rest of this
// app's request/response cycle. Every one of them needs the same
// behavior — "if I fetched this recently, reuse it; otherwise fetch,
// store, and return" — so that logic lives here once instead of being
// re-implemented per source. Backed by models/MarketDataCache.js (Mongo
// + a TTL index), not an in-memory Map, so the cache survives server
// restarts and is shared across app instances the same way every other
// piece of state in this app already is.

const crypto = require('crypto');
const MarketDataCache = require('../models/MarketDataCache');
const logger = require('../utils/logger').scope('cacheService');

/**
 * Returns the cached value for `key` if present and unexpired; otherwise
 * calls `fetchFn`, stores the result with the given TTL, and returns it.
 * A `fetchFn` failure is never masked by a stale write — nothing is
 * cached unless the fetch actually succeeds — but a **read** against the
 * cache collection itself (e.g. Mongo momentarily unreachable) degrades
 * to "just call fetchFn" rather than throwing, since a cache is an
 * optimization, not a dependency the caller should fail on.
 *
 * @param {string} key - unique cache key, e.g. 'remotive:jobs:backend-developer'
 * @param {string} source - short label for which API this came from ('github' | 'remotive' | 'adzuna')
 * @param {number} ttlSeconds - how long the cached value stays valid
 * @param {() => Promise<*>} fetchFn - called on a cache miss; its resolved value is what gets cached/returned
 * @returns {Promise<{data: *, cached: boolean, fetchedAt: Date}>}
 */
const getOrFetch = async (key, source, ttlSeconds, fetchFn) => {
  try {
    const existing = await MarketDataCache.findOne({ key });
    if (existing && existing.expiresAt > new Date()) {
      return { data: existing.data, cached: true, fetchedAt: existing.fetchedAt };
    }
  } catch (err) {
    logger.warn(`read failed for "${key}", falling through to live fetch:`, err.message);
  }

  const data = await fetchFn();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + ttlSeconds * 1000);

  try {
    await MarketDataCache.findOneAndUpdate(
      { key },
      { key, source, data, fetchedAt: now, expiresAt },
      { upsert: true, setDefaultsOnInsert: true }
    );
  } catch (err) {
    // A failed cache *write* must never fail the caller's request — the
    // freshly-fetched data is still returned, just not persisted for
    // next time.
    logger.warn(`write failed for "${key}":`, err.message);
  }

  return { data, cached: false, fetchedAt: now };
};

/** Explicitly invalidates one cache entry (e.g. from an admin/refresh action). */
const invalidate = async (key) => {
  await MarketDataCache.deleteOne({ key });
};

/**
 * Builds a short, stable, collision-resistant cache key fragment out of any
 * number of parts (strings, numbers, objects — anything JSON-serializable).
 * Used by the orchestrator's new short-TTL caches (intent classification,
 * cross-domain RAG context — see agents/orchestrator/taskRouter.js and
 * agents/orchestrator/ragContext.js) so a cache key never has to be built
 * by hand-concatenating strings, and never blows up MarketDataCache's `key`
 * field with an arbitrarily long, hard-to-index string.
 *
 * @param  {...any} parts
 * @returns {string} a 40-char hex digest
 */
const hashKey = (...parts) => {
  const serialized = parts
    .map((part) => (typeof part === 'string' ? part : JSON.stringify(part) ?? ''))
    .join('||');
  return crypto.createHash('sha1').update(serialized).digest('hex');
};

module.exports = { getOrFetch, invalidate, hashKey };
