// controllers/careerController.js
//
// WHY THIS FILE EXISTS
// ---------------------
// The one HTTP entry point into the Orchestrator's career-report
// workflow (agents/orchestrator/OrchestratorAgent.js#runCareerReportFlow).
// This controller does no business logic of its own — it only reads the
// request, resolves the acting user, and hands off to the Orchestrator,
// exactly like every other controller in this codebase resolves
// `req.user` then calls into utils/aiService.js or a service. The
// Orchestrator is instantiated once at module load (agents/index.js's
// `createAgentSystem()` factory is cheap and side-effect-free — it just
// registers plain objects), not per-request, since nothing about it is
// request-scoped.
//
// This is intentionally separate from routes/chat.js /
// controllers/chatController.js — the chatbot UI is untouched by this
// module.

const { createAgentSystem } = require('../agents');

const { orchestrator } = createAgentSystem();

// @desc    Run the full career-report workflow: Resume Analysis -> Extract
//          Skills -> Search Matching Jobs -> Compare Resume with Job
//          Requirements -> Skill Gap Analysis -> (conditionally) Generate
//          Learning Roadmap -> Generate Unified Career Report.
// @route   POST /api/career/report
// @access  Private
const generateCareerReport = async (req, res, next) => {
  try {
    const { targetRole, resumeText, location, duration } = req.body;

    const result = await orchestrator.runCareerReportFlow(
      { targetRole, resumeText, location, duration },
      { userId: req.user._id }
    );

    if (!result.success) {
      // Missing required input (e.g. no target role and none on file, no
      // resume text and none on file) — a client error, not a server one.
      return res.status(400).json({ success: false, message: result.error?.message || 'Unable to generate career report.' });
    }

    res.json({ success: true, data: result.data });
  } catch (error) {
    next(error);
  }
};

// @desc    Same workflow as POST /report, but streams each step's
//          real-time progress as newline-delimited JSON (NDJSON) instead
//          of waiting for the whole thing and returning one JSON blob.
//          Written for the chat widget (components/common/Chatbot.js) to
//          render "Analyzing Resume... -> Display Resume Summary" etc.
//          live, per the "Integrate the Orchestrator workflow into the
//          chatbot" requirement. No business logic lives here — this is
//          only a thin transport-layer wrapper around the exact same
//          `orchestrator.runCareerReportFlow` the non-streaming route
//          above already calls, with an `onStep` progress callback
//          (agents/orchestrator/careerReportFlow.js) that writes one
//          line per event instead of being ignored.
//
//          Each line is one JSON object, one of:
//            {"type":"step-start", "stage": "...", "label": "..."}
//            {"type":"step-done"|"step-skipped", "stage": "...", "label": "...", "status"?, "data"?, "reason"?}
//            {"type":"complete", "report": {...}, "steps": {...}}
//            {"type":"error", "message": "..."}
// @route   POST /api/career/report/stream
// @access  Private
const streamCareerReport = async (req, res) => {
  const { targetRole, resumeText, location, duration } = req.body;

  // NDJSON over a normal chunked HTTP response (not SSE) so the existing
  // axios-based auth flow (Authorization header, see frontend/src/utils/
  // api.js) keeps working unchanged — no separate token-in-query-string
  // scheme needed just to satisfy EventSource's no-custom-headers limit.
  res.setHeader('Content-Type', 'application/x-ndjson');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('X-Accel-Buffering', 'no'); // hint for any proxy (e.g. nginx) not to buffer this
  if (typeof res.flushHeaders === 'function') res.flushHeaders();

  const writeEvent = (event) => {
    res.write(`${JSON.stringify(event)}\n`);
    if (typeof res.flush === 'function') res.flush(); // flush past compression middleware, if active
  };

  try {
    const result = await orchestrator.runCareerReportFlow(
      { targetRole, resumeText, location, duration },
      { userId: req.user._id },
      (event) => writeEvent({ type: `step-${event.phase}`, ...event })
    );

    if (!result.success) {
      writeEvent({ type: 'error', message: result.error?.message || 'Unable to generate career report.' });
    } else {
      writeEvent({ type: 'complete', report: result.data.report, steps: result.data.steps });
    }
  } catch (error) {
    writeEvent({ type: 'error', message: 'Something went wrong generating the career report.' });
  } finally {
    res.end();
  }
};

module.exports = { generateCareerReport, streamCareerReport };
