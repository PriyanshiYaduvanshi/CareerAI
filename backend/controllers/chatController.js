// controllers/chatController.js
const chatService = require('../services/chatService');

// Mirrors the length ceilings already used elsewhere in this codebase for
// free-text user input (e.g. applicationsController's coverLetter check) —
// generous enough for a real chat message, small enough to reject abuse.
const MAX_MESSAGE_LENGTH = 2000;

// The chat widget (components/common/Chatbot.js) keeps its whole session's
// messages client-side only (no server-side persistence, per the
// session-only conversation requirement) and sends the recent tail of it
// with every request so the Orchestrator's intent classification can
// resolve follow-up questions ("what about certifications?"). Capped
// generously but well short of anything that would meaningfully bloat a
// request — only the last few turns are ever used downstream anyway (see
// agents/orchestrator/taskRouter.js).
const MAX_HISTORY_TURNS = 20;

const sanitizeHistory = (history) => {
  if (!Array.isArray(history)) return [];
  return history
    .slice(-MAX_HISTORY_TURNS)
    .filter((turn) => turn && (turn.role === 'user' || turn.role === 'assistant') && typeof turn.text === 'string')
    .map((turn) => ({ role: turn.role, text: turn.text.slice(0, MAX_MESSAGE_LENGTH) }));
};

// Same "session-only, client-owned" treatment as history above — the
// guided career-onboarding wizard's state (agents/orchestrator/
// careerOnboarding.js) lives entirely on the chat widget and is sent
// back on every request; the server never stores it. Only a known-safe
// shape is accepted so a malformed/forged payload degrades to "no
// onboarding in progress" instead of reaching the Orchestrator.
const ONBOARDING_STAGES = new Set(['ask-role', 'ask-resume-choice', 'await-upload', 'done']);
const sanitizeCareerSession = (session) => {
  if (!session || typeof session !== 'object' || !ONBOARDING_STAGES.has(session.stage)) return null;
  return {
    stage: session.stage,
    targetRole: typeof session.targetRole === 'string' ? session.targetRole.slice(0, 150) : '',
    resumeSource: session.resumeSource === 'existing' || session.resumeSource === 'new' ? session.resumeSource : null,
  };
};

// @desc    Send a message to the chatbot and get a reply
// @route   POST /api/chat/message
// @body    { message: string, history?: Array<{ role: 'user'|'assistant', text: string }>,
//            careerSession?: Object, resetOnboarding?: boolean, resumeUploaded?: boolean }
const sendMessage = async (req, res, next) => {
  try {
    const { message, history, careerSession, resetOnboarding, resumeUploaded } = req.body;

    if (typeof message !== 'string' || !message.trim()) {
      return res.status(400).json({ success: false, message: 'Please provide a message' });
    }
    if (message.length > MAX_MESSAGE_LENGTH) {
      return res.status(400).json({ success: false, message: `Message is too long (max ${MAX_MESSAGE_LENGTH} characters)` });
    }

    const { reply, onboarding } = await chatService.getChatReply(
      message.trim(),
      {
        userId: req.user._id,
        history: sanitizeHistory(history),
        careerSession: sanitizeCareerSession(careerSession),
      },
      {
        resetOnboarding: resetOnboarding === true,
        resumeUploaded: resumeUploaded === true,
      }
    );

    res.json({ success: true, reply, onboarding });
  } catch (error) {
    next(error);
  }
};

module.exports = { sendMessage };
