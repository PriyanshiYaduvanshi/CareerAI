// routes/career.js
const express = require('express');
const { generateCareerReport, streamCareerReport } = require('../controllers/careerController');
const { protect } = require('../middleware/auth');

const router = express.Router();

router.use(protect);

// The Orchestrator's central career-report workflow (see
// agents/orchestrator/OrchestratorAgent.js#runCareerReportFlow).
router.post('/report', generateCareerReport);

// Same workflow, streamed as NDJSON for the chatbot's real-time,
// step-by-step progress UI (components/common/Chatbot.js).
router.post('/report/stream', streamCareerReport);

module.exports = router;
