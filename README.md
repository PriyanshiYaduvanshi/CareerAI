# ✨ CareerAI — AI Job Recommendation Platform

A **full-stack AI-powered career platform** for two kinds of accounts —
**candidates** (job search, resume, skills, interview prep, career
planning) and **businesses** (job postings, applicant tracking, hiring
emails, analytics) — built with React, Node.js, Express, MongoDB, and
Google Gemini AI, and backed by a Retrieval-Augmented Generation (RAG)
layer over MongoDB Atlas Vector Search plus a multi-agent orchestration
system.

---

## 📁 Folder Structure

```
ai-job-platform/
├── backend/
│   ├── agents/                        # Multi-agent system (see backend/agents/README.md)
│   │   ├── common/                    # BaseAgent, AgentRegistry, errors, input validation
│   │   ├── orchestrator/              # OrchestratorAgent: intent routing, chatbot replies,
│   │   │                              #   career-report flow, career-onboarding wizard
│   │   ├── resumeAgent/
│   │   ├── jobSearchAgent/
│   │   ├── skillGapAgent/
│   │   ├── learningRoadmapAgent/
│   │   ├── marketTrendAgent/
│   │   ├── interviewPrepAgent/
│   │   └── index.js                   # createAgentSystem() — the one wiring point
│   ├── config/
│   │   └── database.js                # MongoDB connection (retry + pooling)
│   ├── controllers/                   # One per resource — candidate + business sides
│   ├── data/                          # Static catalogs (courses, learning resources)
│   ├── middleware/
│   │   ├── auth.js                    # JWT verification + requireBusiness role guard
│   │   ├── apiCache.js                # Short-TTL in-memory GET cache (jobs listing)
│   │   └── errorHandler.js            # Global error handler
│   ├── models/                        # Mongoose schemas (see "Data model" below)
│   ├── routes/                        # Candidate + business + shared route modules
│   ├── scripts/                       # One-off / dev scripts (seeding, vector index setup, agent tests)
│   ├── services/                      # RAG, matching, market intelligence, caching, external APIs
│   ├── utils/                         # aiService (Gemini/Groq), ATS scoring, logging, retry, etc.
│   ├── server.js                      # Entry point
│   ├── package.json
│   └── .env.example
│
└── frontend/
    ├── public/
    │   └── index.html
    ├── src/
    │   ├── components/
    │   │   ├── common/                # Layout, Sidebar, TopBar, Chatbot, ApplyJobModal
    │   │   └── business/               # BusinessLayout, BusinessSidebar/Navbar, JobForm, StatCard
    │   ├── context/
    │   │   └── AuthContext.js         # Auth state management (candidate + business)
    │   ├── pages/                     # Candidate pages
    │   │   └── business/              # Business dashboard pages
    │   ├── styles/
    │   │   └── global.css
    │   ├── utils/
    │   │   └── api.js                 # Axios instance + all API endpoints
    │   ├── App.js                     # Router + role-based protected routes
    │   └── index.js
    ├── tailwind.config.js
    ├── craco.config.js
    └── package.json
```

---

## 🚀 Quick Setup

### Prerequisites
- Node.js 18+
- MongoDB Atlas account. **Vector search (RAG) requires a cluster tier with
  Atlas Search enabled (M10+, Dedicated/Serverless, or Flex)** — an M0
  free-tier cluster will run the app but the RAG-backed features
  (semantic job search, semantic skill-gap analysis, live market-data
  retrieval, etc.) need Atlas Search.
- Google Gemini API key (free at aistudio.google.com) — used both for
  generation (Gemini Pro) and for embeddings (`text-embedding-004`)

### Step 1: Clone & Install

```bash
# From the repo root — installs both backend and frontend
npm run install:all

# ...or individually
cd backend && npm install
cd ../frontend && npm install
```

### Step 2: Configure Environment

```bash
# Backend
cd backend
cp .env.example .env
```

Edit `backend/.env` (see `backend/.env.example` for the full, commented
list — reproduced here in summary):

```env
# Server
PORT=5000
NODE_ENV=development
LOG_LEVEL=info                 # error | warn | info | debug

# MongoDB
MONGO_URI=mongodb+srv://username:password@cluster.mongodb.net/ai-job-platform

# JWT
JWT_SECRET=your_super_secret_key_here
JWT_EXPIRES_IN=7d

# AI
GEMINI_API_KEY=your_gemini_api_key_here     # generation + embeddings
GROQ_API_KEY=your_groq_key_here             # optional fallback

FRONTEND_URL=http://localhost:3000

# Business → Candidate emails (optional — see "Email" below)
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=
SMTP_PASS=
SMTP_FROM=CareerAI Hiring <no-reply@careerai.com>

# Market Trend Agent — live external data (optional, sensible defaults work out of the box)
GITHUB_TOKEN=            # raises GitHub Search API limit 60 → 5,000 req/hr
ADZUNA_APP_ID=           # optional 3rd market data source (avg salary)
ADZUNA_APP_KEY=

# RAG / Vector Search
VECTOR_SEARCH_INDEX_NAME=vector_index
```

```bash
# Frontend
cd frontend
cp .env.example .env
```

Edit `frontend/.env`:
```env
REACT_APP_API_URL=http://localhost:5000/api
```

### Step 3: Get API Keys

**Google Gemini API (free)** — https://aistudio.google.com/ → "Get API
key" → copy to `GEMINI_API_KEY`. This single key powers both text
generation and the embeddings used for RAG.

**MongoDB Atlas** — https://cloud.mongodb.com/ → create a cluster, a
database user, and copy the connection string into `MONGO_URI`. For the
RAG features, the cluster tier needs Atlas Search support (see
Prerequisites above).

**Optional:** GitHub personal access token (higher rate limit for market
data) and/or Adzuna API credentials (adds a third live job-market data
source) — both are free; see `.env.example` for links.

### Step 4: Set Up Vector Search Indexes (one-time, required for RAG features)

```bash
cd backend
node scripts/setupVectorIndexes.js
```

Creates the Atlas Vector Search index on each of the five chunk
collections (`resume_chunks`, `job_chunks`, `learning_chunks`,
`interview_chunks`, `market_chunks`) plus the `learning_resources`
catalog. Safe to re-run — existing indexes are skipped.

### Step 5: Run the App

```bash
# From the repo root
npm run backend     # Terminal 1 — nodemon, auto-restart
npm run frontend    # Terminal 2 — opens http://localhost:3000
```

---

## 🧩 Two Account Types

Every user has a `role`: `candidate` (default) or `company`. The frontend
routes and the backend's `requireBusiness` middleware both gate access
based on this field:

- **Candidates** get the standard dashboard: jobs, resume, skill gap,
  interview prep, applications, learning, market trends, notifications,
  and the chatbot widget.
- **Companies** get a separate Business Dashboard (`/business/...`):
  posting/managing jobs, reviewing applicants, sending hiring emails,
  analytics, company profile, and business-scoped notifications/settings.
  Every `/api/business/*` route requires a `company`-role account.

---

## 🔌 API Reference

### Auth — `/api/auth`
| Method | Route | Description |
|--------|-------|-------------|
| POST | /register | Create account (candidate or company) |
| POST | /login | Login |
| GET  | /me | Get current user |

### Users — `/api/users`
| Method | Route | Description |
|--------|-------|-------------|
| GET | /profile | Get profile |
| PUT | /profile | Update profile (bio, skills, experience, education, avatar, etc.) |
| GET | /dashboard | Dashboard stats |

### Skills — `/api/skills`
| Method | Route | Description |
|--------|-------|-------------|
| GET | / | Get user skills |
| PUT | / | Update skills |

### Jobs (candidate-facing) — `/api/jobs`
| Method | Route | Description |
|--------|-------|-------------|
| GET | / | All jobs with filters (15s response cache) |
| GET | /recommended | AI-matched jobs for the current user |
| GET | /semantic-search | RAG/vector semantic job search |
| GET | /:id | Single job |
| POST | /:id/save | Toggle save job |
| POST | /seed | Seed sample jobs (dev only) |

### Applications — `/api/applications`
| Method | Route | Description |
|--------|-------|-------------|
| GET | /check/:jobId | Check whether the user already applied |
| POST | /apply/:jobId | Apply (resume upload) |
| GET | / | Get all of the user's applications |
| DELETE | /:id | Withdraw/remove |

### Resume — `/api/resume`
| Method | Route | Description |
|--------|-------|-------------|
| POST | /analyze | Upload + ATS analysis |

### Interview — `/api/interview`
| Method | Route | Description |
|--------|-------|-------------|
| GET | / | User's past interviews |
| POST | /start | Start a mock interview |
| POST | /:id/answer | Submit + evaluate an answer |

### AI (candidate-facing agents) — `/api/ai`
| Method | Route | Description |
|--------|-------|-------------|
| POST | /skill-gap | Skill gap analysis |
| POST | /market-trends | Job market analysis (RAG + live external data) |
| GET  | /market-trends/live | Live-only market data (no generation) |
| POST | /learning-roadmap | Personalized learning roadmap |
| POST | /learning-resources/search | RAG search over the learning resource catalog |

### Career — `/api/career`
| Method | Route | Description |
|--------|-------|-------------|
| POST | /report | Full career report (Orchestrator flow: skill gap → roadmap → market context) |
| POST | /report/stream | Same flow, streamed as NDJSON for the chatbot's step-by-step progress UI |

### Chat — `/api/chat`
| Method | Route | Description |
|--------|-------|-------------|
| POST | /message | Send a message; routed through the Orchestrator Agent, which classifies intent and dispatches to one or more specialized agents. Session/history and the guided career-onboarding wizard state are client-owned (not persisted server-side). |

### Notifications — `/api/notifications`
| Method | Route | Description |
|--------|-------|-------------|
| GET | / | List notifications |
| PATCH | /read-all | Mark all as read |
| PATCH | /:id/read | Mark one as read |
| DELETE | /:id | Delete |

### Search — `/api/search`
| Method | Route | Description |
|--------|-------|-------------|
| GET | / | Global search across the candidate's data (jobs, applications, etc.) |

### Business — Jobs — `/api/business/jobs` *(company role required)*
| Method | Route | Description |
|--------|-------|-------------|
| POST | / | Create a job posting |
| GET | / | List the company's job postings |
| GET | /:id | Single posting |
| PUT | /:id | Update |
| DELETE | /:id | Delete |
| PATCH | /:id/close | Close applications |
| PATCH | /:id/reopen | Reopen |

### Business — Applicants — `/api/business/applicants` *(company role required)*
| Method | Route | Description |
|--------|-------|-------------|
| GET | /stats/summary | Applicant status counts |
| GET | / | List applicants |
| GET | /:id | Single applicant |
| GET | /:id/resume | Applicant's resume |
| POST | /:id/analyze-resume | AI analysis of an applicant's resume against the job |
| PATCH | /:id/status | Update application status |
| POST | /:id/send-email | Send Shortlisted / Interview Invitation / Rejected / Custom email |
| GET | /:id/emails | Email history for one applicant |

`POST .../send-email` body:
```json
{
  "type": "shortlisted | interview | rejected | custom",
  "interviewDate": "2026-08-01T10:30:00.000Z",
  "meetingLink": "https://meet.google.com/xxx",
  "subject": "Custom subject",
  "message": "Custom message body",
  "updateStatus": true
}
```
Candidate name, company name, and job title are merged into the email
template automatically. Every send (success or failure) is logged to
`EmailHistory`; on success the application status is updated (unless
`updateStatus:false`) and a candidate notification is created. Interview
emails additionally save `interviewDate`/`meetingLink` onto the
application. Sending uses `backend/utils/emailService.js` (nodemailer);
without SMTP credentials configured it runs in "dry run" mode — fully
rendered and logged, nothing sent over the network.

### Business — Analytics / Profile / Settings / Inbox / Search *(company role required)*
| Method | Route | Description |
|--------|-------|-------------|
| GET | /api/business/analytics/dashboard | Hiring analytics |
| GET/PUT | /api/business/profile | Company profile |
| GET/PUT | /api/business/settings/notifications | Notification preferences |
| GET | /api/business/inbox/upcoming-interviews | Upcoming scheduled interviews |
| GET | /api/business/inbox/recent-emails | Recently sent candidate emails |
| GET | /api/business/search | Global search across the company's data |

---

## 🤖 Multi-Agent System (`backend/agents/`)

The platform's AI logic is organized as six specialized agents behind an
Orchestrator, rather than one monolithic AI service. Every agent extends
`BaseAgent`, is registered in `agents/index.js`, and is reached either
directly (`orchestrator.executeSingle/Sequential/Parallel`) or — for the
chatbot — via intent classification.

| Agent | Responsibilities |
|---|---|
| **Resume Agent** | Analysis, summarization, skill/experience/project extraction, RAG resume retrieval |
| **Job Search Agent** | Semantic (vector) job search, resume-to-job matching, ranking, filtered search |
| **Skill Gap Agent** | Resume-vs-job comparison (semantic RAG or keyword fallback), missing-skill/strength/weakness analysis, improvement suggestions |
| **Learning Roadmap Agent** | Personalized roadmap, certification/course/project recommendations, RAG learning-resource retrieval |
| **Market Trend Agent** | Trend/skill-demand/framework/industry analysis, combining internal RAG with live GitHub/Remotive/Adzuna data |
| **Interview Prep Agent** | Technical/HR/coding/project/company-specific/resume-grounded question generation, answer evaluation, a combined "full interview prep pack" action |

**Orchestrator Agent** (`agents/orchestrator/`) classifies chat intent
(`taskRouter.js`), dispatches to one or more agents in single/sequential/
parallel mode, composes natural-language replies (`replyComposer.js`),
builds request context from the candidate's profile
(`contextBuilder.js`), and runs two dedicated flows:
- **Chatbot** (`POST /api/chat/message`) — the only caller of the
  Orchestrator from an HTTP route; no controller calls a specialized
  agent directly.
- **Career Report** (`POST /api/career/report[/stream]`) — a fixed
  sequential flow (skill gap → learning roadmap → market context) plus a
  guided career-onboarding wizard for candidates without a profile yet
  (`careerOnboarding.js`).

See `backend/agents/README.md` for the full design write-up, including
the reuse-vs-extraction decisions, sequence diagrams, and testing
approach.

---

## 🔎 RAG / Vector Search Layer

Five chunk collections (`resume_chunks`, `job_chunks`, `learning_chunks`,
`interview_chunks`, `market_chunks`) plus the `learning_resources`
catalog are embedded with Gemini's `text-embedding-004` model
(`services/embeddingService.js`) and queried via MongoDB Atlas
`$vectorSearch` (`services/vectorSearchService.js`, wrapped by
`services/retrievalService.js` and
`services/learningResourceRetrievalService.js`). This grounds several
agent actions in retrieved evidence instead of a flat, hand-typed skill
list — e.g. semantic skill-gap analysis retrieves the most relevant
resume and job chunks before calling the AI comparison, and the chatbot's
career-onboarding flow indexes a candidate's resume as soon as it's
uploaded so later questions can retrieve from it.

`services/chunkService.js` handles chunking + indexing at every write
site (resume upload, job posting, applications, career report
generation); `scripts/setupVectorIndexes.js` provisions the underlying
Atlas Search indexes (see Step 4 above).

---

## 🌐 Live Market Intelligence

`services/marketIntelligenceService.js` collects trending languages,
popular frameworks, in-demand skills, and hiring trends from three
external sources (`services/externalApis/`):

| Source | Data | Auth |
|---|---|---|
| GitHub Search API | Trending languages, popular frameworks (star counts) | None required; optional `GITHUB_TOKEN` raises the rate limit 60 → 5,000 req/hr |
| Remotive | Most-demanded skills, hiring trends | None required |
| Adzuna | Average salary | Optional — only activates once `ADZUNA_APP_ID`/`ADZUNA_APP_KEY` are both set |

Every collection run is cached (`services/cacheService.js`, a
Mongo-backed TTL cache) to avoid re-hitting rate-limited APIs, persisted
as a queryable `MarketSnapshot`, and indexed into `market_chunks` for
RAG. `services/marketTrendService.js` folds this live data together with
retrieved RAG context before calling the Market Trend Agent's generation
step, so a market-trends response combines prior indexed analyses with
current external data in one call.

---

## 🛡️ Backend Hardening

- **Security:** Helmet, CORS scoped to `FRONTEND_URL`, NoSQL-injection
  key sanitization on `req.body`/`req.query`, JWT auth, bcrypt password
  hashing.
- **Rate limiting:** general API (500/15min), tighter auth endpoints
  (20/15min), and tighter AI/chat endpoints (60/15min each) since those
  call metered external providers.
- **Reliability:** exponential-backoff retry (`utils/retry.js`) wired
  into every Gemini/Groq call, embedding calls, and every external
  market-data API call; MongoDB connection retries on cold start
  (`config/database.js`).
- **Performance:** short-TTL in-memory cache on the jobs listing
  endpoint, `.lean()` on read-only queries, an aggregation replacing an
  N+1 applicant-count query, background (non-blocking) RAG indexing on
  every write path, and targeted Mongo indexes. See `OPTIMIZATIONS.md`
  for the full list.
- **Logging:** a small leveled logger (`utils/logger.js`,
  `LOG_LEVEL`-gated) used across the server, error handler, DB
  connection, and AI/market services.

---

## 🗄️ Data Model (`backend/models/`)

| Model | Purpose |
|---|---|
| `User` | Candidate or company account; profile, skills, experience, education; company-only profile/notification-prefs sub-fields |
| `Job` | Job postings (candidate-facing + business-owned) |
| `Application` | A candidate's application to a job; status, interview details |
| `Interview` | Mock interview sessions and evaluated answers |
| `EmailHistory` | Log of every business → candidate email sent |
| `Notification` | Candidate and business notifications |
| `LearningResource` | Static/curated learning-resource catalog (RAG-searchable) |
| `MarketSnapshot` | Structured, queryable history of each live market-data collection run |
| `MarketDataCache` | TTL cache backing `services/cacheService.js` |
| `ResumeChunk` / `JobChunk` / `LearningChunk` / `InterviewChunk` / `MarketChunk` | RAG chunk collections, embedded and vector-searchable (shared fields in `chunkSchemaFields.js`) |

---

## 🖥️ Frontend

**Candidate pages** (`src/pages/`): Landing, Role Selection, Sign-in
Select, Login/Register, Dashboard, Jobs + Job Detail, Profile, Skill Gap,
Resume, Interview, Applications, Notifications, Market Trends, Learning
(`OtherPages.js`).

**Business pages** (`src/pages/business/`): Business Dashboard, Manage
Jobs, Create/Edit Job, Applicants, Company Profile, Business Settings,
Business Notifications.

Routing (`src/App.js`) is role-gated: `PrivateRoute` sends `company`-role
users to `/business/dashboard`; `BusinessRoute` sends everyone else to
`/dashboard`. The chatbot widget (`components/common/Chatbot.js`) is
mounted once at the app root (outside `Layout`) so its session-only
conversation survives navigation, and only renders for logged-in
candidates.

Styling uses Tailwind CSS (via `craco.config.js` + PostCSS) plus
`src/styles/global.css`; charts use Recharts; icons use `lucide-react`.

---

## 🧪 Dev / Test Scripts (`backend/scripts/`)

Standalone Node scripts, most requiring no live DB or AI key (they use
dependency-injected fakes):

| Script | Purpose |
|---|---|
| `setupVectorIndexes.js` | One-time Atlas Vector Search index provisioning (see Step 4) |
| `seedLearningResources.js` | Seeds the `learning_resources` catalog |
| `testAgentFoundation.js` | Registry/dispatch infrastructure checks |
| `testAgentImplementation.js` | Checks over every implemented agent action, incl. a real multi-agent chain |
| `testOrchestratorIntentRouting.js` | Chat intent-classification checks |
| `testChatbotIntegration.js` | End-to-end chatbot → Orchestrator checks |
| `testCareerReportFlow.js` / `testCareerReportProgress.js` / `testCareerReportStreamHttp.js` | Career-report flow (sequential agent chain + streaming) checks |

---

## 🌐 Deployment

### Database → MongoDB Atlas

1. Create a cluster with Atlas Search support (M10+, Dedicated/Serverless,
   or Flex) if you want the RAG features in production
2. Network access → allow the deploy target's IP (or `0.0.0.0/0`)
3. Copy the connection string → `MONGO_URI`
4. Run `node scripts/setupVectorIndexes.js` once against it

---

## ⚡ Features Summary

| Feature | Status |
|---------|--------|
| JWT Authentication (candidate + company roles) | ✅ |
| Candidate profile, skills, resume upload/ATS analysis | ✅ |
| AI job matching (% score) + semantic (RAG) job search | ✅ |
| Skill gap analysis (keyword + semantic/RAG-grounded) | ✅ |
| AI mock interviews (technical/HR/coding/project/company-specific) | ✅ |
| Career planning roadmap + guided onboarding wizard | ✅ |
| Learning path generator + RAG resource retrieval | ✅ |
| Job market trends (RAG + live GitHub/Remotive/Adzuna data) | ✅ |
| Application tracker, saved jobs | ✅ |
| Notifications (candidate + business) | ✅ |
| Global search (candidate + business) | ✅ |
| Chatbot (Orchestrator-routed, multi-agent) | ✅ |
| Multi-agent system (6 specialized agents + Orchestrator) | ✅ |
| Business: job postings, applicant tracking, hiring emails, analytics | ✅ |
| Rate limiting, NoSQL-injection sanitization, retry/backoff, caching | ✅ |
| Groq fallback for AI generation | ✅ |
| Responsive UI (Tailwind) | ✅ |

---

## 🛠️ Tech Stack

**Frontend:** React 18, React Router v6, Axios, Recharts, Tailwind CSS
(CRACO), lucide-react

**Backend:** Node.js, Express, MongoDB, Mongoose, JWT, bcrypt, Multer,
Helmet, express-rate-limit, express-validator, nodemailer, pdf-parse

**AI:** Google Gemini (generation + `text-embedding-004` embeddings),
Groq Llama3 (fallback)

**RAG:** MongoDB Atlas Vector Search across 5 chunk collections + a
learning-resource catalog

**External data:** GitHub Search API, Remotive, Adzuna (optional)

**Deployment:** MongoDB
Atlas (DB)