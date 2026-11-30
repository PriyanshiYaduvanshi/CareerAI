// scripts/seedLearningResources.js
//
// One-off (safely re-runnable) data-loading script: embeds every entry
// in data/learningResourceCatalog.js via the existing embedding pipeline
// (services/embeddingService.js) and upserts it into the
// `learning_resources` collection (models/LearningResource.js) through
// services/learningResourceService.js — the same "script calls a
// service, service does the real work" split scripts/setupVectorIndexes.js
// already uses.
//
// Run once per environment, AFTER scripts/setupVectorIndexes.js has
// created the vector index (embedding before the index exists still
// works — Atlas will just have nothing to search until the index is
// built — but running index setup first avoids a confusing "0 results"
// window):
//
//   node scripts/seedLearningResources.js
//
// Re-run any time data/learningResourceCatalog.js changes — every entry
// is upserted by { provider, externalId }, so this never duplicates
// existing resources.

require('dotenv').config();
const mongoose = require('mongoose');
const { LEARNING_RESOURCE_CATALOG } = require('../data/learningResourceCatalog');
const { indexLearningResources } = require('../services/learningResourceService');

const seedLearningResources = async () => {
  await mongoose.connect(process.env.MONGO_URI);

  console.log(`Embedding and upserting ${LEARNING_RESOURCE_CATALOG.length} learning resources...`);
  const { indexed, updated, failed } = await indexLearningResources(LEARNING_RESOURCE_CATALOG);

  console.log(`✅ Inserted ${indexed}, updated ${updated} learning resource(s).`);
  if (failed.length) {
    console.error(`❌ Failed to index ${failed.length} resource(s):`);
    failed.forEach((f) => console.error(`   - ${f.externalId}: ${f.error}`));
  }

  await mongoose.disconnect();
  return { indexed, updated, failed };
};

if (require.main === module) {
  seedLearningResources()
    .then(({ failed }) => process.exit(failed.length ? 1 : 0))
    .catch((err) => {
      console.error('Learning resource seeding failed:', err);
      process.exit(1);
    });
}

module.exports = { seedLearningResources };
