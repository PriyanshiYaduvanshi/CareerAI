# Multi-Agent Architecture

Status: **fully implemented**, including chatbot integration. All six specialized
agents have real, working actions. The Orchestrator dispatches to them in
single, sequential, and parallel modes. The chatbot **is** connected to the
Orchestrator via an LLM-based intent classifier — this is no longer a stub.

This document covers three phases that produced `backend/agents/`:

- **Phase 1 — Foundation**: folder structure, agent contract, registry,
  orchestrator dispatch mechanics.
- **Phase 2 — Business logic**: every agent's `execute()` performs real work,
  reusing existing services/utils.
- **Phase 3 — Chatbot integration (current)**: `taskRouter.js` classifies a
  free-text chat message onto an entry in `actionCatalog.js` (single-agent
  actions) or a named chain in `flows.js` (multi-agent sequences), and the
  Orchestrator dispatches accordingly. `onboardingClassifier.js` handles a
  related, narrower classification problem inside the guided-onboarding flow.

## Folder structure (current)

```
backend/agents/
├── README.md                                    — this file
├── index.js                                      — createAgentSystem(): the one wiring point
├── common/
│   ├── AgentErrors.js                            — AgentNotFoundError / AgentInputError / AgentExecutionError
│   ├── AgentTypes.js                             — JSDoc contract: AgentTask / AgentContext / AgentResult
│   ├── BaseAgent.js                               — abstract base every agent extends
│   ├── AgentRegistry.js                           — name → agent lookup, used by the orchestrator
│   ├── agentLogger.js                             — console-based logger, `[agent:<name>]`-prefixed
│   └── validate.js                                — requireFields() input validation
├── orchestrator/
│   ├── OrchestratorAgent.js                       — dispatch mechanics: single / sequential / parallel
│   ├── actionCatalog.js                           — the fixed catalog of single-agent actions the classifier can select
│   ├── flows.js                                   — named multi-agent chains (e.g. resume-job-comparison, interview-preparation)
│   ├── taskRouter.js                              — LLM-based intent classifier: chat message → catalog/flow entry
│   ├── onboardingClassifier.js                    — classifies onboarding replies: role / question / stated-intent-to-ask
│   ├── ragContext.js                              — cross-domain RAG grounding fan-out for chat replies
│   ├── replyComposer.js                           — formats an AgentResult (or chain of them) into a chat reply
│   ├── responseAggregator.js                      — merges results from parallel/sequential dispatch
│   ├── contextBuilder.js                          — builds AgentContext from request/session state
│   ├── careerOnboarding.js                        — guided-onboarding flow, uses onboardingClassifier via DI
│   └── careerReportFlow.js                        — the career-report named flow (multi-agent, streamed)
├── resumeAgent/ResumeAgent.js
├── jobSearchAgent/JobSearchAgent.js
├── skillGapAgent/SkillGapAgent.js
├── learningRoadmapAgent/LearningRoadmapAgent.js
├── marketTrendAgent/MarketTrendAgent.js
└── interviewPrepAgent/InterviewPrepAgent.js

backend/controllers/
└── careerController.js                            — direct REST access to orchestrator dispatch (single/sequential/parallel)

backend/services/
├── jobMatchingService.js                          — extracted, shared by jobsController.js and JobSearchAgent
├── marketTrendService.js                          — extracted, shared by aiController.js and MarketTrendAgent
├── learningRoadmapIndexService.js                 — RAG-indexing for generated roadmaps
└── chatService.js                                 — routes chat messages through taskRouter.js → orchestrator

backend/scripts/
├── testAgentFoundation.js                         — 15 checks — registry/dispatch infrastructure
├── testAgentImplementation.js                     — 44 checks — every implemented action across all six agents,
│                                                     including a real two-agent sequential chain
├── testChatbotIntegration.js                      — 19 checks — chat message → routed agent call, named flow execution
└── testOrchestratorIntentRouting.js               — 10 checks — end-to-end intent-routing examples
```

## Agent responsibilities → implementation

| Agent | Responsibilities | Underlying implementation |
|---|---|---|
| Resume Agent | Resume analysis, summarization, skill/experience/project extraction | `aiService.analyzeResume()`, `atsScoring` extraction functions |
| Job Search Agent | Semantic and keyword job search, resume-to-job matching, ranking | `retrievalService` (vector search), `jobMatchingService.rankJobsBySkillMatch()` |
| Skill Gap Agent | Resume-vs-job comparison (semantic and keyword fallback), missing-skill and strength identification | `aiService.analyzeSkillGap()`, grounded via retrieved resume/job chunks when available |
| Learning Roadmap Agent | Personalized roadmap, certification/course/project recommendation, resource retrieval | `roadmapEngine.js`, `courseRecommendation.js`, `aiService.recommendProjects()` |
| Market Trend Agent | Technology/skill/framework/industry trend analysis, real-time market intelligence | `marketTrendService.getGroundedMarketTrends()`, `marketIntelligenceService.collectLiveMarketData()` |
| Interview Prep Agent | Technical/HR/coding/project question generation, resume- and company-grounded prep | `aiService.generateInterviewQuestions()` with a focus-typed `options` param |

## Request flow (current — chatbot fully wired)

```
Frontend chatbot UI → POST /api/chat/message → chatController.sendMessage
  → chatService.getChatReply(message, { userId })
    → taskRouter.classifyIntent(message, history)
        → structured-JSON call via utils/aiService.js (Gemini-primary, Groq-fallback)
        → selects an entry from actionCatalog.js OR a named chain from flows.js
        → on classification failure: falls back to mode: "chat" (plain dialogue)
    → orchestrator.executeSingle / executeSequential / executeParallel(...)
        → e.g. ResumeAgent.execute({ action: 'analyze-resume', ... })
      ← AgentResult(s)
    → replyComposer formats the result(s) into a chat-facing reply
  ← { reply }
```

Direct REST access to the same orchestrator (bypassing chat) is available via
`careerController.js` → `routes/career.js`, for single/sequential/parallel
dispatch without going through intent classification.

## Sequence example — multi-agent chain, sequential mode

*"What should I learn to become a DevOps engineer?"* resolves to a
**sequential** two-agent chain: Skill Gap Agent's missing-skills output feeds
directly into Learning Roadmap Agent's input. This chain is exercised in
`scripts/testAgentImplementation.js` and `scripts/testOrchestratorIntentRouting.js`.

```
Caller         Orchestrator      SkillGapAgent          LearningRoadmapAgent
  |                 |                   |                        |
  |--executeSingle('skill-gap-agent', {action:'identify-missing-skills', ...})
  |---------------->|--dispatch-------->|                        |
  |                 |                   |--analyzeSkillGap()     |
  |                 |<--AgentResult-----|                        |
  |<--gapResult-----|                   |                        |
  |--executeSingle('learning-roadmap-agent',
  |   {action:'generate-learning-roadmap',
  |    payload:{skillGaps: gapResult.data.missingSkills}})       |
  |---------------->|--dispatch------------------------------->  |
  |                 |                   |                        |--generateLearningRoadmap()
  |                 |                   |                        |--indexRoadmapResult() (best-effort RAG write)
  |                 |<-----------------------------AgentResult---|
  |<--roadmapResult-|                   |                        |
```

## Testing approach

Four standalone scripts, none requiring a live database, AI provider key, or
a running Express server — see the root `README.md` for run commands.

Every agent constructor accepts an optional `overrides` object (dependency
injection); tests pass small fake implementations of `aiService`,
`retrievalService`, etc. where a real network/DB call would otherwise be
needed. Production wiring (`agents/index.js`) never passes `overrides`, so
this capability is invisible outside tests.

## Extending the system

- **New agent**: write the file extending `BaseAgent`, register it in
  `agents/index.js`. No other file changes required.
- **New action on an existing agent**: add the string to `capabilities` and
  a new `case` in that agent's `execute()` switch.
- **New chat-routable action or flow**: add an entry to `actionCatalog.js`
  (single action) or `flows.js` (multi-agent chain) — `taskRouter.js`'s
  output space is exactly this catalog/flow list, so nothing else changes.
- **Parallel execution** (`orchestrator.executeParallel([...])`) works
  generically across any mix of implemented actions.
- **Chains longer than two agents** work the same way via
  `executeSequential`.