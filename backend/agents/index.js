// agents/index.js
//
// WHY THIS FILE EXISTS
// ---------------------
// The single place the whole agent system gets assembled: instantiate
// every specialized agent, register them all in one AgentRegistry, hand
// that registry to the OrchestratorAgent. Nothing outside this file
// needs to know the registration order or which agents exist — adding a
// 7th agent later means writing its file and adding one line here.
//
// NOT imported by any route, controller, or server.js in this phase.
// This module is intentionally inert until Phase 2 wires
// services/chatService.js (or a future dedicated route) to call
// `createAgentSystem().orchestrator`. See README.md, "Integration Phase".

const AgentRegistry = require('./common/AgentRegistry');
const OrchestratorAgent = require('./orchestrator/OrchestratorAgent');

const ResumeAgent = require('./resumeAgent/ResumeAgent');
const JobSearchAgent = require('./jobSearchAgent/JobSearchAgent');
const SkillGapAgent = require('./skillGapAgent/SkillGapAgent');
const LearningRoadmapAgent = require('./learningRoadmapAgent/LearningRoadmapAgent');
const MarketTrendAgent = require('./marketTrendAgent/MarketTrendAgent');
const InterviewPrepAgent = require('./interviewPrepAgent/InterviewPrepAgent');

/**
 * Builds a fresh, fully-registered agent system.
 *
 * A factory function (rather than a module-level singleton) so tests can
 * construct isolated instances, and so a future request-scoped context
 * (e.g. per-conversation state) doesn't have to fight a shared singleton.
 *
 * @returns {{
 *   registry: AgentRegistry,
 *   orchestrator: OrchestratorAgent,
 *   agents: {
 *     resumeAgent: ResumeAgent,
 *     jobSearchAgent: JobSearchAgent,
 *     skillGapAgent: SkillGapAgent,
 *     learningRoadmapAgent: LearningRoadmapAgent,
 *     marketTrendAgent: MarketTrendAgent,
 *     interviewPrepAgent: InterviewPrepAgent,
 *   }
 * }}
 */
const createAgentSystem = () => {
  const registry = new AgentRegistry();

  const agents = {
    resumeAgent: new ResumeAgent(),
    jobSearchAgent: new JobSearchAgent(),
    skillGapAgent: new SkillGapAgent(),
    learningRoadmapAgent: new LearningRoadmapAgent(),
    marketTrendAgent: new MarketTrendAgent(),
    interviewPrepAgent: new InterviewPrepAgent(),
  };

  Object.values(agents).forEach((agent) => registry.register(agent));

  const orchestrator = new OrchestratorAgent(registry);

  return { registry, orchestrator, agents };
};

module.exports = { createAgentSystem };
