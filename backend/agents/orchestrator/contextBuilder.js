// agents/orchestrator/contextBuilder.js
//
// WHY THIS FILE EXISTS
// ---------------------
// The chatbot should never make a candidate re-type their own resume,
// skills, or target role into the chat box when models/User.js already
// has that data from their profile — but the LLM classifier in
// taskRouter.js also shouldn't be trusted to invent values it wasn't
// given. This file is the one place that reconciles the two: it shapes
// a plain-object "profile values" view of a Mongoose User document (no
// Mongoose-specific behavior leaks past this file), and applies it to a
// task's payload ONLY for fields the classifier left empty — anything
// the person actually said in the chat (an explicit role, location,
// company, etc.) always wins over their stored profile.
//
// This module does not call any agent, does not call an AI provider, and
// does not touch the database itself (the caller — OrchestratorAgent —
// already has the User document from models/User.js; this file only
// shapes and merges plain objects). Keeping it dependency-free like this
// is what makes it trivially unit-testable without a live DB.

/**
 * @param {import('../../models/User')|null} user - a Mongoose User document, or null when unauthenticated
 * @returns {Object} plain-object view of the profile fields any catalog entry's `profileDefaults` may reference
 */
const buildProfileValues = (user) => {
  const skills = Array.isArray(user?.skills) ? user.skills : [];
  return {
    resumeText: user?.resumeText || '',
    targetJob: user?.targetJob || '',
    location: user?.location || '',
    userSkills: skills.map((s) => ({ name: s.name, proficiency: s.proficiency })),
    skillNames: skills.map((s) => s.name),
  };
};

/** @param {*} value */
const isEmptyValue = (value) =>
  value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0);

/**
 * Fills in any payload field named in `profileDefaults` that the caller left
 * empty, using the matching key from `buildProfileValues(user)`. Fields the
 * caller already set (i.e. the chat message itself specified a value) are
 * never overwritten.
 *
 * @param {Object} payload
 * @param {Object.<string, string>} profileDefaults - payload field -> profile-values key
 * @param {import('../../models/User')|null} user
 * @returns {Object} a new payload object; `payload` itself is not mutated
 */
const applyDefaults = (payload, profileDefaults, user) => {
  if (!profileDefaults) return { ...payload };
  const values = buildProfileValues(user);
  const merged = { ...payload };
  for (const [payloadField, profileField] of Object.entries(profileDefaults)) {
    if (isEmptyValue(merged[payloadField]) && !isEmptyValue(values[profileField])) {
      merged[payloadField] = values[profileField];
    }
  }
  return merged;
};

/**
 * @param {Object} payload - already run through applyDefaults()
 * @param {string[]} [requiredFields]
 * @returns {string[]} the subset of requiredFields still missing/empty
 */
const findMissingRequired = (payload, requiredFields = []) => requiredFields.filter((f) => isEmptyValue(payload[f]));

/**
 * A short, plain-text snapshot of the candidate's profile — used only to
 * give the LLM classifier in taskRouter.js enough context to decide
 * whether a value like "for a backend role" should be treated as a
 * (possibly new) target role, without ever sending the classifier the
 * candidate's full resume text (unnecessary token cost for a routing
 * decision, not a privacy boundary — the same resumeText is still sent
 * to whichever specialized agent actually needs it).
 *
 * @param {import('../../models/User')|null} user
 */
const summarizeProfile = (user) => {
  if (!user) return 'No profile on file (unauthenticated or new account).';
  const values = buildProfileValues(user);
  const parts = [];
  parts.push(values.targetJob ? `Target role: ${values.targetJob}.` : 'No target role set yet.');
  parts.push(values.location ? `Location: ${values.location}.` : 'No location set.');
  parts.push(
    values.skillNames.length ? `Known skills: ${values.skillNames.slice(0, 15).join(', ')}.` : 'No skills listed yet.'
  );
  parts.push(values.resumeText ? 'A resume is on file.' : 'No resume uploaded yet.');
  return parts.join(' ');
};

module.exports = { buildProfileValues, applyDefaults, findMissingRequired, summarizeProfile };
