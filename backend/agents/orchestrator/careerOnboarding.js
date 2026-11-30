// agents/orchestrator/careerOnboarding.js
//
// WHY THIS FILE EXISTS
// ---------------------
// Guided "career onboarding" wizard the chatbot runs before a candidate's
// message reaches normal intent classification (taskRouter.js): on the
// first open of a career session it asks for the candidate's target
// role, then either offers to reuse the resume already on file or asks
// for a new one to be uploaded — through the SAME upload+analyze
// pipeline the Resume page already uses (routes/resume.js ->
// controllers/resumeController.js -> POST /api/resume/analyze), never a
// second copy of that logic (see OrchestratorAgent.js's
// `_finishOnboardingWithUpload`, which is only told the upload already
// succeeded — it never performs the upload itself).
//
// This module is dependency-free and DB-free on purpose, the same rule
// contextBuilder.js follows: OrchestratorAgent.js is the only thing that
// reads/writes the User document; this file only decides what stage
// comes next and what to say, given plain values the caller already has.
//
// SESSION SHAPE (owned by the client, sent back on every request exactly
// like `context.history` already is — there is no server-side chat
// session store in this codebase; see chatController.js's header comment
// on the widget being session-only):
//   {
//     stage: 'ask-role' | 'ask-resume-choice' | 'await-upload' | 'done',
//     targetRole: string,
//     resumeSource: 'existing' | 'new' | null,
//   }
// A session of `null`/`undefined`, or one with stage 'done', means
// onboarding isn't currently running — OrchestratorAgent routes the
// message normally in that case.

const RESUME_CHOICE_OPTIONS = ['Use Existing Resume', 'Upload New Resume'];

const GREETING = '🚀 Want to accelerate your career?\nMention your target role / dream role below.';

// Deliberately narrow — only fires on an explicit ask to restart or
// change the target role, never on ordinary questions that merely
// mention "target role" (e.g. "what's a good target role for me?").
const RESET_INTENT_RE =
  /\b(new career session|start (a )?new career|restart onboarding|start over)\b|\b(change|switch to a|different|new)\s+(my\s+)?(target|dream)\s+role\b/i;

/** @param {{stage?: string}|null|undefined} session */
const isOnboardingActive = (session) => Boolean(session && session.stage && session.stage !== 'done');

/** @param {string} message */
const detectResetIntent = (message) => typeof message === 'string' && RESET_INTENT_RE.test(message);

/**
 * Step 1 of the flow — also what a reset / new-career-session / changed-
 * target-role request lands back on.
 * @returns {{reply: string, session: Object}}
 */
const startOnboarding = () => ({
  reply: GREETING,
  session: { stage: 'ask-role', targetRole: '', resumeSource: null },
});

const resumeChoicePrompt = (role) =>
  `Got it — targeting **${role}**. I already have a resume on file for you. Would you like to use your existing resume, or upload a new one?`;

const uploadPrompt = (role) =>
  `Got it — targeting **${role}**. Now let's get your resume in — upload your latest resume (PDF or TXT) using the 📎 button below so I can tailor everything to this role.`;

const UPLOAD_PROMPT_AGAIN = 'Sure — go ahead and upload your new resume using the 📎 button below.';
const REPROMPT_CHOICE = "Sorry, I didn't catch that — would you like to use your **existing resume**, or **upload a new one**?";
const REMIND_UPLOAD = "Whenever you're ready, use the 📎 button below to upload your resume — I'll pick it up automatically.";
const REPROMPT_ROLE = 'What role are you aiming for? (e.g. "Backend Developer", "Product Manager")';

// Plain greetings/chit-chat that aren't an actual role — if the person's
// first reply is one of these (optionally with punctuation, e.g. "hi!",
// "hey there"), treat it the same as too-short input and re-ask instead
// of storing "Hi" as their target role.
const GREETING_ONLY_RE = /^(hi+|hello+|hey+|yo|sup|hola|good\s?(morning|afternoon|evening)|greetings)\b[\s!.,]*$/i;

const isGreetingOnly = (text) => GREETING_ONLY_RE.test(text.trim());

const GREETING_REPROMPT = "Hi there! 👋 What role are you aiming for? (e.g. \"Backend Developer\", \"Product Manager\")";

const existingResumeConfirm = (role) =>
  `Perfect — I'll use your existing resume and tailor everything toward **${role}**. What would you like help with first — job matches, a skill-gap check, or interview prep?`;

const INTENT_ONLY_REPLY =
  "Sure, go ahead — what would you like to know? Whenever you're ready, just tell me the role you're targeting and we can get started.";

/**
 * Advances the onboarding state machine by exactly one turn given the
 * candidate's latest message. Never touches the database — the caller
 * decides what (if anything) to persist based on the returned session.
 *
 * `classifyRoleInput` is OPTIONAL, injected dependency (same pattern
 * careerReportFlow.js uses for `executeSingle`) — see
 * agents/orchestrator/onboardingClassifier.js. When omitted, the
 * `ask-role` stage behaves exactly as it always has (any non-empty,
 * non-greeting reply is treated as the role) — only
 * OrchestratorAgent.js, the sole real caller, passes it in, so this
 * file still never imports utils/aiService.js directly and stays
 * trivially unit-testable without a network call.
 *
 * @param {{message: string, session: Object, hasExistingResume: boolean, classifyRoleInput?: (text: string) => Promise<'role'|'question'|'intent_only'>}} params
 * @returns {Promise<{reply: string|null, session: Object, options: string[]|null, awaitingUpload: boolean, completedNow?: boolean, needsAnswer?: boolean, questionText?: string}>}
 */
const runOnboardingTurn = async ({ message, session, hasExistingResume, classifyRoleInput }) => {
  const text = (message || '').trim();

  if (session.stage === 'ask-role') {
    if (text.length < 2) {
      return { reply: REPROMPT_ROLE, session, options: null, awaitingUpload: false };
    }
    if (isGreetingOnly(text)) {
      return { reply: GREETING_REPROMPT, session, options: null, awaitingUpload: false };
    }

    // Distinguish an actual job role from a genuine question or a
    // "let me ask you something" preamble, so neither gets silently
    // stored as the candidate's target role (see onboardingClassifier.js).
    const classification = classifyRoleInput ? await classifyRoleInput(text) : 'role';

    if (classification === 'intent_only') {
      return { reply: INTENT_ONLY_REPLY, session, options: null, awaitingUpload: false };
    }
    if (classification === 'question') {
      // No AI-answering call happens in this file (kept dependency-free)
      // -- the caller (OrchestratorAgent._runOnboardingStep) is
      // responsible for answering `questionText` and re-prompting; the
      // session/stage are deliberately left untouched (still 'ask-role').
      return {
        reply: null,
        session,
        options: null,
        awaitingUpload: false,
        needsAnswer: true,
        questionText: text,
      };
    }

    const targetRole = text.slice(0, 150);
    if (hasExistingResume) {
      return {
        reply: resumeChoicePrompt(targetRole),
        session: { stage: 'ask-resume-choice', targetRole, resumeSource: null },
        options: RESUME_CHOICE_OPTIONS,
        awaitingUpload: false,
      };
    }
    return {
      reply: uploadPrompt(targetRole),
      session: { stage: 'await-upload', targetRole, resumeSource: null },
      options: null,
      awaitingUpload: true,
    };
  }

  if (session.stage === 'ask-resume-choice') {
    const normalized = text.toLowerCase();
    if (normalized.includes('existing')) {
      return {
        reply: existingResumeConfirm(session.targetRole),
        session: { ...session, stage: 'done', resumeSource: 'existing' },
        options: null,
        awaitingUpload: false,
        completedNow: true,
      };
    }
    if (normalized.includes('upload') || normalized.includes('new')) {
      return {
        reply: UPLOAD_PROMPT_AGAIN,
        session: { ...session, stage: 'await-upload', resumeSource: null },
        options: null,
        awaitingUpload: true,
      };
    }
    return { reply: REPROMPT_CHOICE, session, options: RESUME_CHOICE_OPTIONS, awaitingUpload: false };
  }

  if (session.stage === 'await-upload') {
    // Typed text can't complete this stage — only a real upload (signaled
    // via OrchestratorAgent's `resumeUploaded` flag -> completeWithUpload
    // below) can. Gently redirect instead of silently ignoring the message.
    return { reply: REMIND_UPLOAD, session, options: null, awaitingUpload: true };
  }

  // Unknown/legacy stage shape — safest thing is to restart cleanly.
  const restarted = startOnboarding();
  return { ...restarted, options: null, awaitingUpload: false };
};

/**
 * Called once the EXISTING resume upload/analyze pipeline
 * (routes/resume.js -> POST /api/resume/analyze) has already run and
 * succeeded — this only produces the confirmation turn and marks
 * onboarding done; it never performs the upload itself.
 * @param {Object} session
 * @returns {{reply: string, session: Object}}
 */
const completeWithUpload = (session) => ({
  reply:
    `Your new resume is uploaded and analyzed — I'll tailor everything toward **${session?.targetRole || 'your target role'}**. ` +
    `What would you like help with first — job matches, a skill-gap check, or interview prep?`,
  session: { ...session, stage: 'done', resumeSource: 'new' },
});

module.exports = {
  GREETING,
  RESUME_CHOICE_OPTIONS,
  isOnboardingActive,
  detectResetIntent,
  startOnboarding,
  runOnboardingTurn,
  completeWithUpload,
};