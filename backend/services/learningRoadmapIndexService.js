// services/learningRoadmapIndexService.js
//
// WHY THIS FILE EXISTS
// ---------------------
// controllers/aiController.js's learningRoadmap() best-effort indexes
// every generated roadmap into learning_chunks (RAG write path) using a
// small text-composition helper (buildRoadmapIndexText) so future
// learning-roadmap/interview-prep calls can retrieve real prior roadmap
// content instead of none. The Learning Roadmap Agent
// (agents/learningRoadmapAgent/LearningRoadmapAgent.js) needs that exact
// same indexing behavior for its 'generate-learning-roadmap' action, so
// it's extracted here rather than copied.
//
// Pure extraction: indexRoadmapResult() below has the exact same section
// composition (Summary / Phase N / Course / Outcome — the headings
// utils/textChunker.js's 'learning' domain expects) and the same
// best-effort try/catch (a failure here never blocks the caller) that
// used to live inline in aiController.js. controllers/aiController.js was
// updated to call this function instead of containing the logic
// directly — response shape and behavior are unchanged.

const chunkService = require('./chunkService');
const { runInBackground } = require('../utils/backgroundTask');

// Composes the generated roadmap under the same section headings
// utils/textChunker.js's 'learning' domain knows how to detect (Summary /
// Phase N / Course / Outcome), so each phase and its courses land in
// their own chunk instead of the whole roadmap being treated as one blob.
const buildRoadmapIndexText = (result) => {
  const parts = [`Summary\n${result.roadmapTitle}. ${result.summary}`];
  for (const phase of result.phases || []) {
    const courseLines = (phase.courses || []).map((c) => `Course: ${c.title} (${c.provider}, ${c.cost})`).join('\n');
    parts.push(
      `Phase ${phase.phase}\n${phase.title} — ${phase.milestoneGoal}\nSkills: ${(phase.skillsTargeted || []).join(', ')}\n${courseLines}`
    );
  }
  if (result.expectedOutcomes?.length) {
    parts.push(`Outcome\n${result.expectedOutcomes.join(' ')}`);
  }
  return parts.join('\n\n');
};

/**
 * Best-effort indexes a generated roadmap result for future retrieval.
 * Runs in the background — never blocks the caller and never throws —
 * since roadmaps are computed on demand and never persisted as their
 * own document (sourceId is synthetic, not a real ObjectId).
 *
 * @param {Object} result - aiService.generateLearningRoadmap() output
 * @param {string} targetRole
 * @param {string} ownerId
 */
const indexRoadmapResult = (result, targetRole, ownerId) => {
  runInBackground(() => chunkService.indexLearningText(buildRoadmapIndexText(result), {
    sourceId: `${ownerId}:${targetRole}:${Date.now()}`,
    owner: ownerId,
    metadata: { targetRole, totalDurationWeeks: result.totalDurationWeeks },
  }), 'learning roadmap RAG indexing');
};

module.exports = { indexRoadmapResult, buildRoadmapIndexText };
