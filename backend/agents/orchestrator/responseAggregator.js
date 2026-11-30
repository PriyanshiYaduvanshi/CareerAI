// agents/orchestrator/responseAggregator.js
//
// WHY THIS FILE EXISTS
// ---------------------
// When the Orchestrator dispatches to more than one specialized agent —
// `executeParallel` (e.g. "compare my resume and show me the market for
// this role") or a named `flows.js` chain — each agent independently
// returns its own structured `AgentResult.data`. Two agents can easily
// mention the same fact in different shapes (Skill Gap Agent's
// `missingSkills[].skill` and Market Trend Agent's `trendingSkills[].skill`
// both naming "Docker", or two agents both surfacing a "Node.js" strength).
// Handed to the LLM as-is, that duplication tends to survive straight
// into the final chat reply as repeated bullet points.
//
// This module is the "collect outputs -> merge -> de-duplicate" step
// requested for the Orchestrator, kept separate from replyComposer.js so
// it stays pure, synchronous, and easy to unit test without any AI call:
//   1. `cleanAgentData` — de-duplicates repeats *within* a single agent's
//      own output (defensive; some agents already de-dupe, this makes it
//      universal).
//   2. `aggregateResults` — de-duplicates *across* agents by pooling every
//      known "list of facts" style field (skills, companies, jobs, free-
//      text insights/recommendations) into single merged, de-duplicated
//      buckets that replyComposer.js can hand to the AI as the source of
//      truth, instead of asking the AI to spot the overlap itself.
//
// Nothing here calls an AI provider — see utils/aiService.js#callAI
// (Gemini primary, Groq fallback) for that; this module only prepares
// cleaner input for it.

/** Lowercase + trim, so "Node.js", "node.js ", "NODE.JS" all collapse to one entry. */
const normalizeKey = (value) => String(value ?? '').trim().toLowerCase();

/**
 * De-duplicates an array of plain strings, case/whitespace-insensitively,
 * keeping the first-seen casing and original order.
 * @param {Array<string>} items
 * @returns {Array<string>}
 */
const dedupeStrings = (items) => {
  if (!Array.isArray(items)) return [];
  const seen = new Set();
  const out = [];
  for (const item of items) {
    if (typeof item !== 'string' || !item.trim()) continue;
    const key = normalizeKey(item);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item.trim());
  }
  return out;
};

// Field names, in priority order, used to find a stable identity for an
// object inside a list of objects (skills, jobs, questions, ...). The
// first present, non-empty field wins.
const IDENTITY_FIELDS = ['jobId', '_id', 'id', 'skill', 'name', 'title', 'question', 'company'];

const identityOf = (obj) => {
  for (const field of IDENTITY_FIELDS) {
    if (obj && obj[field] != null && String(obj[field]).trim()) {
      return `${field}:${normalizeKey(obj[field])}`;
    }
  }
  // No recognizable identity field — fall back to a full-content key so
  // truly distinct objects never collide, while byte-for-byte repeats
  // (the actual duplicate case) still merge.
  try {
    return `json:${JSON.stringify(obj)}`;
  } catch {
    return `ref:${String(obj)}`;
  }
};

/**
 * "Richer object wins" merge: when two entries share an identity, keep
 * whichever has more populated fields (e.g. a skill-gap entry with
 * `priority`/`reason`/`timeToLearn` beats a bare `{ skill: "Docker" }`
 * mention from elsewhere), and fill any gaps from the other.
 */
const mergeRicherObject = (a, b) => {
  const aFields = Object.keys(a || {}).filter((k) => a[k] != null && a[k] !== '').length;
  const bFields = Object.keys(b || {}).filter((k) => b[k] != null && b[k] !== '').length;
  const [primary, secondary] = aFields >= bFields ? [a, b] : [b, a];
  return { ...secondary, ...primary };
};

/**
 * De-duplicates an array of objects by their best-guess identity field,
 * merging duplicates into the richer entry rather than just dropping one.
 * @param {Array<Object>} items
 * @returns {Array<Object>}
 */
const dedupeObjects = (items) => {
  if (!Array.isArray(items)) return [];
  const byKey = new Map();
  const order = [];
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const key = identityOf(item);
    if (byKey.has(key)) {
      byKey.set(key, mergeRicherObject(byKey.get(key), item));
    } else {
      byKey.set(key, item);
      order.push(key);
    }
  }
  return order.map((key) => byKey.get(key));
};

/**
 * De-dupes any array, dispatching to the string or object strategy based
 * on its actual contents. Mixed arrays keep string items de-duped
 * separately from object items.
 * @param {Array<*>} items
 */
const dedupeArray = (items) => {
  if (!Array.isArray(items) || !items.length) return items;
  const strings = items.filter((i) => typeof i === 'string');
  const objects = items.filter((i) => i && typeof i === 'object' && !Array.isArray(i));
  const rest = items.filter((i) => typeof i !== 'string' && !(i && typeof i === 'object' && !Array.isArray(i)));
  if (strings.length === items.length) return dedupeStrings(items);
  if (objects.length === items.length) return dedupeObjects(items);
  // Mixed-type array (rare/unexpected shape) — de-dupe each slice, keep original relative order best-effort.
  return [...dedupeStrings(strings), ...dedupeObjects(objects), ...rest];
};

/**
 * Deep-clones an agent's `data` payload while de-duplicating every array
 * found anywhere inside it (top-level or nested). Non-array values are
 * left completely untouched — this never changes numbers, scores, or
 * narrative text, only removes repeated list entries.
 * @param {*} data
 * @returns {*}
 */
const cleanAgentData = (data) => {
  if (Array.isArray(data)) {
    return dedupeArray(data.map(cleanAgentData));
  }
  if (data && typeof data === 'object') {
    const out = {};
    for (const [key, value] of Object.entries(data)) {
      out[key] = cleanAgentData(value);
    }
    return out;
  }
  return data;
};

// Known field names, grouped by what concept they represent, used to pool
// facts that different agents express under different keys (e.g. Skill
// Gap Agent's `missingSkills`/`strongSkills` vs. Market Trend Agent's
// `trendingSkills`) into one merged, de-duplicated bucket per concept.
const CONCEPT_FIELDS = {
  skills: ['missingSkills', 'strongSkills', 'trendingSkills', 'skills', 'skillsPracticed', 'skillsTargeted', 'matchedRequiredSkills', 'missingRequiredSkills'],
  companies: ['topCompanies'],
  insights: ['insights', 'topRecommendations', 'recommendations', 'strengths', 'improvements', 'expectedOutcomes'],
  jobs: ['jobs', 'topMatches'],
};

/** Extracts a display name/label from a mixed string-or-object list entry, for the merged-facts summary. */
const labelOf = (entry) => {
  if (typeof entry === 'string') return entry;
  if (entry && typeof entry === 'object') {
    return entry.skill || entry.name || entry.title || entry.company || null;
  }
  return null;
};

/**
 * Collects every successful agent's `data[field]` for each field name
 * belonging to a concept, flattens them across agents, and de-duplicates
 * the result into one merged list of plain labels.
 * @param {Array<{data: Object}>} cleanedSuccessful
 * @param {Array<string>} fieldNames
 */
const mergeConcept = (cleanedSuccessful, fieldNames) => {
  const pooled = [];
  for (const result of cleanedSuccessful) {
    for (const field of fieldNames) {
      const value = result?.data?.[field];
      if (Array.isArray(value)) pooled.push(...value);
    }
  }
  const labels = pooled.map(labelOf).filter(Boolean);
  return dedupeStrings(labels);
};

/**
 * The main entry point: takes the raw `AgentResult[]` the Orchestrator
 * already collected (from `executeSingle`/`executeSequential`/
 * `executeParallel`), and returns everything replyComposer.js needs to
 * build one coherent, non-redundant reply.
 *
 * @param {Array<import('../common/AgentTypes').AgentResult>} results
 * @returns {{
 *   successful: Array<import('../common/AgentTypes').AgentResult>,
 *   failed: Array<import('../common/AgentTypes').AgentResult>,
 *   mergedFacts: { skills: string[], companies: string[], insights: string[], jobs: string[] }
 * }}
 */
const aggregateResults = (results = []) => {
  const safeResults = Array.isArray(results) ? results : [];

  // Step 1: de-dupe within each agent's own output first.
  const cleaned = safeResults.map((r) => (r ? { ...r, data: r.success ? cleanAgentData(r.data) : r.data } : r)).filter(Boolean);

  const successful = cleaned.filter((r) => r.success);
  const failed = cleaned.filter((r) => !r.success);

  // Step 2: merge + de-dupe across agents, per concept, so overlapping
  // facts from different agents collapse into one list instead of
  // appearing once per agent in the final reply.
  const mergedFacts = Object.fromEntries(
    Object.entries(CONCEPT_FIELDS).map(([concept, fieldNames]) => [concept, mergeConcept(successful, fieldNames)])
  );

  return { successful, failed, mergedFacts };
};

module.exports = {
  dedupeStrings,
  dedupeObjects,
  dedupeArray,
  cleanAgentData,
  aggregateResults,
};
