// src/components/common/ChatbotWorkflowStep.js
//
// Renders ONE step of the Orchestrator's career-report workflow
// (backend/agents/orchestrator/careerReportFlow.js) inside the chatbot's
// message list — used by Chatbot.js for every NDJSON event it receives
// from careerAPI.streamReport (utils/api.js -> POST
// /api/career/report/stream). Purely presentational: it only ever reads
// the `data` the backend already computed for that step; it never
// recomputes, re-scores, or re-ranks anything itself.
//
// A single step message goes through up to three visual states as its
// backend event(s) arrive, in place (same bubble, never a new one):
//   running  -> spinner + the step's "...ing" label
//   done     -> checkmark + the step's result content
//   skipped  -> a muted "skipped" note (only ever the learning-roadmap
//               step, when no skill gap was found — never breaks the
//               workflow, the next step's bubble simply appears next)
//   failed   -> a small inline warning, so one step's backend hiccup
//               doesn't look like the whole chat froze
import { AlertTriangle, Check, SkipForward } from 'lucide-react';

const StepIcon = ({ status }) => {
  if (status === 'running') return <span className="spinner spinner-sm chatbot-step-spinner" />;
  if (status === 'done') return <Check size={13} className="chatbot-step-icon chatbot-step-icon-done" />;
  if (status === 'skipped') return <SkipForward size={13} className="chatbot-step-icon chatbot-step-icon-skipped" />;
  return <AlertTriangle size={13} className="chatbot-step-icon chatbot-step-icon-failed" />;
};

const Chip = ({ children, tone }) => <span className={`chatbot-chip${tone ? ` chatbot-chip-${tone}` : ''}`}>{children}</span>;

const ChipList = ({ items, tone, empty }) => {
  if (!items || items.length === 0) return empty ? <p className="chatbot-step-muted">{empty}</p> : null;
  return (
    <div className="chatbot-chip-list">
      {items.map((s, i) => (
        <Chip key={`${s}-${i}`} tone={tone}>{s}</Chip>
      ))}
    </div>
  );
};

const ScoreBar = ({ label, value }) => {
  const pct = Math.max(0, Math.min(100, Number(value) || 0));
  return (
    <div className="chatbot-score">
      <div className="chatbot-score-row">
        <span>{label}</span>
        <span className="chatbot-score-value">{pct}%</span>
      </div>
      <div className="chatbot-score-track">
        <div className="chatbot-score-fill" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
};

// ── Per-stage result bodies — each only reads the `data` shape that
// stage's backend event actually carries (see careerReportFlow.js's
// STAGE_LABELS/onStep events). ──────────────────────────────────────────
const ResumeAnalysisBody = ({ data }) => {
  if (!data) return null;
  return (
    <>
      {typeof data.atsScore === 'number' && <ScoreBar label="ATS Score" value={data.atsScore} />}
      {data.overallFeedback && <p className="chatbot-step-text">{data.overallFeedback}</p>}
      {Array.isArray(data.strengths) && data.strengths.length > 0 && (
        <ul className="chatbot-step-list">
          {data.strengths.slice(0, 3).map((s, i) => <li key={i}>{s}</li>)}
        </ul>
      )}
    </>
  );
};

const SkillsExtractionBody = ({ data }) => <ChipList items={data?.skills} empty="No skills detected in the resume text." />;

const JobMatchingBody = ({ data }) => {
  if (!data) return null;
  if (!data.count) return <p className="chatbot-step-muted">No active job postings matched this role yet.</p>;
  return (
    <>
      <p className="chatbot-step-text">{data.count} matching job{data.count === 1 ? '' : 's'} found — top matches:</p>
      <div className="chatbot-job-list">
        {(data.topMatches || []).slice(0, 3).map((j) => (
          <div className="chatbot-job-card" key={j.jobId || `${j.title}-${j.company}`}>
            <div className="chatbot-job-card-main">
              <span className="chatbot-job-title">{j.title}</span>
              <span className="chatbot-job-company">{j.company}{j.location ? ` · ${j.location}` : ''}</span>
            </div>
            {typeof j.matchScore === 'number' && <span className="chatbot-job-score">{Math.round(j.matchScore)}%</span>}
          </div>
        ))}
      </div>
    </>
  );
};

const ResumeJobComparisonBody = ({ data, reason }) => {
  if (!data) return <p className="chatbot-step-muted">{reason || 'Skipped.'}</p>;
  return (
    <>
      {data.comparedAgainst && (
        <p className="chatbot-step-text">
          Compared against <strong>{data.comparedAgainst.title}</strong> at {data.comparedAgainst.company}
          {typeof data.overallMatch === 'number' ? ` — ${Math.round(data.overallMatch)}% match` : ''}.
        </p>
      )}
      {Array.isArray(data.matchedRequiredSkills) && data.matchedRequiredSkills.length > 0 && (
        <>
          <p className="chatbot-step-subheading">Matching skills</p>
          <ChipList items={data.matchedRequiredSkills} tone="green" />
        </>
      )}
      {Array.isArray(data.missingRequiredSkills) && data.missingRequiredSkills.length > 0 && (
        <>
          <p className="chatbot-step-subheading">Missing skills</p>
          <ChipList items={data.missingRequiredSkills} tone="red" />
        </>
      )}
    </>
  );
};

const SkillGapBody = ({ data }) => {
  if (!data) return null;
  const missingSkillNames = Array.isArray(data.missingSkills)
    ? data.missingSkills.map((s) => (typeof s === 'string' ? s : s?.skill)).filter(Boolean) : [];
  return (
    <>
      {typeof data.overallMatch === 'number' && <ScoreBar label="Readiness Score" value={data.overallMatch} />}
      {missingSkillNames.length > 0 ? (
        <>
          <p className="chatbot-step-subheading">Missing skills</p>
          <ChipList items={missingSkillNames} tone="red" />
        </>
      ) : (
        <p className="chatbot-step-muted">No significant skill gap found.</p>
      )}
    </>
  );
};

const LearningRoadmapBody = ({ data, reason }) => {
  if (!data) return <p className="chatbot-step-muted">{reason || 'Skipped — no skill gap detected.'}</p>;
  return (
    <>
      <p className="chatbot-step-text">
        <strong>{data.roadmapTitle || 'Your learning roadmap'}</strong>{data.totalDuration ? ` · ${data.totalDuration}` : ''}
      </p>
      {data.summary && <p className="chatbot-step-text">{data.summary}</p>}
      {Array.isArray(data.phases) && data.phases.length > 0 && (
        <ol className="chatbot-step-list">
          {data.phases.slice(0, 4).map((p, i) => (
            <li key={i}>{p.title || p.name || `Phase ${i + 1}`}{p.duration ? ` (${p.duration})` : ''}</li>
          ))}
        </ol>
      )}
    </>
  );
};

const FinalReportBody = ({ data }) => {
  if (!data) return null;
  return (
    <>
      <p className="chatbot-step-text">{data.recommendation}</p>
      <div className="chatbot-report-summary">
        {data.resumeAnalysis && typeof data.resumeAnalysis.atsScore === 'number' && (
          <span className="chatbot-report-stat">ATS {data.resumeAnalysis.atsScore}/100</span>
        )}
        <span className="chatbot-report-stat">{data.matchingJobs?.count ?? 0} job match{data.matchingJobs?.count === 1 ? '' : 'es'}</span>
        <span className="chatbot-report-stat">{data.hasSkillGap ? 'Skill gap found' : 'Ready to apply'}</span>
        {data.learningRoadmap && <span className="chatbot-report-stat">Roadmap included</span>}
      </div>
    </>
  );
};

const STAGE_BODIES = {
  resumeUpload: null, // label-only step, no rich body
  resumeAnalysis: ResumeAnalysisBody,
  skillsExtraction: SkillsExtractionBody,
  jobMatching: JobMatchingBody,
  resumeJobComparison: ResumeJobComparisonBody,
  skillGapAnalysis: SkillGapBody,
  learningRoadmap: LearningRoadmapBody,
  finalReport: FinalReportBody,
};

export default function ChatbotWorkflowStep({ stage, status, label, data, reason }) {
  const Body = STAGE_BODIES[stage];
  return (
    <div className={`chatbot-step chatbot-step-${status}`}>
      <div className="chatbot-step-header">
        <StepIcon status={status} />
        <span className="chatbot-step-label">{label}</span>
      </div>
      {status === 'done' && Body && (
        <div className="chatbot-step-body">
          <Body data={data} reason={reason} />
        </div>
      )}
      {status === 'skipped' && (
        <div className="chatbot-step-body">
          <p className="chatbot-step-muted">{reason || 'Skipped.'}</p>
        </div>
      )}
      {status === 'failed' && (
        <div className="chatbot-step-body">
          <p className="chatbot-step-muted">This step ran into a problem — continuing with the rest of the workflow.</p>
        </div>
      )}
    </div>
  );
}
