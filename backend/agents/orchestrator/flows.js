// agents/orchestrator/flows.js
//
// WHY THIS FILE EXISTS
// ---------------------
// Generic classification (one chat message -> one agent task, or several
// *independent* agent tasks run in parallel) can't express a chain where
// a later task's payload depends on an EARLIER task's actual output, not
// just its input — e.g. Learning Roadmap Agent's `skillGaps` IS Skill Gap
// Agent's `missingSkills` result, which doesn't exist until Skill Gap
// Agent has actually run. That's exactly the multi-agent chain
// agents/README.md documents as the flagship example of
// OrchestratorAgent#executeSequential (see its "Sequence diagram"
// section) — this file is that same chain, wired for real chatbot use
// instead of a hand-assembled test.
//
// A "flow" here is deliberately NOT a generic workflow engine — it's a
// tiny, explicit, named function per real multi-step need the brief asks
// for. `taskRouter.classifyIntent()` only ever picks a flow BY NAME
// (never invents one), and OrchestratorAgent runs it by calling
// `buildFirstTask(payload)`, executing that via `executeSingle`, then
// `buildNextTask(payload, priorResults)` for each subsequent step. This
// keeps the dependency-on-a-prior-result logic in exactly one place per
// flow, without touching the generic (and already-tested)
// executeSequential/executeParallel dispatch mechanics.

const FLOWS = {
  'skill-gap-to-roadmap': {
    description:
      "Identify the candidate's missing skills for a target role, then generate a phased learning roadmap " +
      'to close those specific gaps. Use this whenever the person is asking what to learn/study/upskill in ' +
      'for a role, not just what skills they are missing.',
    // Payload fields this flow needs, and which models/User.js profile
    // field can silently fill each one in when the message doesn't state
    // it explicitly (see contextBuilder.applyDefaults).
    payloadFields: ['userSkills', 'targetJob', 'duration'],
    requiredFields: ['userSkills', 'targetJob'],
    profileDefaults: { userSkills: 'userSkills', targetJob: 'targetJob' },

    /** @param {Object} payload - already defaulted from the user's profile by the caller */
    steps: [
      {
        agentName: 'skill-gap-agent',
        action: 'identify-missing-skills',
        buildPayload: (payload) => ({ userSkills: payload.userSkills, targetJob: payload.targetJob }),
      },
      {
        agentName: 'learning-roadmap-agent',
        action: 'generate-learning-roadmap',
        // `priorResults` is the array of AgentResult objects produced by
        // every step that ran before this one (same shape
        // OrchestratorAgent#executeSequential already exposes via
        // context.priorResults) — step 0 here is the skill-gap-agent call above.
        buildPayload: (payload, priorResults) => ({
          targetJob: payload.targetJob,
          duration: payload.duration || '6 months',
          skillGaps: priorResults[0]?.data?.missingSkills || [],
        }),
      },
    ],
  },

  'resume-job-comparison': {
    description:
      "Analyze the candidate's resume, then compare it against a specific job posting/description to see " +
      'which of that job\'s requirements are already met and which are missing. Use this whenever the ' +
      'candidate wants their resume compared/matched against a PARTICULAR job (e.g. "compare my resume with ' +
      'this job", "how well do I match this posting?", "am I qualified for this role?" when a job description ' +
      'or title is given/referenced) — not for a generic "what skills am I missing for X role" question with ' +
      'no specific posting, which is "skill-gap-to-roadmap" or a direct skill-gap-agent action instead.',
    payloadFields: ['resumeText', 'job', 'targetRole'],
    // Both of this flow's steps need resumeText (resume-agent.analyze-resume,
    // then skill-gap-agent.compare-resume-to-job); `job` is the one field
    // that can never come from the candidate's own profile — it has to be
    // stated in the message (a pasted job description, or at minimum a
    // job title).
    requiredFields: ['resumeText', 'job'],
    profileDefaults: { resumeText: 'resumeText', targetRole: 'targetJob' },

    steps: [
      // Step 1 — Resume Analysis: the candidate's own resume on its own
      // merits (ATS score, strengths, improvement suggestions) — reuses
      // resume-agent's existing 'analyze-resume' action exactly as the
      // Resume Analysis dashboard page and the career-report workflow
      // (careerReportFlow.js) already do.
      {
        agentName: 'resume-agent',
        action: 'analyze-resume',
        buildPayload: (payload) => ({ resumeText: payload.resumeText, targetRole: payload.targetRole }),
      },
      // Step 2 — Skill Gap Analysis against THIS job specifically: reuses
      // skill-gap-agent's existing 'compare-resume-to-job' action (the
      // same keyword-extraction path careerReportFlow.js's
      // resumeJobComparison step already uses) — `job` may be a full job
      // object (title/requiredSkills/niceToHave) or just a plain title/
      // description string; compare-resume-to-job already handles both.
      {
        agentName: 'skill-gap-agent',
        action: 'compare-resume-to-job',
        buildPayload: (payload) => ({ resumeText: payload.resumeText, job: payload.job }),
        // This step builds its payload entirely from the flow's own
        // `payload` (resumeText, job) — it never reads `priorResults`, so
        // it doesn't actually need step 1 (resume-agent.analyze-resume) to
        // have finished first. Marking it independent lets
        // OrchestratorAgent#_runFlow dispatch both steps together instead
        // of waiting on step 1 before starting step 2.
        independent: true,
      },
    ],
  },

  'interview-preparation': {
    description:
      "Analyze the candidate's resume, then assemble a full interview-preparation pack (technical, HR, coding, " +
      'and project-based questions) grounded in that resume for their target role. Use this whenever the ' +
      'candidate wants help getting ready for interviews in general (e.g. "prepare me for interviews", "help me ' +
      'get interview-ready for a backend role") — for a request that ONLY wants one narrow question category ' +
      '("give me some HR questions"), route that as a single interview-prep-agent action instead.',
    payloadFields: ['resumeText', 'targetRole', 'company', 'difficulty'],
    // interview-prep-agent's 'prepare-interview' only strictly requires a
    // role, but resume-agent's 'analyze-resume' (this flow's first step)
    // requires resumeText — so both must be present before starting the
    // chain, or the candidate gets a friendly "I still need X" instead of
    // the first step failing partway through.
    requiredFields: ['resumeText', 'targetRole'],
    profileDefaults: { resumeText: 'resumeText', targetRole: 'targetJob' },

    steps: [
      // Step 1 — Resume Analysis, exactly like 'resume-job-comparison'
      // above (same action, same reason: the candidate's resume on its
      // own merits, surfaced before diving into interview questions).
      {
        agentName: 'resume-agent',
        action: 'analyze-resume',
        buildPayload: (payload) => ({ resumeText: payload.resumeText, targetRole: payload.targetRole }),
      },
      // Step 2 — Interview Preparation: reuses interview-prep-agent's
      // existing 'prepare-interview' action (the same combined
      // technical+HR+coding+project pack any direct call to it already
      // assembles) — resumeText is passed straight through for its own
      // RAG grounding, not derived from step 1's output, since
      // prepare-interview does its own resume grounding internally
      // (see InterviewPrepAgent.js's _resolveGrounding).
      {
        agentName: 'interview-prep-agent',
        action: 'prepare-interview',
        buildPayload: (payload) => ({
          role: payload.targetRole,
          resumeText: payload.resumeText,
          company: payload.company || undefined,
          difficulty: payload.difficulty || undefined,
        }),
        // Same reasoning as 'resume-job-comparison' step 2 above: this
        // step's payload comes entirely from the flow's own `payload`, not
        // from step 1's result (prepare-interview does its own resume
        // grounding internally — see InterviewPrepAgent.js's
        // _resolveGrounding) — safe to dispatch alongside step 1.
        independent: true,
      },
    ],
  },
};

/** @param {string} name */
const getFlow = (name) => FLOWS[name];

module.exports = { FLOWS, getFlow };
