// src/components/common/Chatbot.js
//
// Persistent floating chatbot widget for the User Dashboard.
//
// This is a thin UI shell around the existing chat API (utils/api.js ->
// chatAPI.sendMessage -> POST /api/chat/message), which is now backed
// end-to-end by the Orchestrator Agent (backend/agents/orchestrator/
// OrchestratorAgent.js) — this component itself did not need to change
// for that integration; it only had to keep sending each message (plus
// the session's own recent history) to the same endpoint it always did.
// It renders once at the App level (see App.js) rather than inside
// Layout.js, so the conversation survives navigating between dashboard
// pages instead of resetting on every route change — Layout is remounted
// per route by React Router, but this component isn't.
//
// State is intentionally local component state only (useState) — no
// localStorage/sessionStorage, no global store, no backend persistence.
// A full page refresh always clears it (nothing survives a remount from
// scratch), and closing the widget clears it explicitly too, per the
// "session-only conversation" requirement.
//
// GUIDED CAREER ONBOARDING — first thing shown on a new career session
// (see backend/agents/orchestrator/careerOnboarding.js for the state
// machine this drives): ask for a target role, then either offer to
// reuse the resume on file or collect a new one. Resume upload reuses
// the EXACT same API call ResumePage.js already makes (`resumeAPI.analyze`
// -> POST /api/resume/analyze) — no duplicate upload logic. `careerSession`
// is plain component state, sent back to the backend on every message
// exactly like `messages`-derived `history` already is; nothing about it
// is persisted anywhere either, so closing the widget (or a refresh)
// naturally starts a new career session next time it's opened.
//
// ORCHESTRATOR WORKFLOW INTEGRATION — the moment onboarding finishes
// (target role known + resume in hand, existing or freshly uploaded),
// this widget automatically kicks off the Orchestrator's full
// career-report workflow (backend/agents/orchestrator/careerReportFlow.js
// via careerAPI.streamReport -> POST /api/career/report/stream) and
// renders each step's real-time progress as its own message bubble
// (see ChatbotWorkflowStep.js): a step first appears as "...ing" with a
// spinner, then updates IN PLACE to its result once the backend reports
// it done — every prior step's bubble stays visible in the transcript,
// nothing is removed or collapsed. The one conditional step (the
// learning roadmap) simply renders a "skipped" note instead of a result
// when there's no skill gap to close, and the workflow continues
// straight on to the final report either way — see handleWorkflowEvent
// below. This is purely additive on top of the existing chat flow: the
// normal `sendChatMessage` path (onboarding turns, ordinary questions,
// follow-ups after the report is shown) is completely unchanged.
import { useEffect, useRef, useState } from 'react';
import { Maximize2, Minimize2, MessageCircle, Minus, Paperclip, RefreshCw, Send, X } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { chatAPI, resumeAPI, careerAPI } from '../../utils/api';
import ChatbotWorkflowStep from './ChatbotWorkflowStep';
import './Chatbot.css';

const MAX_MESSAGE_LENGTH = 2000; // mirrors the backend's chatController limit

// Assistant replies use simple **bold** markdown (e.g. careerOnboarding.js's
// "targeting **{role}**") for emphasis. The bubble below renders plain
// text, so without this, those asterisks would show up literally instead
// of as bold — this splits on **...** pairs and wraps the matched
// segments in <strong>, leaving everything else untouched.
const renderMarkdownBold = (text) => {
  const parts = String(text ?? '').split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, i) => {
    const match = /^\*\*([^*]+)\*\*$/.exec(part);
    return match ? <strong key={i}>{match[1]}</strong> : part;
  });
};

// Mirrors careerOnboarding.js's GREETING exactly — shown locally so the
// widget doesn't need a round trip just to display Step 1.
const CAREER_ONBOARDING_GREETING = '🚀 Want to accelerate your career?\nMention your target role / dream role below.';

const NOT_STARTED_SESSION = { stage: 'not-started', targetRole: '', resumeSource: null };
const FRESH_ONBOARDING_SESSION = { stage: 'ask-role', targetRole: '', resumeSource: null };

const isCompany = (user) => user?.role === 'company';

export default function Chatbot() {
  const { user } = useAuth();

  // 'closed' | 'open' | 'minimized' — a single source of truth for the
  // widget's visual state instead of separate boolean flags that could
  // drift out of sync with each other.
  const [windowState, setWindowState] = useState('closed');
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [isMaximized, setIsMaximized] = useState(false);
  const [error, setError] = useState('');
  // Guided career-onboarding wizard state — see the header comment above.
  const [careerSession, setCareerSession] = useState(NOT_STARTED_SESSION);
  const messagesEndRef = useRef(null);
  const inputRef = useRef(null);
  const resumeFileRef = useRef(null);

  useEffect(() => {
    if (windowState === 'open') {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, windowState]);

  useEffect(() => {
    if (windowState === 'open') inputRef.current?.focus();
  }, [windowState]);

  // Candidate-only, and only once logged in — mirrors App.js's own
  // isCompany() gate that keeps business accounts on their own dashboard.
  if (!user || isCompany(user)) return null;

  const clearConversation = () => {
    setMessages([]);
    setInput('');
    setError('');
    setCareerSession(NOT_STARTED_SESSION);
  };

  // Opening from fully-closed with no messages yet is "the chatbot opens
  // for the first time" — Step 1 of the guided career onboarding, shown
  // instantly with no round trip. Re-opening a minimized window (messages
  // already exist) or re-opening later in the same session does NOT
  // repeat it, per "do not ask again unless the user starts a new career
  // session".
  const handleOpen = () => {
    setWindowState('open');
    if (messages.length === 0 && careerSession.stage === 'not-started') {
      setMessages([{ id: `a-${Date.now()}`, role: 'assistant', text: CAREER_ONBOARDING_GREETING }]);
      setCareerSession(FRESH_ONBOARDING_SESSION);
    }
  };
  const handleMinimize = () => setWindowState('minimized');
  // Closing (not just minimizing) is the one action that must drop the
  // conversation immediately, per the session-only requirement — this
  // also means the NEXT open is a new career session, so onboarding runs
  // again automatically without any extra bookkeeping.
  const handleClose = () => {
    setWindowState('closed');
    clearConversation();
  };

  // Explicit "start a new career session" action (header button) — lets
  // the candidate re-run onboarding (new target role, new/existing
  // resume choice) without closing the widget and losing the rest of the
  // conversation.
  const resetCareerSession = () => {
    if (sending) return;
    setCareerSession(FRESH_ONBOARDING_SESSION);
    setMessages((prev) => [...prev, { id: `a-${Date.now()}`, role: 'assistant', text: CAREER_ONBOARDING_GREETING }]);
    setError('');
  };

  // Adds (or, if the stage already has a bubble, updates IN PLACE) one
  // step message — this is what makes a step's bubble go from "...ing" +
  // spinner straight to its result without a second bubble appearing.
  // One stage = one bubble, for the whole lifetime of the workflow run.
  const upsertStepMessage = (stage, patch) => {
    setMessages((prev) => {
      const idx = prev.findIndex((m) => m.type === 'step' && m.stage === stage);
      if (idx === -1) {
        return [...prev, { id: `step-${stage}`, role: 'assistant', type: 'step', stage, status: 'running', ...patch }];
      }
      const next = [...prev];
      next[idx] = { ...next[idx], ...patch };
      return next;
    });
  };

  // One NDJSON line from careerAPI.streamReport -> one UI update. Mirrors
  // exactly the event shape careerController.js's streamCareerReport
  // writes (itself just a pass-through of careerReportFlow.js's onStep
  // events) — see that file for the full step list and skip conditions.
  const handleWorkflowEvent = (event) => {
    if (event.type === 'step-start') {
      upsertStepMessage(event.stage, { status: 'running', label: event.label });
    } else if (event.type === 'step-done') {
      upsertStepMessage(event.stage, { status: event.status === 'failed' ? 'failed' : 'done', label: event.label, data: event.data });
    } else if (event.type === 'step-skipped') {
      // Only ever the learning-roadmap step (no skill gap found) — the
      // next stage's 'step-start' event follows right after this one, so
      // the workflow visibly continues instead of appearing to stop.
      upsertStepMessage(event.stage, { status: 'skipped', label: event.label, reason: event.reason });
    } else if (event.type === 'error') {
      setError(event.message || 'Something went wrong generating your career report.');
    }
    // 'complete' needs no separate bubble — the finalReport step's own
    // 'step-done' event already carries the full unified report.
  };

  // Fired automatically the moment onboarding lands on stage 'done' (see
  // the two call sites below) — runs the Orchestrator's full career-report
  // workflow and streams its progress into the chat, one bubble per step,
  // per the header comment above.
  const startCareerReportWorkflow = async (targetRole) => {
    if (!targetRole) return;
    setError('');
    setSending(true);
    try {
      await careerAPI.streamReport({ targetRole }, handleWorkflowEvent);
    } catch (err) {
      setError(err.message || 'Something went wrong generating your career report.');
    } finally {
      setSending(false);
    }
  };

  // Shared by the text-input form, the quick-reply buttons ("Use Existing
  // Resume" / "Upload New Resume"), and the post-upload confirmation
  // turn — every path ends up calling the same chat endpoint with the
  // current careerSession attached so the Orchestrator can advance (or
  // ignore) the onboarding wizard consistently.
  const sendChatMessage = async (text, extraFlags = {}) => {
    if (!text || sending) return;
    setMessages((prev) => [...prev, { id: `u-${Date.now()}`, role: 'user', text }]);
    setError('');
    setSending(true);
    const wasOnboardingDone = careerSession.stage === 'done';
    try {
      // Send the recent tail of this session's own messages as history —
      // lets the backend resolve follow-up questions ("what about
      // certifications?") without this widget persisting anything itself.
      const recentHistory = messages.slice(-10).map((m) => ({ role: m.role, text: m.text }));
      const { data } = await chatAPI.sendMessage(text, recentHistory, { careerSession, ...extraFlags });
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          text: data.reply,
          options: data.onboarding?.options || null,
          awaitingUpload: Boolean(data.onboarding?.awaitingUpload),
        },
      ]);
      if (data.onboarding) {
        setCareerSession(data.onboarding);
        // Onboarding just completed this turn (e.g. "Use Existing Resume")
        // -> kick off the full career-report workflow right away.
        if (data.onboarding.stage === 'done' && !wasOnboardingDone) {
          setSending(false);
          await startCareerReportWorkflow(data.onboarding.targetRole);
          return;
        }
      }
    } catch (err) {
      setError(err.response?.data?.message || 'Something went wrong. Please try again.');
    } finally {
      setSending(false);
    }
  };

  const handleSend = (e) => {
    e.preventDefault();
    const text = input.trim();
    if (!text) return;
    setInput('');
    sendChatMessage(text);
  };

  // Quick-reply buttons under the onboarding "existing vs. new resume"
  // prompt — sends the label itself as a normal chat message so it shows
  // up in the transcript just like anything the candidate typed.
  const handleQuickReply = (label) => sendChatMessage(label);

  const handleUploadClick = () => resumeFileRef.current?.click();

  // Reuses the EXACT same upload+analyze call ResumePage.js already makes
  // — this widget does not duplicate any upload/parsing/scoring logic,
  // it only reacts once that pipeline has finished. Also the first two
  // steps of the required progress list ("Uploading Resume..." ->
  // "Resume Uploaded") — shown as their own step bubble via
  // upsertStepMessage, same mechanism the rest of the workflow uses.
  const handleResumeFileSelected = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // allow re-selecting the same file later
    if (!file || sending) return;

    setMessages((prev) => [...prev, { id: `u-${Date.now()}`, role: 'user', text: `📎 Uploaded ${file.name}` }]);
    setError('');
    setSending(true);
    upsertStepMessage('resumeUpload', { status: 'running', label: 'Uploading Resume...' });
    try {
      const formData = new FormData();
      formData.append('resume', file);
      if (careerSession.targetRole) formData.append('targetRole', careerSession.targetRole);
      await resumeAPI.analyze(formData);
      upsertStepMessage('resumeUpload', { status: 'done', label: 'Resume Uploaded' });

      const recentHistory = messages.slice(-10).map((m) => ({ role: m.role, text: m.text }));
      const { data } = await chatAPI.sendMessage(`Resume uploaded: ${file.name}`, recentHistory, {
        careerSession,
        resumeUploaded: true,
      });
      setMessages((prev) => [...prev, { id: `a-${Date.now()}`, role: 'assistant', text: data.reply }]);
      if (data.onboarding) {
        setCareerSession(data.onboarding);
        if (data.onboarding.stage === 'done') {
          setSending(false);
          await startCareerReportWorkflow(data.onboarding.targetRole);
          return;
        }
      }
    } catch (err) {
      upsertStepMessage('resumeUpload', { status: 'failed', label: 'Resume Upload Failed' });
      setError(err.response?.data?.message || 'Resume upload failed. Please try again.');
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="chatbot-root">
      {windowState === 'closed' && (
        <button type="button" className="chatbot-fab" onClick={handleOpen} aria-label="Open chat assistant">
          <MessageCircle size={24} />
        </button>
      )}

      {windowState === 'minimized' && (
        <button type="button" className="chatbot-minimized" onClick={handleOpen} aria-label="Expand chat assistant">
          <span className="chatbot-minimized-title">
            <MessageCircle size={16} />
            AI Assistant
          </span>
          <span
            className="chatbot-icon-btn"
            role="button"
            tabIndex={0}
            aria-label="Close chat"
            onClick={(e) => { e.stopPropagation(); handleClose(); }}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.stopPropagation(); handleClose(); } }}
          >
            <X size={14} />
          </span>
        </button>
      )}

      {windowState === 'open' && (
        <div className={`chatbot-panel card${isMaximized ? ' chatbot-panel-maximized' : ''}`} role="dialog" aria-label="Chat assistant">
          <div className="chatbot-header">
            <div className="chatbot-header-title">
              <span className="chatbot-status-dot" />
              AI Assistant
            </div>
            <div className="chatbot-header-actions">
              <button
                type="button"
                className="chatbot-icon-btn"
                onClick={resetCareerSession}
                disabled={sending}
                aria-label="Start a new career session"
                title="Start a new career session"
              >
                <RefreshCw size={15} />
              </button>
              <button type="button" className="chatbot-icon-btn" onClick={handleMinimize} aria-label="Minimize chat">
                <Minus size={16} />
              </button>
              <button
                type="button"
                className="chatbot-icon-btn"
                onClick={() => setIsMaximized((m) => !m)}
                aria-label={isMaximized ? 'Restore chat' : 'Maximize chat'}
                title={isMaximized ? 'Restore' : 'Maximize'}
              >
                {isMaximized ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
              </button>
              <button type="button" className="chatbot-icon-btn" onClick={handleClose} aria-label="Close chat">
                <X size={16} />
              </button>
            </div>
          </div>

          <div className="chatbot-messages">
            {messages.length === 0 && (
              <div className="chatbot-empty">
                <MessageCircle size={26} />
                <p>Say hello to get started.</p>
              </div>
            )}
            {messages.map((m, i) => {
              // Onboarding quick-reply/upload controls only ever apply to
              // the most recent assistant turn — once the conversation
              // moves on, older prompts stay as plain text (no stale
              // buttons attached to a bygone step).
              const isLatest = i === messages.length - 1;

              // Orchestrator workflow progress bubbles (see the header
              // comment's "ORCHESTRATOR WORKFLOW INTEGRATION" note) render
              // through their own component instead of the plain-text
              // bubble below — each one updates in place as its backend
              // event arrives, and every step's bubble stays in the
              // transcript once rendered, same as any other message here.
              if (m.type === 'step') {
                return (
                  <div key={m.id} className="chatbot-message chatbot-message-assistant">
                    <ChatbotWorkflowStep stage={m.stage} status={m.status} label={m.label} data={m.data} reason={m.reason} />
                  </div>
                );
              }

              return (
                <div key={m.id} className={`chatbot-message chatbot-message-${m.role}`}>
                  <div className="chatbot-bubble">
                    {renderMarkdownBold(m.text)}
                    {isLatest && m.role === 'assistant' && m.options && !sending && (
                      <div className="chatbot-quick-replies">
                        {m.options.map((opt) => (
                          <button
                            key={opt}
                            type="button"
                            className="chatbot-quick-reply-btn"
                            onClick={() => handleQuickReply(opt)}
                          >
                            {opt}
                          </button>
                        ))}
                      </div>
                    )}
                    {isLatest && m.role === 'assistant' && m.awaitingUpload && !sending && (
                      <div className="chatbot-quick-replies">
                        <button type="button" className="chatbot-quick-reply-btn" onClick={handleUploadClick}>
                          <Paperclip size={13} /> Upload Resume
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
            <div ref={messagesEndRef} />
          </div>

          {error && <div className="chatbot-error">{error}</div>}

          {/* Reuses the existing resume upload+analyze pipeline
              (utils/api.js's resumeAPI.analyze -> POST /api/resume/analyze,
              the same call ResumePage.js makes) — no separate upload logic
              is implemented here. */}
          <input
            ref={resumeFileRef}
            type="file"
            accept=".pdf,.txt"
            style={{ display: 'none' }}
            onChange={handleResumeFileSelected}
          />

          <form className="chatbot-input-row" onSubmit={handleSend}>
            {careerSession.stage === 'await-upload' && (
              <button
                type="button"
                className="chatbot-icon-btn chatbot-attach-btn"
                onClick={handleUploadClick}
                disabled={sending}
                aria-label="Upload resume"
                title="Upload resume"
              >
                <Paperclip size={16} />
              </button>
            )}
            <input
              ref={inputRef}
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Type a message..."
              maxLength={MAX_MESSAGE_LENGTH}
              disabled={sending}
              aria-label="Type a message"
            />
            <button
              type="submit"
              className="chatbot-send-btn"
              disabled={sending || !input.trim()}
              aria-label="Send message"
            >
              {sending ? <span className="spinner spinner-sm" /> : <Send size={16} />}
            </button>
          </form>
        </div>
      )}
    </div>
  );
}