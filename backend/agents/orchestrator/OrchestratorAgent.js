// agents/orchestrator/OrchestratorAgent.js
//
// WHY THIS FILE EXISTS
// ---------------------
// This is the single component that sits between the chatbot
// (controllers/chatController.js → services/chatService.js) and the six
// specialized agents. No specialized agent is ever called directly by a
// controller — everything goes through here, so the floating chat widget
// only ever talks to `orchestrator.execute()` and never needs to know
// which specialized agent(s) actually answered.
//
// Three different things live in this one class, deliberately:
//
//   1. Dispatch mechanics (executeSingle/executeSequential/executeParallel)
//      — pure orchestration, no business logic, no knowledge of what any
//      agent actually does. Unchanged from the foundation phase; still
//      exercised directly by backend/scripts/testAgentFoundation.js.
//
//   2. Chatbot routing (`execute`) — THE chatbot integration. Turns a raw
//      chat message into a routing decision (agents/orchestrator/
//      taskRouter.js), fills in anything the message left unstated from
//      the candidate's own profile (agents/orchestrator/contextBuilder.js),
//      dispatches to the specialized agent(s) — including named
//      multi-agent chains (agents/orchestrator/flows.js) — using the
//      dispatch mechanics from (1), and turns the result into a plain-text
//      reply (agents/orchestrator/replyComposer.js). Before any of that, a
//      new career session runs the guided onboarding wizard instead
//      (agents/orchestrator/careerOnboarding.js) — see the "GUIDED CAREER
//      ONBOARDING" block inside `execute` below.
//
//   3. Graceful degradation — a candidate should never see a raw stack
//      trace in the chat widget. Every failure mode below (classification
//      failure, a specialized agent throwing, missing required
//      information) resolves to a `buildSuccess('route-request', { reply, ... })`
//      with a friendly `reply` string, never a rejected promise — the only
//      things that still throw are truly unexpected errors, which
//      chatController.js's existing try/catch + errorHandler middleware
//      already handle exactly like every other route in this app.

const BaseAgent = require('../common/BaseAgent');
const { AgentExecutionError } = require('../common/AgentErrors');
const { classifyIntent } = require('./taskRouter');
const { findEntry } = require('./actionCatalog');
const { getFlow } = require('./flows');
const { applyDefaults, findMissingRequired, summarizeProfile } = require('./contextBuilder');
const { composeFromResults, composeChatReply } = require('./replyComposer');
const careerOnboarding = require('./careerOnboarding');
const { classifyRoleInput } = require('./onboardingClassifier');
const {
  CAREER_REPORT_REQUIRED_FIELDS,
  CAREER_REPORT_PROFILE_DEFAULTS,
  runCareerReportSteps,
} = require('./careerReportFlow');
const { scoped } = require('../common/agentLogger');
const User = require('../../models/User');

// Internal payload field name -> what to actually ask the candidate for,
// in plain language, when a required field is still missing after
// applying their profile defaults. Falls back to the raw field name for
// anything not listed (still readable — camelCase field names read fine
// in a sentence, e.g. "userSkills").
const FRIENDLY_FIELD_NAMES = {
  resumeText: 'your resume (upload it on the Resume page, or paste the text here)',
  targetJob: 'the role you\'re targeting (e.g. "Backend Developer")',
  targetRole: 'the role you\'re targeting',
  role: 'the role you mean (e.g. "Data Analyst")',
  userSkills: 'your current skills (add them to your profile, or list a few here)',
  skills: 'the skills you want to focus on',
  location: 'a location (e.g. "Bangalore" or "Remote")',
  queryText: 'a bit more detail about what you\'re looking for',
  skillGaps: 'a target role, so I can figure out the gaps first',
  company: 'which company you mean',
  job: "the job you mean — paste the job description, or at least the job title",
};

const describeMissing = (fields) => fields.map((f) => FRIENDLY_FIELD_NAMES[f] || f).join(' and ');

class OrchestratorAgent extends BaseAgent {
  /** @param {import('../common/AgentRegistry')} registry */
  constructor(registry) {
    super({
      name: 'orchestrator',
      description:
        'The only agent that communicates with the chatbot/API layer. Routes single- and multi-agent ' +
        'requests to the specialized agents and aggregates their results; no specialized agent talks to ' +
        'the frontend directly.',
      capabilities: ['route-request', 'execute-single', 'execute-sequential', 'execute-parallel', 'generate-career-report'],
    });
    if (!registry) throw new Error('OrchestratorAgent requires an AgentRegistry instance.');
    this.registry = registry;
    this.logger = scoped(this.name);
  }

  /**
   * THE chatbot entry point — the only way the chat widget's messages
   * ever reach a specialized agent. See services/chatService.js, which
   * calls this with the exact same (message, context) shape it always
   * received, and controllers/chatController.js, which is completely
   * unaware anything behind chatService changed.
   *
   * @param {{message: string, resetOnboarding?: boolean, resumeUploaded?: boolean}} task
   * @param {import('../common/AgentTypes').AgentContext & {history?: Array<{role: string, text: string}>, careerSession?: Object}} [context]
   * @returns {Promise<import('../common/AgentTypes').AgentResult>} data: { reply: string, routed: Object, results: Array, onboarding: Object|null }
   */
  async execute(task, context = {}) {
    const startedAt = Date.now();
    const message = task?.message;
    const history = Array.isArray(context.history) ? context.history : [];
    // Client-owned onboarding state, sent back on every request exactly
    // like `history` already is — see careerOnboarding.js's header
    // comment for why this lives on the client rather than server-side.
    const session = context.careerSession && typeof context.careerSession === 'object' ? context.careerSession : null;

    if (typeof message !== 'string' || !message.trim()) {
      return this.buildSuccess(
        'route-request',
        { reply: "I didn't catch a message there — could you type that again?", routed: null, results: [], onboarding: null },
        startedAt
      );
    }

    // Best-effort profile load — an unauthenticated/missing user just
    // means fewer defaults get filled in, never a hard failure (mirrors
    // the try/catch-and-continue pattern the specialized agents already
    // use around their own best-effort retrieval calls).
    let user = null;
    try {
      if (context.userId) user = await User.findById(context.userId);
    } catch (err) {
      this.logger.warn('failed to load user profile for chat context, continuing without it', err.message);
    }

    // ---------------------------------------------------------------
    // GUIDED CAREER ONBOARDING (agents/orchestrator/careerOnboarding.js)
    // ---------------------------------------------------------------
    // Runs BEFORE normal intent classification. Three ways in:
    //   1. `task.resetOnboarding` — an explicit "start a new career
    //      session" UI action.
    //   2. `task.resumeUploaded` — the EXISTING resume upload/analyze
    //      pipeline (routes/resume.js) already ran and succeeded; this
    //      just produces the confirmation turn, never the upload itself.
    //   3. `session` has an in-progress stage — the candidate's message
    //      is the answer to whatever onboarding last asked (target role,
    //      or the existing/new resume choice).
    // A message that explicitly asks to change the target role / start
    // over is also honored, but only when onboarding ISN'T already
    // mid-flow (so an in-progress answer like "Senior, new to backend"
    // is never misread as a reset request).
    if (task?.resetOnboarding === true) {
      const { reply, session: newSession } = careerOnboarding.startOnboarding();
      return this.buildSuccess('route-request', { reply, routed: null, results: [], onboarding: newSession }, startedAt);
    }

    if (task?.resumeUploaded === true && session) {
      const { reply, session: newSession } = careerOnboarding.completeWithUpload(session);
      return this.buildSuccess('route-request', { reply, routed: null, results: [], onboarding: newSession }, startedAt);
    }

    if (careerOnboarding.isOnboardingActive(session)) {
      return this._runOnboardingStep(session, message, user, startedAt);
    }

    if (careerOnboarding.detectResetIntent(message)) {
      const { reply, session: newSession } = careerOnboarding.startOnboarding();
      return this.buildSuccess('route-request', { reply, routed: null, results: [], onboarding: newSession }, startedAt);
    }
    // ---------------------------------------------------------------

    const routed = await classifyIntent(message, { profileSummary: summarizeProfile(user), history });
    this.logger.info(`routed chat message -> mode=${routed.mode} flow=${routed.flow || '-'}`, { reason: routed.reason });

    if (routed.mode === 'chat' || (!routed.tasks?.length && !routed.flow)) {
      const reply = await composeChatReply(message, history, { userId: user?._id });
      return this.buildSuccess('route-request', { reply, routed, results: [], onboarding: null }, startedAt);
    }

    if (routed.mode === 'flow' && routed.flow) {
      return this._runFlow(routed, message, history, user, startedAt);
    }

    if ((routed.mode === 'single' || routed.mode === 'parallel') && routed.tasks?.length) {
      return this._runTasks(routed, message, history, user, startedAt);
    }

    // Classifier returned something that doesn't match any known shape —
    // degrade to plain conversation rather than fail the request.
    const reply = await composeChatReply(message, history, { userId: user?._id });
    return this.buildSuccess('route-request', { reply, routed, results: [], onboarding: null }, startedAt);
  }

  /**
   * THE career-report workflow entry point — the central execution layer
   * for: Target Role -> Resume Analysis -> Extract Skills -> Search
   * Matching Jobs -> Compare Resume with Job Requirements -> Skill Gap
   * Analysis -> Generate Learning Roadmap (only if a gap exists) ->
   * Generate Unified Career Report.
   *
   * Deliberately separate from `execute()` (the chatbot path) — this is
   * meant to be called directly from a dedicated, non-chat route (see
   * controllers/careerController.js), per the brief's instruction not to
   * touch the chatbot UI. Every step dispatches to an existing
   * specialized agent action via `executeSingle`; the sequencing,
   * conditional roadmap step, and final aggregation live in
   * agents/orchestrator/careerReportFlow.js (kept out of this class the
   * same way careerOnboarding.js's state machine is, so this file stays
   * about dispatch/routing, not step-by-step business logic).
   *
   * @param {{targetRole?: string, resumeText?: string, location?: string, duration?: string}} rawPayload
   * @param {import('../common/AgentTypes').AgentContext} [context] - context.userId is used to load profile
   *   defaults for any field the caller left empty (mirrors the chatbot path's contextBuilder usage)
   * @param {Function} [onStep] - OPTIONAL real-time progress callback, forwarded as-is to
   *   careerReportFlow.js#runCareerReportSteps (see that file's header for the exact event shape).
   *   Used by controllers/careerController.js's streaming route so the chatbot can narrate each
   *   step as it completes; omitting it (the non-streaming route still does) changes nothing about
   *   how the workflow runs.
   * @returns {Promise<import('../common/AgentTypes').AgentResult>} data: { targetRole, steps, report } on success
   */
  async runCareerReportFlow(rawPayload = {}, context = {}, onStep) {
    const startedAt = Date.now();
    const action = 'generate-career-report';

    let user = null;
    try {
      if (context.userId) user = await User.findById(context.userId);
    } catch (err) {
      this.logger.warn('career-report: failed to load user profile, continuing without profile defaults', err.message);
    }

    const payload = applyDefaults(rawPayload || {}, CAREER_REPORT_PROFILE_DEFAULTS, user);
    const missing = findMissingRequired(payload, CAREER_REPORT_REQUIRED_FIELDS);
    if (missing.length) {
      this.logger.warn(`career-report: missing required input -> ${missing.join(', ')}`);
      return this.buildFailure(
        action,
        new Error(`Missing required information: ${describeMissing(missing)}.`),
        startedAt
      );
    }

    this.logger.info(`career-report: workflow started (targetRole="${payload.targetRole}")`);

    let steps;
    let report;
    try {
      ({ steps, report } = await runCareerReportSteps({
        executeSingle: (agentName, task) => this.executeSingle(agentName, task, context),
        payload,
        logger: this.logger,
        onStep,
      }));
    } catch (err) {
      // runCareerReportSteps is designed to never throw (every step is
      // individually caught) — this is a final safety net for a truly
      // unexpected failure, so the caller still gets a clean AgentResult
      // instead of a rejected promise.
      this.logger.error(`career-report: workflow failed unexpectedly: ${err.message}`);
      return this.buildFailure(action, err, startedAt);
    }

    this.logger.info(`career-report: workflow complete (hasSkillGap=${report.hasSkillGap})`);
    return this.buildSuccess(action, { targetRole: payload.targetRole, steps, report }, startedAt);
  }

  /**
   * Advances the guided career-onboarding wizard by one turn
   * (agents/orchestrator/careerOnboarding.js owns the actual state-
   * machine logic; this method is the only place that touches the
   * database on its behalf). As soon as a target role is known it's
   * persisted to `user.targetJob` — the exact field
   * contextBuilder.js/applyDefaults already reads — so every other
   * agent picks it up immediately without the candidate repeating it.
   * @private
   */
  async _runOnboardingStep(session, message, user, startedAt) {
    const hasExistingResume = Boolean(user?.resumeText);
    const {
      reply: turnReply,
      session: newSession,
      options,
      awaitingUpload,
      needsAnswer,
      questionText,
    } = await careerOnboarding.runOnboardingTurn({
      message,
      session,
      hasExistingResume,
      classifyRoleInput,
    });

    // The candidate asked a real question instead of giving a role
    // (e.g. "how does this work?") -- careerOnboarding.js deliberately
    // doesn't answer it itself (kept dependency-free/no AI calls), so
    // answer it here using the SAME general-chat composer the normal
    // (post-onboarding) chat path already uses, then re-prompt for the
    // role. Session/stage are unchanged -- still 'ask-role'.
    let reply = turnReply;
    if (needsAnswer && questionText) {
      try {
        const answer = await composeChatReply(questionText, [], { userId: user?._id });
        reply = `${answer}\n\nWhenever you're ready — what role are you targeting?`;
      } catch (err) {
        this.logger.warn('failed to answer onboarding question, falling back to reprompt', err.message);
        reply = "I couldn't quite answer that just now — could you try rephrasing? Or, whenever you're ready, just tell me the role you're targeting.";
      }
    }

    if (user && newSession.targetRole && newSession.targetRole !== user.targetJob) {
      try {
        await User.findByIdAndUpdate(user._id, { targetJob: newSession.targetRole });
      } catch (err) {
        this.logger.warn('failed to persist target role from onboarding, continuing', err.message);
      }
    }

    return this.buildSuccess(
      'route-request',
      {
        reply,
        routed: null,
        results: [],
        onboarding: { ...newSession, options: options || null, awaitingUpload: Boolean(awaitingUpload) },
      },
      startedAt
    );
  }

  /**
   * Runs a "single" or "parallel" routing decision: applies profile
   * defaults to each task's payload, short-circuits with a clarifying
   * reply if anything required is still missing, otherwise dispatches
   * via the existing executeSingle/executeParallel mechanics and
   * composes a reply from the result(s).
   * @private
   */
  async _runTasks(routed, message, history, user, startedAt) {
    const preparedTasks = [];
    const clarifications = [];

    for (const rawTask of routed.tasks) {
      const entry = findEntry(rawTask.agentName, rawTask.action);
      if (!entry) {
        // The classifier named something outside the catalog — skip it
        // rather than dispatching an unvalidated action to a real agent.
        this.logger.warn('classifier returned an unrecognized agentName/action pair, skipping', rawTask);
        continue;
      }
      const payload = applyDefaults(rawTask.payload || {}, entry.profileDefaults, user);
      const missing = findMissingRequired(payload, entry.requiredFields);
      if (missing.length) {
        clarifications.push(`For ${entry.summary.toLowerCase()} I still need ${describeMissing(missing)}.`);
        continue;
      }
      preparedTasks.push({ agentName: rawTask.agentName, action: rawTask.action, payload });
    }

    if (!preparedTasks.length) {
      const reply = clarifications.length
        ? clarifications.join(' ')
        : "I wasn't able to find enough detail to act on that — could you rephrase, or ask more specifically?";
      return this.buildSuccess('route-request', { reply, routed, results: [] }, startedAt);
    }

    const results =
      routed.mode === 'parallel' && preparedTasks.length > 1
        ? await this.executeParallel(preparedTasks)
        : [await this.executeSingle(preparedTasks[0].agentName, preparedTasks[0])];

    const reply = await composeFromResults(message, results, routed, { userId: user?._id });
    const finalReply = clarifications.length ? `${reply}\n\n(${clarifications.join(' ')})` : reply;
    return this.buildSuccess('route-request', { reply: finalReply, routed, results }, startedAt);
  }

  /**
   * Runs a named multi-agent chain from flows.js — each step's payload
   * is built from the flow's own `buildPayload(payload, priorResults)`,
   * so a later step can depend on an earlier step's ACTUAL output (not
   * just its input), which generic classification can't express. See
   * flows.js's header comment for why this doesn't reuse
   * executeSequential directly.
   * @private
   */
  async _runFlow(routed, message, history, user, startedAt) {
    const flow = getFlow(routed.flow);
    if (!flow) {
      this.logger.warn(`classifier named an unknown flow "${routed.flow}", falling back to plain conversation`);
      const reply = await composeChatReply(message, history, { userId: user?._id });
      return this.buildSuccess('route-request', { reply, routed, results: [] }, startedAt);
    }

    const payload = applyDefaults(routed.payload || {}, flow.profileDefaults, user);
    const missing = findMissingRequired(payload, flow.requiredFields);
    if (missing.length) {
      const reply = `To do that I still need ${describeMissing(missing)}.`;
      return this.buildSuccess('route-request', { reply, routed, results: [] }, startedAt);
    }

    // Run the flow in "waves" instead of one step at a time: a step marked
    // `independent: true` in flows.js (its buildPayload never reads
    // priorResults) joins the SAME wave as the step before it and they
    // dispatch together via Promise.allSettled, instead of waiting on a
    // result it doesn't actually need. A step that isn't marked
    // independent starts a new wave, which only begins once every prior
    // wave has finished — preserving the exact same priorResults contract
    // (the full array of every earlier result, in order) any dependent
    // step's buildPayload already relies on. Flows with no independent
    // steps (e.g. 'skill-gap-to-roadmap', where the roadmap step genuinely
    // needs the skill-gap step's output) behave exactly as before: one
    // wave per step, fully sequential.
    const results = [];
    let i = 0;
    let halted = false;
    while (i < flow.steps.length && !halted) {
      const waveStart = i;
      let waveEnd = i + 1;
      while (waveEnd < flow.steps.length && flow.steps[waveEnd].independent) waveEnd++;
      const wave = flow.steps.slice(waveStart, waveEnd);

      const settled = await Promise.allSettled(
        wave.map((step) => this.executeSingle(step.agentName, { action: step.action, payload: step.buildPayload(payload, results) }))
      );
      settled.forEach((outcome, idx) => {
        const step = wave[idx];
        if (outcome.status === 'fulfilled') {
          results.push(outcome.value);
        } else {
          results.push({
            success: false,
            agentName: step.agentName,
            action: step.action,
            data: null,
            error: { message: outcome.reason.message, name: outcome.reason.name },
            meta: { durationMs: 0, timestamp: new Date().toISOString() },
          });
          halted = true; // a later wave's payload may depend on this one — no point continuing the chain
        }
      });

      i = waveEnd;
    }

    const reply = await composeFromResults(message, results, routed, { userId: user?._id });
    return this.buildSuccess('route-request', { reply, routed, results }, startedAt);
  }

  /**
   * Dispatches ONE task to ONE named agent. This is the primitive every
   * other execution mode below is built on. Fully functional today —
   * specialized agents currently throw AgentNotImplementedError from
   * inside their own execute(), which is expected and bubbles up as-is
   * rather than being wrapped, so callers can distinguish "not built
   * yet" from "actually broke".
   *
   * @param {string} agentName
   * @param {import('../common/AgentTypes').AgentTask} task
   * @param {import('../common/AgentTypes').AgentContext} [context]
   * @returns {Promise<import('../common/AgentTypes').AgentResult>}
   */
  async executeSingle(agentName, task, context = {}) {
    const agent = this.registry.get(agentName); // throws AgentNotFoundError if unregistered
    this.logger.info(`dispatching -> ${agentName}.${task?.action}`);
    try {
      return await agent.execute(task, context);
    } catch (err) {
      if (err.isAgentError) throw err; // AgentNotImplementedError / AgentNotFoundError pass through unchanged
      throw new AgentExecutionError(agentName, task?.action, err);
    }
  }

  /**
   * Runs several tasks strictly in order. Each task's context gets the
   * accumulated results-so-far via `priorResults`, so a later agent in
   * the chain can use an earlier agent's output (e.g. Skill Gap Agent's
   * output feeding the Learning Roadmap Agent). By default a failed task
   * halts the remaining chain; set `haltOnError: false` on a task to
   * continue past its failure instead.
   *
   * @param {import('../common/AgentTypes').AgentTask[]} tasks
   * @param {import('../common/AgentTypes').AgentContext} [context]
   * @returns {Promise<import('../common/AgentTypes').AgentResult[]>}
   */
  async executeSequential(tasks, context = {}) {
    const results = [];
    for (const task of tasks) {
      try {
        const result = await this.executeSingle(task.agentName, task, { ...context, priorResults: results });
        results.push(result);
      } catch (err) {
        results.push({
          success: false,
          agentName: task.agentName,
          action: task.action,
          data: null,
          error: { message: err.message, name: err.name },
          meta: { durationMs: 0, timestamp: new Date().toISOString() },
        });
        if (task.haltOnError !== false) break;
      }
    }
    return results;
  }

  /**
   * Runs several tasks concurrently and independently via
   * Promise.allSettled — one task's failure never prevents the others
   * from completing. Order of the returned array matches the order of
   * `tasks`, not completion order.
   *
   * @param {import('../common/AgentTypes').AgentTask[]} tasks
   * @param {import('../common/AgentTypes').AgentContext} [context]
   * @returns {Promise<import('../common/AgentTypes').AgentResult[]>}
   */
  async executeParallel(tasks, context = {}) {
    const settled = await Promise.allSettled(
      tasks.map((task) => this.executeSingle(task.agentName, task, context))
    );
    return settled.map((outcome, i) =>
      outcome.status === 'fulfilled'
        ? outcome.value
        : {
            success: false,
            agentName: tasks[i].agentName,
            action: tasks[i].action,
            data: null,
            error: { message: outcome.reason.message, name: outcome.reason.name },
            meta: { durationMs: 0, timestamp: new Date().toISOString() },
          }
    );
  }
}

module.exports = OrchestratorAgent;
