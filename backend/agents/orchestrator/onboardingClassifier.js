// agents/orchestrator/onboardingClassifier.js
//
// WHY THIS FILE EXISTS
// ---------------------
// careerOnboarding.js's `ask-role` stage used to accept ANY non-empty,
// non-greeting reply as the target role verbatim -- so "I need to ask
// something" or "how does this work?" got silently stored as a job
// title (session.targetRole), and later even persisted to
// user.targetJob by OrchestratorAgent._runOnboardingStep. This file
// classifies a candidate's reply into one of three buckets BEFORE
// careerOnboarding.js decides what to do with it:
//
//   - "role"        -> an actual job title, proceed exactly as before.
//   - "question"     -> a real question with content, e.g. "how does
//                        this work?" -- the caller should answer it and
//                        re-prompt for the role; onboarding stage stays
//                        put.
//   - "intent_only"  -> "I need to ask something" / "can I ask you
//                        something?" -- no actual question yet, just
//                        invite it and re-prompt; onboarding stage
//                        stays put.
//
// Kept OUT of careerOnboarding.js on purpose so that file stays
// dependency-free/DB-free per its own header comment. This module is
// the only piece allowed to call utils/aiService.js on onboarding's
// behalf. OrchestratorAgent.js (the only caller of runOnboardingTurn)
// injects `classifyRoleInput` into it as a parameter -- the exact same
// dependency-injection shape careerReportFlow.js already uses for
// `executeSingle`, so careerOnboarding.js never has to require an AI
// module directly and stays trivially unit-testable without a network
// call.
//
// A cheap regex pre-filter runs first and skips the AI call entirely
// for the obvious cases (anything ending in "?", or starting with a
// common question phrase, or matching a small set of "I want to
// ask..." patterns) -- this keeps the common cases free/instant and
// only spends an AI call on genuinely ambiguous input. On any AI
// failure this fails OPEN to "role" (today's exact behavior) so
// onboarding can never break or hang because of this check.

const aiService = require('../../utils/aiService');
const { scoped } = require('../common/agentLogger');

const logger = scoped('onboardingClassifier');

// Starts with an obvious question word/phrase.
const QUESTION_PREFIX_RE =
  /^(what|how|why|when|where|who|which|can you|could you|can i|could i|do you|does it|will you|would you|tell me|explain|is it|is this|are you)\b/i;

// "I have/need/want [to ask] a/one question", "I need to ask
// something", "can I ask...", "got a question", "one question" --
// stating intent to ask WITHOUT an actual question in the same
// message. Deliberately narrow (anchored) so it doesn't accidentally
// swallow real questions that happen to start similarly. Written as
// separate patterns (tested with .some()) rather than one packed
// alternation -- much easier to verify each phrasing independently and
// add more later without risking the whole thing.
const INTENT_ONLY_PATTERNS = [
  /^i (have|need|want)( to ask)? (a|one) question\b/i,
  /^i (have|need|want) to ask( you)? something\b/i,
  /^(can|could|may) i ask( you)?( something| a question)?\??$/i,
  /^(got|there'?s) a question\b/i,
  /^one question\b/i,
];

const isIntentOnly = (trimmed) => INTENT_ONLY_PATTERNS.some((re) => re.test(trimmed));

/**
 * Cheap, free, no-AI-call heuristic -- catches the obvious cases.
 * @param {string} text
 * @returns {'role'|'question'|'intent_only'|null} null = ambiguous, ask the LLM
 */
const heuristicClassify = (text) => {
  const trimmed = text.trim();

  if (isIntentOnly(trimmed)) return 'intent_only';

  if (trimmed.endsWith('?')) {
    // Clearly phrased as a question, or long enough that it's very
    // unlikely to be a job title someone typed with a stray "?".
    if (QUESTION_PREFIX_RE.test(trimmed) || trimmed.length > 12) return 'question';
    return null; // e.g. a short ambiguous "?" -- let the LLM decide
  }

  if (QUESTION_PREFIX_RE.test(trimmed)) return 'question';

  return null; // ambiguous -- let the LLM decide
};

const CLASSIFY_PROMPT = (text) => `The user is being asked "What job role are you targeting?" as the first step of a career-coaching chatbot.
They replied: "${text}"

Classify their reply as exactly ONE of:
- role: an actual job title/role, e.g. "backend developer", "data analyst", "senior product manager"
- question: they are asking something specific with real content, e.g. "how does this work?", "what can you do?"
- intent_only: they are saying they want to ask something but have not actually asked it yet, e.g. "I need to ask something", "can I ask you a question?"

Respond with exactly one word, lowercase: role, question, or intent_only.`;

/**
 * @param {string} text - the candidate's raw reply to "what role are you targeting?"
 * @returns {Promise<'role'|'question'|'intent_only'>}
 */
const classifyRoleInput = async (text) => {
  const heuristic = heuristicClassify(text);
  if (heuristic) return heuristic;

  try {
    const raw = await aiService.callAI(CLASSIFY_PROMPT(text));
    const cleaned = String(raw || '').trim().toLowerCase();
    if (cleaned.startsWith('question')) return 'question';
    if (cleaned.startsWith('intent_only') || cleaned.startsWith('intent-only') || cleaned.startsWith('intent only')) {
      return 'intent_only';
    }
    return 'role';
  } catch (err) {
    // AI provider unavailable -- fail open to the ORIGINAL behavior
    // (treat as role) so onboarding never breaks/hangs on this check.
    logger.warn('classification failed, defaulting to "role" (fail-open)', err.message);
    return 'role';
  }
};

module.exports = { classifyRoleInput, heuristicClassify };
