// models/MarketSnapshot.js
//
// WHY THIS FILE EXISTS
// ---------------------
// services/marketIntelligenceService.js collects structured live data
// (trending technologies/languages, popular frameworks, most-demanded
// skills, hiring trends) from the GitHub and Remotive/Adzuna APIs. Two
// different things need to happen with that structured result, and this
// model is only responsible for one of them:
//
//   1. It's embedded as text and indexed into market_chunks (see
//      models/MarketChunk.js / services/chunkService.indexMarketText) so
//      it's retrievable as unstructured RAG grounding context.
//   2. It's ALSO stored here, as-is, structured and queryable — e.g. "show
//      me how the most-demanded skills for Backend Developer changed over
//      the last 3 collections" is a plain Mongo query against this
//      collection, not something you can do against embedded chunk text.
//
// This is the "Store results in MongoDB" half of the live-data pipeline;
// MarketChunk is the "generate embeddings / enable RAG" half. Every
// collection run (whether triggered by a real user request or a future
// scheduled refresh) writes one document here, so this collection is
// also the historical record of how the market looked at each point in
// time.
const mongoose = require('mongoose');

const marketSnapshotSchema = new mongoose.Schema({
  role: { type: String, required: true, index: true },
  location: { type: String, required: true, index: true },

  trendingTechnologies: [{
    name: String,
    mentions: Number,
    source: String, // 'github' | 'remotive'
  }],
  trendingLanguages: [{
    language: String,
    repoCount: Number,
  }],
  popularFrameworks: [{
    name: String,
    stars: Number,
  }],
  mostDemandedSkills: [{
    skill: String,
    mentions: Number,
    percentOfJobs: Number,
  }],
  hiringTrends: {
    totalJobsFound: Number,
    byCategory: [{ category: String, count: Number }],
    recentPostings7d: Number,
    avgSalary: {
      value: Number,
      currency: String,
    },
  },

  // Which external APIs actually contributed to this snapshot — a source
  // that was unreachable/unconfigured is simply absent, not an error (see
  // services/marketIntelligenceService.js's per-source try/catch).
  sources: [{ type: String, enum: ['github', 'remotive', 'adzuna'] }],

  fetchedAt: { type: Date, default: Date.now, index: true },
}, { timestamps: true });

marketSnapshotSchema.index({ role: 1, location: 1, fetchedAt: -1 });

module.exports = mongoose.model('MarketSnapshot', marketSnapshotSchema, 'market_snapshots');
