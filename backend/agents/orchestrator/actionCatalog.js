// agents/orchestrator/actionCatalog.js
//
// WHY THIS FILE EXISTS
// ---------------------
// This is NOT a duplicate of each agent's own `capabilities` metadata
// (BaseAgent#getMetadata) — it exists for a different, chatbot-specific
// purpose: taskRouter.classifyIntent() needs to tell the LLM classifier
// what payload shape each action expects (so it can pull the right
// fields out of a raw chat message), and contextBuilder.js needs to know
// which of those fields can be silently defaulted from the user's own
// stored profile (models/User.js) instead of forcing the LLM to invent
// them or the user to re-type their own resume/skills in the chat box.
//
// Every entry below names a real `agentName`/`action` pair that already
// exists in that agent's own `capabilities` array and `execute()` switch
// (see agents/<agent>/*.js) — this file only *describes* that surface
// for the chatbot integration layer, it never re-implements it.
//
// `requiredFields` mirrors exactly what each agent's own
// `requireFields()` call demands for the payload shape used here (the
// "structured profile skills" / raw-text path — the simplest of the
// "three ways in" a couple of agents support — since that's what a chat
// message + a user profile can realistically supply without extra
// back-and-forth). `profileDefaults` maps a payload field to a
// `contextBuilder.buildProfileValues()` key that can silently fill it in
// when the LLM classifier didn't extract an explicit value from the
// message itself.

const CATALOG = [
  // ── Resume Agent ──────────────────────────────────────────────────
  {
    agentName: 'resume-agent',
    action: 'analyze-resume',
    summary: "Analyze the candidate's own resume: ATS score, strengths, weaknesses, suggestions.",
    payloadFields: ['resumeText', 'targetRole'],
    requiredFields: ['resumeText'],
    profileDefaults: { resumeText: 'resumeText', targetRole: 'targetJob' },
  },
  {
    agentName: 'resume-agent',
    action: 'summarize-resume',
    summary: "Produce a short summary of the candidate's resume.",
    payloadFields: ['resumeText', 'targetRole'],
    requiredFields: ['resumeText'],
    profileDefaults: { resumeText: 'resumeText', targetRole: 'targetJob' },
  },
  {
    agentName: 'resume-agent',
    action: 'extract-skills',
    summary: "Extract the list of skills detected in the candidate's resume text.",
    payloadFields: ['resumeText'],
    requiredFields: ['resumeText'],
    profileDefaults: { resumeText: 'resumeText' },
  },

  // ── Job Search Agent ──────────────────────────────────────────────
  {
    agentName: 'job-search-agent',
    action: 'search-jobs',
    summary: 'Keyword/filter search over active job postings (search text, location, experience level, job type).',
    payloadFields: ['search', 'location', 'experience', 'type'],
    requiredFields: [],
    profileDefaults: { location: 'location' },
  },
  {
    agentName: 'job-search-agent',
    action: 'match-jobs-to-profile',
    summary: "Rank active job postings by how well they match the candidate's own skills.",
    payloadFields: ['userSkills'],
    requiredFields: ['userSkills'],
    profileDefaults: { userSkills: 'userSkills' },
  },
  {
    agentName: 'job-search-agent',
    action: 'semantic-job-search',
    summary: 'Semantic ("find jobs like this") search over indexed job postings using a free-text description.',
    payloadFields: ['queryText'],
    requiredFields: ['queryText'],
  },

  // ── Skill Gap Agent ───────────────────────────────────────────────
  {
    agentName: 'skill-gap-agent',
    action: 'analyze-skill-gap',
    summary: "Full skill-gap analysis (missing skills, strengths, weaknesses, improvements) for a target role.",
    payloadFields: ['userSkills', 'targetJob'],
    requiredFields: ['userSkills', 'targetJob'],
    profileDefaults: { userSkills: 'userSkills', targetJob: 'targetJob' },
  },
  {
    agentName: 'skill-gap-agent',
    action: 'identify-missing-skills',
    summary: 'Just the missing skills for a target role, compared to the candidate\'s current skills.',
    payloadFields: ['userSkills', 'targetJob'],
    requiredFields: ['userSkills', 'targetJob'],
    profileDefaults: { userSkills: 'userSkills', targetJob: 'targetJob' },
  },
  {
    agentName: 'skill-gap-agent',
    action: 'analyze-strengths',
    summary: "The candidate's current strengths relative to a target role.",
    payloadFields: ['userSkills', 'targetJob'],
    requiredFields: ['userSkills', 'targetJob'],
    profileDefaults: { userSkills: 'userSkills', targetJob: 'targetJob' },
  },
  {
    agentName: 'skill-gap-agent',
    action: 'suggest-improvements',
    summary: 'Concrete suggestions to improve the candidate\'s readiness for a target role.',
    payloadFields: ['userSkills', 'targetJob'],
    requiredFields: ['userSkills', 'targetJob'],
    profileDefaults: { userSkills: 'userSkills', targetJob: 'targetJob' },
  },

  // ── Learning Roadmap Agent ────────────────────────────────────────
  {
    agentName: 'learning-roadmap-agent',
    action: 'generate-learning-roadmap',
    summary: 'Generate a phased learning roadmap that closes a specific set of skill gaps for a target role.',
    payloadFields: ['skillGaps', 'targetJob', 'duration'],
    // skillGaps can't be defaulted from a profile — it's the ACTUAL output
    // of a skill-gap-agent run, not something stored on the user. The
    // classifier should prefer routing this kind of request through the
    // "skill-gap-to-roadmap" flow (see flows.js) instead of calling this
    // action directly; this entry exists so a direct call still degrades
    // to a friendly clarifying question rather than being silently
    // dropped as an unrecognized agentName/action pair.
    requiredFields: ['skillGaps', 'targetJob'],
    profileDefaults: { targetJob: 'targetJob' },
  },
  {
    agentName: 'learning-roadmap-agent',
    action: 'recommend-courses',
    summary: 'Recommend courses/certifications for a list of skill gaps (each shaped as { skill, priority }).',
    payloadFields: ['skillGaps'],
    requiredFields: ['skillGaps'],
  },
  {
    agentName: 'learning-roadmap-agent',
    action: 'recommend-projects',
    summary: 'Recommend hands-on practice projects for a set of skills and (optionally) a target role.',
    payloadFields: ['skills', 'targetJob'],
    requiredFields: ['skills'],
    profileDefaults: { skills: 'skillNames', targetJob: 'targetJob' },
  },

  // ── Market Trend Agent ────────────────────────────────────────────
  {
    agentName: 'market-trend-agent',
    action: 'get-market-trends',
    summary: 'Full job-market report for a role and location: demand, salary, trending skills, insights.',
    payloadFields: ['role', 'location'],
    requiredFields: ['role', 'location'],
    profileDefaults: { role: 'targetJob', location: 'location' },
  },
  {
    agentName: 'market-trend-agent',
    action: 'analyze-skill-demand',
    summary: 'Which skills are currently in demand for a role and location.',
    payloadFields: ['role', 'location'],
    requiredFields: ['role', 'location'],
    profileDefaults: { role: 'targetJob', location: 'location' },
  },
  {
    agentName: 'market-trend-agent',
    action: 'analyze-industry-trends',
    summary: 'Industry/job-growth insight and top hiring companies for a role and location.',
    payloadFields: ['role', 'location'],
    requiredFields: ['role', 'location'],
    profileDefaults: { role: 'targetJob', location: 'location' },
  },

  // ── Interview Prep Agent ──────────────────────────────────────────
  {
    agentName: 'interview-prep-agent',
    action: 'generate-technical-questions',
    summary: 'Generate technical mock-interview questions for a role.',
    payloadFields: ['role', 'difficulty', 'count'],
    requiredFields: ['role'],
    profileDefaults: { role: 'targetJob' },
  },
  {
    agentName: 'interview-prep-agent',
    action: 'generate-hr-questions',
    summary: 'Generate HR/behavioral mock-interview questions for a role.',
    payloadFields: ['role', 'difficulty', 'count'],
    requiredFields: ['role'],
    profileDefaults: { role: 'targetJob' },
  },
  {
    agentName: 'interview-prep-agent',
    action: 'generate-coding-questions',
    summary: 'Generate coding mock-interview questions for a role.',
    payloadFields: ['role', 'difficulty', 'count'],
    requiredFields: ['role'],
    profileDefaults: { role: 'targetJob' },
  },
  {
    agentName: 'interview-prep-agent',
    action: 'prepare-interview',
    summary: 'Assemble a full interview prep pack (technical + HR + coding + project-based questions) for a role.',
    payloadFields: ['role', 'difficulty', 'resumeText', 'company'],
    requiredFields: ['role'],
    profileDefaults: { role: 'targetJob', resumeText: 'resumeText' },
  },
];

/** @param {string} agentName @param {string} action */
const findEntry = (agentName, action) => CATALOG.find((e) => e.agentName === agentName && e.action === action);

module.exports = { CATALOG, findEntry };
