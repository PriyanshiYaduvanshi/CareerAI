# ✦ CareerAI — AI Job Recommendation Platform

A **full-stack AI-powered career platform** for two kinds of accounts —
**candidates** (job search, resume, skills, interview prep, career planning) and **businesses** (job postings, applicant tracking, hiring emails, analytics) — built with React, Node.js, Express, MongoDB, and Google Gemini AI, and backed by a Retrieval-Augmented Generation (RAG) layer over MongoDB Atlas Vector Search plus a multi-agent orchestration system.

## 🚀 Quick Setup

### Prerequisites
- Node.js 18+
- MongoDB Atlas account. **Vector search (RAG) requires a cluster tier with Atlas Search enabled (M10+, Dedicated/Serverless, or Flex)** — an M0 free-tier cluster will run the app but the RAG-backed features (semantic job search, semantic skill-gap analysis, live market-data retrieval, etc.) need Atlas Search.
- Google Gemini API key (free at aistudio.google.com) — used both for generation (Gemini Pro) and for embeddings (`text-embedding-004`)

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

**Google Gemini API (free)** — https://aistudio.google.com/ → "Get API key" → copy to `GEMINI_API_KEY`. This single key powers both text generation and the embeddings used for RAG.

**MongoDB Atlas** — https://cloud.mongodb.com/ → create a cluster, a database user, and copy the connection string into `MONGO_URI`. For the RAG features, the cluster tier needs Atlas Search support (see Prerequisites above).

**Optional:** GitHub personal access token (higher rate limit for market data) and/or Adzuna API credentials (adds a third live job-market data source) — both are free; see `.env.example` for links.

### Step 4: Set Up Vector Search Indexes (one-time, required for RAG features)

```bash
cd backend
node scripts/setupVectorIndexes.js
```

Creates the Atlas Vector Search index on each of the five chunk collections (`resume_chunks`, `job_chunks`, `learning_chunks`, `interview_chunks`, `market_chunks`) plus the `learning_resources` catalog. Safe to re-run — existing indexes are skipped.

### Step 5: Run the App

```bash
# From the repo root
npm run backend     # Terminal 1 — nodemon, auto-restart
npm run frontend    # Terminal 2 — opens http://localhost:3000
```


