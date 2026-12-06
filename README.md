# 📚 Paperbase Research Hub

<p align="center">
  <img src="public/PB.png" alt="Paperbase Logo" width="120" />
</p>

<p align="center">
  <strong>An offline-first research paper organizer with AI-powered insights, annotations, and citation management.</strong>
</p>

<p align="center">
  Built for researchers, students, and academics who want clarity over chaos.
</p>

<p align="center">
  <!-- Build / Stack -->
  <img src="https://img.shields.io/badge/Frontend-React%2018-61DAFB?style=flat-square&logo=react&logoColor=white" />
  <img src="https://img.shields.io/badge/Backend-Express-black?style=flat-square&logo=express" />
  <img src="https://img.shields.io/badge/Language-TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white" />
  <img src="https://img.shields.io/badge/Styling-TailwindCSS-38BDF8?style=flat-square&logo=tailwindcss&logoColor=white" />
</p>

<p align="center">
  <!-- Auth / DB / Storage -->
  <img src="https://img.shields.io/badge/Auth-Clerk-6C47FF?style=flat-square&logo=clerk&logoColor=white" />
  <img src="https://img.shields.io/badge/Database-PostgreSQL%2016-4169E1?style=flat-square&logo=postgresql&logoColor=white" />
  <img src="https://img.shields.io/badge/Storage-Cloudflare%20R2-F38020?style=flat-square&logo=cloudflare&logoColor=white" />
  <img src="https://img.shields.io/badge/Offline--First-IndexedDB-orange?style=flat-square" />
</p>

<p align="center">
  <!-- AI / Hosting -->
  <img src="https://img.shields.io/badge/AI-Google%20Gemini-4285F4?style=flat-square&logo=google&logoColor=white" />
  <img src="https://img.shields.io/badge/Hosting-InterServer%20Docker%20%2B%20Caddy-2496ED?style=flat-square&logo=docker&logoColor=white" />
</p>

<p align="center">
  <!-- Project Meta -->
  <img src="https://img.shields.io/badge/Architecture-Offline--First-blueviolet?style=flat-square" />
  <img src="https://img.shields.io/badge/Security-Clerk%20JWT%20%2B%20Helmet-success?style=flat-square" />
  <img src="https://img.shields.io/badge/Status-Production-brightgreen?style=flat-square" />
</p>

---

## ✨ What is Paperbase?

Paperbase is a full-stack research workspace designed to organize papers, extract knowledge, and scale research workflows — without losing control over your data.

It combines:

- 📄 **Local-first document storage** (IndexedDB + `localStorage` for instant zero-latency reading)
- ☁️ **Zero-VPS-load cloud PDF storage** (Cloudflare R2 via direct SigV4 presigned URLs)
- 🧠 **AI-powered metadata extraction** (Google Gemini)
- 🔐 **Authenticated API access** (Clerk JWT verification via `@clerk/backend`)
- 🐘 **Self-hosted PostgreSQL 16** (durable metadata, notes, highlights, and citations)
- 🔄 **Silent background reconciliation** (automatically syncs offline/legacy local PDFs to R2)
- 🐳 **Single-VPS Docker deployment** (Express + Caddy HTTPS + GitHub Actions CI/CD)

## 🚀 Feature Highlights

### 🗂️ Research Organization

- Project-centric research workflows
- Multiple documents per project
- Clean per-user isolation enforced by authenticated Express routes
- Global file deduplication (SHA-256)

### 📄 PDF Reading & Annotation

- High-performance in-browser PDF viewer (`react-pdf` / locally bundled `pdfjs-dist` worker)
- Persistent highlights & notes
- Page-linked and highlight-linked annotations
- Zoom, fullscreen, and navigation controls

### 🧠 AI-Powered Intelligence

- PDF metadata extraction using Google Gemini
- Automated citation generation
- Document-level and project-level insights
- Cached AI results (`globalKnowledgeStore`) to avoid reprocessing

### 📝 Notes & Highlights

- Color-coded highlights (Yellow, Green, Blue, Pink, Orange)
- Contextual notes tied to text or pages
- Sidebar navigation for quick access
- Restores seamlessly after document recovery

### 📚 Citation Management

**Formats supported:**
- APA
- IEEE
- MLA
- BibTeX

- Export as `.txt`, `.bib`, or `.rtf`
- Deterministic citation IDs (`{fileHash}_{format}`)
- Manual BibTeX editing supported

### 🗑️ Smart Trash System

- Soft delete with 10-day retention (`deleted_at`, `trash_until`)
- Restore documents with notes & highlights intact
- Reference-aware hard delete across local IndexedDB and PostgreSQL

## 🧱 System Architecture

### High-Level Overview

```mermaid
flowchart TB
  User["Researcher (Browser SPA)"]

  subgraph Browser["Browser Local Storage"]
    IDB["IndexedDB (paperbase-global-files)\nPDF binaries keyed by SHA-256"]
    LS["localStorage\nProjects, docs, notes, highlights, AI cache"]
    BgSync["backgroundSync.ts\nSerial R2 & metadata reconciliation"]
  end

  subgraph Edge["Identity & Cloud Object Storage"]
    Clerk["Clerk Auth\nSession & JWTs"]
    R2["Cloudflare R2 (paperbase-files)\nPrivate bucket, 9.5 GB cap"]
  end

  subgraph VPS["InterServer VPS (Docker Compose + Shared Caddy)"]
    Caddy["Shared Caddy Proxy\nHTTPS paperbase-hub.duckdns.org"]
    App["paperbase-app (:3001)\nExpress API + Static Vite dist/"]
    PG["paperbase-db\nPostgreSQL 16 (internal network)"]
    Backup["Nightly Cron\nAES-256 pg_dump -> GitHub backup repo"]
  end

  Gemini["Google Gemini API\nIn-memory PDF metadata extraction"]

  User <--> IDB
  User <--> LS
  User --> BgSync
  User <--> Clerk
  User <-->|"60s SigV4 Presigned PUT / GET (0 VPS bytes)"| R2
  User -->|"Clerk Bearer JWT"| Caddy
  Caddy --> App
  App -->|"Ownership-scoped SQL"| PG
  App -->|"Presign / 5-byte %PDF- verify / delete"| R2
  App -->|"PDF buffer"| Gemini
  PG --> Backup
```

### 🔄 Core Workflows

#### 1. Upload, Direct-to-R2 Backup & AI Extraction

```mermaid
sequenceDiagram
  participant Browser as Browser (ProjectPage)
  participant IDB as IndexedDB
  participant API as Express API (:3001)
  participant R2 as Cloudflare R2
  participant Gemini as Google Gemini
  participant PG as PostgreSQL 16

  Browser->>Browser: Compute SHA-256 hash & check 50 MB limit
  Browser->>IDB: Save PDF locally (instant zero-latency open)
  Browser->>API: POST /api/files/presign-upload
  API->>PG: Check r2:* dedup & 9.5 GB cap
  alt Not yet in R2
    API-->>Browser: 60s SigV4 PUT URL (ContentLength + ChecksumSHA256)
    Browser->>R2: Direct PUT PDF bytes
    Browser->>API: POST /api/files/confirm
    API->>R2: HeadObject + 5-byte %PDF- check
    API->>PG: Store storage_url = r2:users/{userId}/{hash}.pdf
  end
  Browser->>API: POST /api/extract-pdf (cache miss)
  API->>Gemini: Extract bibliographic metadata
  Gemini-->>Browser: Structured metadata -> citations
  Browser->>API: PUT /api/documents & PUT /api/citations
  API->>PG: Persist metadata & citations
```

#### 2. Cross-Device R2 Recovery & Silent Background Sync

```mermaid
flowchart LR
  Open["Open Project or Browser 'online' Event"] --> CheckLocal{"PDF in IndexedDB?"}
  CheckLocal -->|"Yes"| ReadFast["Render immediately in PDFViewer"]
  CheckLocal -->|"No (new device / Incognito)"| PresignGet["GET /api/files/{hash}/presign-download"]
  PresignGet --> FetchR2["Fetch directly from Cloudflare R2"]
  FetchR2 --> CacheIDB["Save to IndexedDB & render"]

  Open --> Reconcile["reconcileProjectStorage() (Serial Queue = 1)"]
  Reconcile --> Compare{"storage_url starts with r2:?"}
  Compare -->|"Yes"| Done["Already backed up"]
  Compare -->|"No (legacy local-only / offline upload)"| Backfill["Backfill /api/documents + Direct PUT to R2 + /confirm"]
```

### 🔑 Core Design Principles

- **Offline-first** → IndexedDB / `localStorage` is primary for instant UI response
- **Direct-to-R2 presigned URLs** → PDFs upload/download directly between browser and Cloudflare R2 (0 bytes stored on or proxied through the VPS)
- **Silent background sync** → Automatic reconciliation uploads legacy local-only or offline PDFs to R2 on project open / `'online'` events
- **Deduplicated storage & knowledge** → SHA-256 content addressing avoids duplicate R2 objects and redundant Gemini calls
- **Security by design** → Clerk JWT verification, SigV4 `ContentLength` + `ChecksumSHA256` locking, 5-byte `%PDF-` R2 verification, Helmet CSP, rate limiting, private DB network, and non-root Docker user

## 🛠️ Tech Stack

### Frontend

- **React 18** + **TypeScript**
- **Vite** (SWC) — build tool and dev server
- **Tailwind CSS** — utility-first styling
- **Framer Motion** — animations
- **React-PDF / PDF.js** — in-browser PDF rendering with locally bundled worker
- **shadcn/ui + Radix UI** — accessible component primitives
- **TanStack Query** — query provider

### Backend, Database & Storage

- **Node.js 20** + **Express** (`server/index.js`)
- **PostgreSQL 16** (`postgres:16-alpine` via `pg`)
- **Cloudflare R2** (`@aws-sdk/client-s3` + `@aws-sdk/s3-request-presigner`) — private S3-compatible object storage
- **Clerk** (`@clerk/clerk-react` + `@clerk/backend`)
- **Google Gemini API** (`@google/generative-ai`)
- **Multer** (in-memory PDF upload handling, 50 MB max)
- **Helmet** + **express-rate-limit**

### Hosting & CI/CD

- **InterServer VPS** (Docker Compose: `paperbase-app` + `paperbase-db`)
- **Shared Caddy Reverse Proxy** (`mentor-connect-caddy-1` via external `webproxy` Docker network, DuckDNS HTTPS)
- **GitHub Actions** (builds Vite `dist/` on runner and deploys release bundle via SSH/SCP)
- **Nightly Backups** (AES-256 encrypted `pg_dump` pushed to private backup repository)

## 🔐 Authentication & Security

- Clerk manages login, signup, and user sessions
- Frontend attaches Clerk session Bearer JWTs via `src/lib/apiClient.ts` and `useApiClient()`
- `server/middleware/auth.js` verifies every `/api/*` request using `@clerk/backend` `verifyToken()`
- Every SQL query scopes ownership by `req.userId` (`projects.user_id = $1`)
- `helmet` enforces Content-Security-Policy, `X-Content-Type-Options: nosniff`, and `X-Frame-Options: SAMEORIGIN`
- `express-rate-limit` caps `/api/*` (300 req / 15 min) and `/api/extract-pdf` (20 req / 15 min per user)
- `/api/extract-pdf` validates `%PDF-` magic-byte signatures on uploaded buffers
- `paperbase-db` runs on an isolated `paperbase_internal` Docker bridge with no host ports exposed

## 📦 Data Storage Strategy

### Browser Local (Primary)

- **IndexedDB** (`paperbase-global-files`) → PDF binaries keyed by SHA-256 hash
- **localStorage** → projects, document metadata, notes, highlights, settings, knowledge cache

### Server & Cloud (PostgreSQL 16 + Cloudflare R2)

- **PostgreSQL (`paperbase-db`)** → durable backup & cross-device metadata recovery for `projects`, `files`, `documents`, `notes`, `highlights`, and `citations`
- **Cloudflare R2 (`paperbase-files`)** → private S3-compatible PDF binary backup (`users/{userId}/{fileHash}.pdf`, deduplicated across a user's folders and isolated between users) accessed via 60-second SigV4 presigned URLs (`9.5 GB` cap enforced below the `10 GB` free tier)
- Schema version-controlled in `server/migrations/001_init.sql` and `002_user_files.sql` (applied automatically on server startup)

## ⚙️ Environment Variables

### Frontend (`.env` — Build-Time `VITE_*`)

```env
VITE_CLERK_PUBLISHABLE_KEY=pk_test_...
VITE_API_URL=http://localhost:3001
```

*(In production single-domain deployment, `VITE_API_URL=https://paperbase-hub.duckdns.org`.)*

### Backend (`server/.env` / Docker `.env`)

```env
PORT=3001
DATABASE_URL=postgresql://paperbase:your_password@localhost:5432/paperbase
CLERK_SECRET_KEY=sk_test_...
GEMINI_API_KEY=your_gemini_api_key
ALLOWED_ORIGIN=https://paperbase-hub.duckdns.org
R2_ACCOUNT_ID=your_cloudflare_account_id
R2_ACCESS_KEY_ID=your_r2_access_key_id
R2_SECRET_ACCESS_KEY=your_r2_secret_access_key
R2_BUCKET_NAME=paperbase-files
```

## 📁 Project Structure

```
paperbase-research-hub-main/
├── src/
│   ├── pages/                 # Route pages (Dashboard, Project, Settings, Auth, Marketing)
│   ├── components/            # UI & workspace components (PDFViewer, NotePanel, etc.)
│   ├── hooks/
│   │   └── useApiClient.ts    # Clerk-authenticated API client hook
│   ├── lib/
│   │   └── apiClient.ts       # Fetch wrapper attaching Clerk Bearer JWT
│   ├── utils/                 # Sync (*Sync.ts, backgroundSync.ts, uploadPdfToR2.ts), local storage, citations, trash
│   └── types/                 # TypeScript interfaces
│
├── server/
│   ├── index.js               # Unified Express server (API + static dist/ SPA + security middleware)
│   ├── db.js                  # PostgreSQL pool, transactions, schema initialization
│   ├── r2.js                  # Cloudflare R2 SigV4 presigner, 5-byte %PDF- verifier, cleanup
│   ├── middleware/
│   │   └── auth.js            # Clerk JWT verification middleware
│   ├── migrations/
│   │   ├── 001_init.sql       # Core PostgreSQL 16 schema
│   │   └── 002_user_files.sql # Per-user R2 ownership & deduplication table
│   ├── routes/                # Modular routers (projects, documents, notes, highlights, citations, files)
│   └── Dockerfile             # Non-root production container (Express + built dist/)
│
├── scripts/
│   ├── migrate-from-supabase.sh  # One-time Supabase -> PostgreSQL import helper
│   └── backup-to-github.sh       # Nightly AES-256 encrypted pg_dump backup script
├── .github/workflows/deploy.yml  # GitHub Actions CI/CD pipeline
├── docker-compose.yml            # 2-service stack (paperbase-app + paperbase-db)
├── deploy.sh                     # VPS deploy & healthcheck script
└── public/                       # Static favicons & assets
```

## 🚀 Getting Started (Local Development)

### Prerequisites

- **Node.js** v20+
- **PostgreSQL 16** (local or Docker)
- Accounts / API keys for:
  - [Clerk](https://clerk.com) — Authentication (`pk_test_...` and `sk_test_...`)
  - [Google AI Studio](https://aistudio.google.com/app/apikey) — Gemini API

### Installation

1. **Clone and install dependencies**
   ```bash
   git clone https://github.com/rc-dev16/PAPERBASE.git
   cd paperbase-research-hub-main
   npm install
   cd server && npm install && cd ..
   ```

2. **Configure environment variables**
   - Root `.env`: `VITE_CLERK_PUBLISHABLE_KEY`, `VITE_API_URL=http://localhost:3001`
   - `server/.env`: `PORT=3001`, `DATABASE_URL`, `CLERK_SECRET_KEY`, `GEMINI_API_KEY`

3. **Run frontend and backend**
   ```bash
   # Terminal 1 — Vite dev server (http://localhost:8080)
   npm run dev

   # Terminal 2 — Express + PostgreSQL API (http://localhost:3001)
   cd server && npm run dev
   ```

### Available Scripts

```bash
npm run dev       # Start Vite dev server
npm run build     # Build production dist/ bundle
npm run preview   # Preview production build locally
npm run lint      # Run ESLint
```

## 🚢 Production Deployment (InterServer VPS + GitHub Actions)

Deployment is automated via [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml) on every push to `main`:

1. GitHub Actions runs `npm ci`, `npx tsc --noEmit`, and `npm run build` (offloading Vite compilation from the 1-core VPS).
2. The compiled `dist/`, `server/`, `docker-compose.yml`, `deploy.sh`, and `scripts/` are transferred to `/opt/paperbase` via SCP/SSH.
3. `deploy.sh` ensures the shared `webproxy` Docker network exists, rebuilds/restarts `paperbase-app` and `paperbase-db`, prunes stale images/cache, and waits for `/health` (`dbConnected: true`).
4. The existing VPS Caddy reverse proxy (`mentor-connect-caddy-1`) routes `https://paperbase-hub.duckdns.org` directly to `paperbase-app:3001` with automatic TLS.

## 📚 API Reference

All `/api/*` routes require `Authorization: Bearer <clerk_session_token>`:

- `GET /health` — Server, Gemini, PostgreSQL, and R2 status check (public)
- `GET / PUT / PATCH /:id/access / DELETE /:id` on `/api/projects`
- `GET /project/:projectId / PUT / PATCH /trash / DELETE /:id` on `/api/documents`
- `GET /document/:documentId / PUT / DELETE /:id` on `/api/notes`
- `GET /document/:documentId / PUT / DELETE /:id` on `/api/highlights`
- `GET /:fileHash / PUT` on `/api/citations`
- `GET /usage / POST /presign-upload / POST /confirm / GET /:fileHash/presign-download` on `/api/files`
- `POST /api/extract-pdf` — Multipart PDF metadata extraction via Gemini (50 MB max, `%PDF-` validated)

See [server/README.md](server/README.md) for detailed backend documentation.

## 📝 License

MIT License
Copyright (c) 2025 ROHAN CHAWDA

---

<p align="center">
  <strong>Built with ❤️ for researchers and academics</strong>
</p>
