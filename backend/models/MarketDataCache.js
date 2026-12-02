// models/MarketDataCache.js
//
// WHY THIS FILE EXISTS
// ---------------------
// The Market Trend Agent's live-data collection (GitHub API, Remotive/
// Adzuna job-board APIs — see services/externalApis/*) has to respect
// rate limits and avoid re-fetching the same facts on every request. This
// codebase has no Redis/memcached dependency and doesn't need one just
// for this: MongoDB (already the primary datastore) plus a TTL index
// gives the same "cache with automatic expiry" behavior with zero new
// infrastructure. services/cacheService.js is the only module that reads
// or writes this collection directly — everything else goes through it.
//
// One document per (source, cache key) pair. `data` is Mixed because the
// shape varies entirely by source (GitHub language counts vs. Remotive
// job listings vs. Adzuna salary stats).
const mongoose = require('mongoose');

const marketDataCacheSchema = new mongoose.Schema({
  // e.g. 'github:trending-languages', 'remotive:jobs:backend-developer'
  key: { type: String, required: true, unique: true, index: true },
  // Which external API this entry came from — diagnostics/debugging only.
  source: { type: String, required: true },
  data: { type: mongoose.Schema.Types.Mixed, required: true },
  fetchedAt: { type: Date, default: Date.now },
  // MongoDB removes a document once its TTL index field is in the past.
  // Passing { expireAfterSeconds: 0 } on the index makes Mongo treat this
  // field's own value as the absolute expiry time (rather than an offset
  // from insertion), so different cache entries can carry different TTLs.
  expiresAt: { type: Date, required: true },
}, { timestamps: true });

marketDataCacheSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model('MarketDataCache', marketDataCacheSchema, 'market_data_cache');
