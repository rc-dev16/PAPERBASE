# Paperbase Research Hub — System Design Document

> **Version:** 2.0  
> **Status:** Production (InterServer VPS + PostgreSQL 16)  
> **Last updated:** December 2026  
> **Audience:** Engineers, reviewers, and contributors who need a complete mental model of the system

---

## Table of Contents

1. [Product Overview](#1-product-overview)
2. [Goals & Non-Goals](#2-goals--non-goals)
3. [Tech Stack](#3-tech-stack)
4. [Why This Stack](#4-why-this-stack)
5. [Features](#5-features)
6. [High-Level Architecture](#6-high-level-architecture)
7. [Frontend Architecture](#7-frontend-architecture)
8. [Backend Architecture](#8-backend-architecture)
9. [Database & Storage Architecture](#9-database--storage-architecture)
10. [Authentication & Authorization](#10-authentication--authorization)
11. [Core Data Flows](#11-core-data-flows)
12. [Offline-First Sync Model](#12-offline-first-sync-model)
13. [Deployment & Infrastructure](#13-deployment--infrastructure)
14. [Security Model](#14-security-model)
15. [Limits, Quotas & Constraints](#15-limits-quotas--constraints)
16. [Future Considerations](#16-future-considerations)

---

## 1. Product Overview

**Paperbase** is an **offline-first research workspace** for organizing academic PDFs, extracting bibliographic metadata with AI, annotating papers, and exporting citations.

### Who it is for

Researchers, students, and academics who need:

- Project-based paper organization
- Instant local reading and annotation (even with flaky networks)
- Durable PostgreSQL backup of projects, documents, notes, highlights, and citations
- Deterministic multi-format citations without fighting reference managers

### Core value proposition

| Principle | What it means in practice |
|-----------|---------------------------|
| **Local-first** | IndexedDB + `localStorage` are the primary working store; the UI never blocks on the network |
| **PostgreSQL metadata backup** | Express API + self-hosted PostgreSQL 16 mirrors structured metadata asynchronously |
| **Zero-VPS-load cloud PDFs** | Cloudflare R2 stores PDF binaries via direct browser-to-R2 60s SigV4 presigned URLs (`9.5 GB` cap) |
| **Silent background sync** | Serial reconciliation queue (`backgroundSync.ts`) automatically backfills offline/legacy local PDFs to R2 |
| **Content-addressed deduplication** | SHA-256 hashing deduplicates R2 objects, local PDFs, and cached Gemini metadata across projects |
| **Hardened API edge** | Clerk JWT verification, SigV4 size/SHA-256 locking, 5-byte `%PDF-` verification, Helmet CSP, and rate limiting |

### What Paperbase is *not*

- Not a RAG / chat-over-papers product
- Not a collaborative multi-user editing suite
- Not a full Zotero replacement (no browser connector, no group libraries)
- Not storing PDF files on VPS disk (0 bytes of PDFs sit on InterServer)

---

## 2. Goals & Non-Goals

### Goals

1. Instant PDF open / annotate / note UX from local IndexedDB and `localStorage`
2. Durable, user-isolated PostgreSQL metadata + private Cloudflare R2 PDF backup with cross-device recovery
3. Authenticated AI-assisted bibliographic extraction without exposing `GEMINI_API_KEY` client-side
4. Soft-delete trash with restore and reference-safe hard delete (including R2 object cleanup)
5. Deterministic citations (APA, IEEE, MLA, BibTeX) reusable across projects
6. Lightweight single-VPS deployment coexisting safely alongside existing services

### Non-goals (current scope)

1. Vector search / semantic retrieval over paper corpora
2. Real-time multiplayer collaboration
3. Role-based access (admin / mentor / student)
4. VPS-local PDF disk storage (offloaded to Cloudflare R2)

---

## 3. Tech Stack

### Stack at a glance

```mermaid
flowchart LR
  subgraph Client["Browser (SPA)"]
    React["React 18 + TypeScript"]
    Vite["Vite 5"]
    Tailwind["Tailwind + shadcn/ui"]
    PDF["react-pdf / bundled pdf.js worker"]
    IDB[("IndexedDB + localStorage")]
    BgSync["backgroundSync.ts (Serial Queue)"]
  end

  subgraph Auth["Identity"]
    Clerk["Clerk Auth"]
  end

  subgraph VPS["InterServer VPS (Docker + Shared Caddy)"]
    Caddy["Shared Caddy HTTPS\npaperbase-hub.duckdns.org"]
    Express["paperbase-app (:3001)\nExpress API + Static dist/"]
    PG[("paperbase-db\nPostgreSQL 16 Alpine")]
  end

  subgraph Cloud["External Services (AI & Object Storage)"]
    Gemini["Google Gemini API"]
    R2[("Cloudflare R2\nPrivate PDF Bucket")]
  end

  React --> Vite
  React --> Tailwind
  React --> PDF
  React --> IDB
  IDB --> BgSync
  BgSync --> Express
  React --> Clerk
  React -->|"HTTPS"| Caddy
  React <-->|"60s Presigned PUT/GET"| R2
  Caddy --> Express
  Express -->|"pg pool"| PG
  Express -->|"S3 SDK presign / 5B verify"| R2
  Express -->|"in-memory PDF"| Gemini
```

### Detailed inventory

| Layer | Technology | Version / notes |
|-------|------------|-----------------|
| **Language** | TypeScript | `^5.8.3` |
| **UI** | React + React DOM | `^18.3.1` |
| **Build** | Vite + SWC | `^5.4.19` / `@vitejs/plugin-react-swc` (built in GitHub Actions) |
| **Routing** | React Router | `^6.30.1` |
| **Styling** | Tailwind CSS + shadcn/ui + Radix | Tailwind `^3.4.17` |
| **Motion** | Framer Motion | `^11.18.2` |
| **PDF** | `react-pdf` + bundled `pdfjs-dist` worker | `^9.2.1` (uses bundled `4.8.69` worker, no external CDN) |
| **Auth** | Clerk (`@clerk/clerk-react` + `@clerk/backend`) | `^5.59.0` / `^1.31.0` |
| **Backend & Static Host** | Express (`server/index.js`) | `^4.21.1` (serves both `/api/*` and `dist/`) |
| **Database** | PostgreSQL 16 (`postgres:16-alpine`) + `pg` | `pg` `^8.13.1`, schema in `server/migrations/001_init.sql` & `002_user_files.sql` |
| **Object Storage** | Cloudflare R2 (`@aws-sdk/client-s3` + `s3-request-presigner`) | Private bucket `paperbase-files`, `9.5 GB` cap, SigV4 presigned URLs |
| **Security** | `helmet` + `express-rate-limit` | `helmet` `^8.0.0`, `express-rate-limit` `^7.5.0` |
| **AI service** | `@google/generative-ai` | `^0.21.0` |
| **Uploads (AI)** | Multer (memory only) | `^1.4.5-lts.1`, `%PDF-` signature checked |
| **Hosting** | InterServer VPS (Docker Compose + shared Caddy) | `paperbase-app` + `paperbase-db`, DuckDNS HTTPS |
| **CI/CD** | GitHub Actions | `.github/workflows/deploy.yml` |
| **Backups** | AES-256 `openssl` + `pg_dump` | Nightly cron → private GitHub backup repo (`scripts/backup-to-github.sh`) |
| **IDs** | `nanoid` | `^5.1.6` |

### Environment variables

**Frontend (build-time `VITE_*` in GitHub Actions / `.env`):**

| Variable | Purpose |
|----------|---------|
| `VITE_CLERK_PUBLISHABLE_KEY` | Clerk browser SDK publishable key |
| `VITE_API_URL` | Unified backend/origin URL (`https://paperbase-hub.duckdns.org` in production, `http://localhost:3001` in dev) |

**Backend (`server/.env` / VPS `.env`):**

| Variable | Purpose |
|----------|---------|
| `DATABASE_URL` | PostgreSQL connection string (`postgresql://paperbase:...@paperbase-db:5432/paperbase` in Docker) |
| `CLERK_SECRET_KEY` | Clerk secret key for `@clerk/backend` JWT verification |
| `GEMINI_API_KEY` | Google Generative AI secret |
| `ALLOWED_ORIGIN` | Allowed CORS origin (`https://paperbase-hub.duckdns.org`) |
| `R2_ACCOUNT_ID` / `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` / `R2_BUCKET_NAME` | Scoped Cloudflare R2 credentials (`paperbase-files`) |
| `PORT` | Listen port (default `3001`) |
| `POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DB` | PostgreSQL container credentials |

---

## 4. Why This Stack

| Choice | Rationale |
|--------|-----------|
| **Offline-first (IndexedDB + `localStorage`)** | Research reading must feel native. Sync failures never block highlighting, notes, or navigation. |
| **Clerk** | Hosted auth (Sign-in / Sign-up UI, session tokens) verified server-side via `@clerk/backend`. |
| **Self-hosted PostgreSQL 16 + Express API** | Eliminates external BaaS limits and cost, puts schema/authorization in version control (`server/migrations/`), and fits comfortably inside ~100 MiB RAM. |
| **Unified `paperbase-app` container** | Serving `dist/` and `/api/*` from one Node 20 Express container eliminates a separate frontend Node process and avoids cross-origin CORS complexity under one DuckDNS domain. |
| **Shared Caddy reverse proxy** | Reuses the VPS's existing `mentor-connect-caddy-1` via external Docker network `webproxy`, avoiding port `80`/`443` conflicts. |
| **GitHub Actions build offloading** | Compiling Vite/TypeScript on GitHub's runner prevents CPU/RAM spikes on the shared 1-core VPS. |
| **Direct-to-R2 presigned URLs** | Browser uploads/downloads PDFs directly to Cloudflare R2 (`0` bytes on VPS disk/bandwidth) with 10 GB free storage and $0 egress. |
| **Silent background reconciliation** | `backgroundSync.ts` queues legacy/offline IndexedDB PDFs serially so version upgrades heal older files automatically. |
| **Locally bundled `pdf.worker.min.mjs`** | Removes external `unpkg.com` script dependency and enables strict `Content-Security-Policy` headers. |
| **SHA-256 content addressing** | One R2 object, one local binary, and one Gemini extraction per unique PDF across all projects. |

### Architectural trade-offs accepted

1. **R2 free-tier safety cap (`9.5 GB`)** — hard-enforced in PostgreSQL before presigning uploads so Cloudflare R2 never exceeds the 10 GB/month free tier.
2. **Sync is best-effort + reconciled** — local state updates instantaneously; `backgroundSync.ts` reconciles any missed uploads on project open or `'online'` events.
3. **Single-VPS stateful database** — mitigated by nightly AES-256 encrypted `pg_dump` backups pushed off-server to a private GitHub repository.

---

## 5. Features

### 5.1 Research organization

- Create / rename / delete research **projects**
- Multiple documents per project
- Dashboard search by project name / description (client-side filter)
- User-scoped `localStorage` with PostgreSQL recovery when local cache is empty

**Key files:** `src/pages/DashboardPage.tsx`, `src/utils/projectStorage.ts`, `src/utils/projectSync.ts`

### 5.2 PDF upload & deduplication

- Drag-and-drop PDF add dialog
- SHA-256 hash before store
- Global IndexedDB file store keyed by hash (`paperbase-global-files`)
- Direct browser-to-Cloudflare R2 upload via 60s SigV4 presigned URL (`uploadPdfToR2.ts`), skipping if `file_hash` already exists in R2
- 50 MB per-file and 9.5 GB total R2 quota validation (`storageUsage.ts`)
- Silent background reconciliation (`backgroundSync.ts`) for offline or legacy local-only PDFs

**Key files:** `src/components/workspace/AddDocumentDialog.tsx`, `src/utils/fileHash.ts`, `src/utils/globalFileStore.ts`, `src/utils/uploadPdfToR2.ts`, `src/utils/backgroundSync.ts`, `src/utils/storageUsage.ts`

### 5.3 AI metadata extraction

- `POST /api/extract-pdf` sends PDF (Clerk JWT authenticated) to Express → Gemini
- Validates both MIME type and `%PDF-` magic-byte signature
- Returns structured bibliographic JSON (title, authors, abstract, DOI, journal, …)
- Results cached in `globalKnowledgeStore` keyed by file hash

**Key files:** `server/index.js`, `src/utils/pdfExtraction.ts`, `src/utils/globalKnowledgeStore.ts`

### 5.4 PDF reading & annotation

- In-browser PDF viewer using locally bundled `pdfjs-dist` worker
- Color-coded highlights (yellow, green, blue, pink, orange)
- Page-linked and highlight-linked notes
- Instant local persistence; PostgreSQL sync best-effort (including explicit `DELETE` sync)

**Key files:** `src/components/workspace/PDFViewer.tsx`, `HighlightsPanel.tsx`, `NotePanel.tsx`, `src/utils/noteStorage.ts`, `highlightStorage.ts`, `noteSync.ts`, `highlightSync.ts`

### 5.5 Citation management

- Auto-generate **APA / IEEE / MLA / BibTeX** from extracted metadata
- Deterministic citation IDs (`{fileHash}_{format}`)
- View / edit BibTeX; export `.txt` / `.bib` / `.rtf`
- Synced to PostgreSQL `citations` table via `/api/citations`

**Key files:** `src/utils/citationEngine.ts`, `citationNormalizer.ts`, `bibtexParser.ts`, `CitationHelper.tsx`, `citationSync.ts`

### 5.6 Paper details

- Inspect and edit bibliographic fields produced by AI / user

**Key files:** `src/components/workspace/PaperDetails.tsx`

### 5.7 Smart trash

- Soft delete sets `deleted_at` + `trash_until` (+10 days) via `PATCH /api/documents/trash`
- Restore clears markers and keeps notes/highlights
- Reference-aware opportunistic hard delete cleans local IndexedDB and calls `DELETE /api/documents/:id`

**Key files:** `src/utils/trashUtils.ts`, `trashCleanup.ts`

### 5.8 Settings

- Citation defaults, highlight color, zoom, sync toggles
- Currently **local-only** (`settingsStorage.ts`)

**Key files:** `src/pages/SettingsPage.tsx`, `src/utils/settingsStorage.ts`

### 5.9 Marketing / auth surfaces

- Landing, manifesto, capabilities, pricing UI
- Clerk Sign-in / Sign-up with redirect to `/dashboard`

**Key files:** `src/pages/LandingPage.tsx`, `SignInPage.tsx`, `SignUpPage.tsx`, `ProtectedRoute.tsx`

---

## 6. High-Level Architecture

Paperbase runs as a **2-container VPS deployment** behind a shared Caddy reverse proxy, paired with browser-local IndexedDB/`localStorage`:

```mermaid
flowchart TB
  User["Researcher"]

  subgraph Browser["Browser (SPA)"]
    FE["React + Vite App"]
    Local[("IndexedDB + localStorage\nSource of Truth")]
    BgSync["backgroundSync.ts\nSilent R2 & DB Reconciliation"]
  end

  subgraph Identity["Identity"]
    Clerk["Clerk Auth"]
  end

  subgraph VPS["InterServer VPS"]
    Caddy["Shared Caddy\npaperbase-hub.duckdns.org"]
    API["paperbase-app (:3001)\nExpress API + Static dist/"]
    PG[("paperbase-db\nPostgreSQL 16")]
  end

  subgraph Cloud["External Services"]
    Gemini["Google Gemini API"]
    R2[("Cloudflare R2\nPrivate PDF Bucket")]
  end

  User --> FE
  FE <--> Local
  Local --> BgSync
  BgSync --> API
  FE <--> Clerk
  FE <-->|"60s Presigned PUT/GET"| R2
  FE -->|"Clerk Bearer JWT"| Caddy
  Caddy --> API
  API -->|"SQL scoped by req.userId"| PG
  API -->|"Presign / 5B verify / delete"| R2
  API -->|"PDF buffer"| Gemini
```

### Responsibility split

| Concern | Owner |
|---------|--------|
| UI, routing, PDF UX | React SPA (served statically by Express `dist/`) |
| Auth session & JWT issuance | Clerk |
| JWT verification & ownership enforcement | Express `requireAuth` (`server/middleware/auth.js`) + PostgreSQL routes |
| Projects / docs / notes / highlights / citations (durable backup) | Self-hosted PostgreSQL 16 (`paperbase-db`) |
| PDF binaries (cloud backup) | Private Cloudflare R2 (`paperbase-files`, presigned URLs) |
| PDF binaries (local cache) | Browser IndexedDB (`paperbase-global-files`) |
| Document metadata, notes, highlights (local) | Browser `localStorage` |
| AI bibliographic extraction | Express → Gemini API |
| HTTPS / TLS termination | Shared VPS Caddy (`mentor-connect-caddy-1`) |

---

## 7. Frontend Architecture

### 7.1 Application structure

```mermaid
flowchart TB
  main[main.tsx] --> App[App.tsx]
  App --> ClerkProvider
  ClerkProvider --> QueryClientProvider
  QueryClientProvider --> Router[BrowserRouter]

  Router --> Public["Public routes\n/ /manifesto /capabilities /signin /signup"]
  Router --> Protected["ProtectedRoute\n/dashboard /project/:id /paper/:id /settings"]

  Protected --> Pages[pages/*]
  Pages --> Components[components/*]
  Pages --> Hooks[hooks/useApiClient]
  Pages --> Utils[utils/* storage + sync]
  Components --> UI[components/ui — shadcn]
  Hooks --> Lib[lib/apiClient.ts]
  Utils --> LocalStores[(IndexedDB / localStorage)]
  Utils --> Lib
```

### 7.2 Routing map

| Path | Auth | Page |
|------|------|------|
| `/` | Public | Landing |
| `/manifesto` | Public | Manifesto |
| `/capabilities` | Public | Capabilities |
| `/signin/*` | Public | Clerk Sign-in |
| `/signup/*` | Public | Clerk Sign-up |
| `/dashboard` | Protected | Project list |
| `/project/:id` | Protected | Main research workspace |
| `/paper/:id` | Protected | Legacy mock paper viewer |
| `/settings` | Protected | Local preferences |
| `*` | — | Not found |

**Entry:** `src/main.tsx` → `src/App.tsx`  
**Dev server:** Vite on port **8080**  
**Alias:** `@` → `src/`

### 7.3 State management

Paperbase does **not** use Redux or Zustand.

| Mechanism | Role |
|-----------|------|
| React `useState` / refs | Page/workspace UI state |
| Clerk `useUser` / `useAuth` | Identity + session Bearer tokens |
| IndexedDB | Binary PDFs (global by SHA-256 hash; legacy by document id) |
| `localStorage` | Projects, documents metadata, notes, highlights, settings, knowledge cache |
| TanStack Query | Provider wired in `App.tsx` |
| `apiClient` | Authenticated REST sync to Express/PostgreSQL |

**Design rule:** Persist first locally, sync second. Network latency never gates interaction.

### 7.4 UI layer

- **Design system:** shadcn/ui on Radix primitives
- **Styling:** Tailwind CSS; brand palette cream `#F2F0E9` with red accent `#FF3B30`
- **Motion:** Framer Motion on marketing and key workspace transitions
- **Toasts:** Sonner + Radix toast

### 7.5 Workspace composition (`/project/:id`)

```mermaid
flowchart LR
  ProjectPage --> Sidebar[WorkspaceSidebar]
  ProjectPage --> Viewer[PDFViewer]
  ProjectPage --> Notes[NotePanel]
  ProjectPage --> Highlights[HighlightsPanel]
  ProjectPage --> Citations[CitationHelper]
  ProjectPage --> Details[PaperDetails]
  ProjectPage --> AddDoc[AddDocumentDialog]
  ProjectPage --> Trash[Trash UI + cleanup]
```

### 7.6 How the frontend talks to the backend

```mermaid
sequenceDiagram
  participant Page as React Page
  participant Local as IndexedDB / localStorage
  participant Clerk as Clerk
  participant API as Express API (:3001)
  participant PG as PostgreSQL 16

  Page->>Local: Read/write instantly
  Page->>Clerk: getToken()
  Clerk-->>Page: Session JWT
  Page->>API: fetch(/api/*, Authorization: Bearer JWT)
  API->>API: requireAuth verifies JWT (sub = userId)
  API->>PG: Parameterized SQL scoped to userId
  PG-->>API: Rows
  API-->>Page: JSON response
```

---

## 8. Backend Architecture

### 8.1 Role of the unified Express service

`server/index.js` serves three responsibilities inside a single non-root container (`paperbase-app`):
1. **Static SPA Hosting:** Serves compiled Vite `dist/` with SPA fallback (`index.html`).
2. **PostgreSQL Data API:** Exposes Clerk-authenticated CRUD endpoints under `/api/*`.
3. **AI Microservice:** Processes in-memory PDF uploads on `POST /api/extract-pdf` via Google Gemini.

### 8.2 API surface

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| `GET` | `/health` | Public | Liveness, Gemini status, PostgreSQL connectivity, and `r2Configured` |
| `GET` / `PUT` | `/api/projects` | Clerk JWT | List or upsert user projects |
| `PATCH` | `/api/projects/:id/access` | Clerk JWT | Update `last_accessed` timestamp |
| `DELETE` | `/api/projects/:id` | Clerk JWT | Delete project (cascades to docs/notes/highlights) |
| `GET` | `/api/documents/project/:projectId` | Clerk JWT | List documents + `files.storage_url` in user's project |
| `PUT` | `/api/documents` | Clerk JWT | Upsert documents (auto-registers `files` metadata row) |
| `PATCH` | `/api/documents/trash` | Clerk JWT | Soft-delete or restore documents (`deleted_at`, `trash_until`) |
| `DELETE` | `/api/documents/:id` | Clerk JWT | Hard-delete document & delete unreferenced R2 object + `files` row |
| `GET` / `PUT` / `DELETE` | `/api/notes/*` | Clerk JWT | Load, upsert, or delete notes |
| `GET` / `PUT` / `DELETE` | `/api/highlights/*` | Clerk JWT | Load, upsert, or delete highlights |
| `GET` / `PUT` | `/api/citations/*` | Clerk JWT | Load or upsert file-scoped citations |
| `GET` | `/api/files/usage` | Clerk JWT | User's R2 storage usage + configured cap (`9.5 GB`) |
| `POST` | `/api/files/presign-upload` | Clerk JWT | Dedup/quota check + 60s SigV4 `PUT` URL locked to size & SHA-256 |
| `POST` | `/api/files/confirm` | Clerk JWT | `HeadObject` + 5-byte `%PDF-` verification + save `r2:users/{userId}/{hash}.pdf` in `user_files` |
| `GET` | `/api/files/:fileHash/presign-download` | Clerk JWT | Ownership check + 60s `GET` URL forcing `application/pdf` attachment |
| `POST` | `/api/extract-pdf` | Clerk JWT | Multipart PDF (`%PDF-` verified, 50 MB max, 20 req/15m) → Gemini JSON |

### 8.3 Extraction pipeline

1. Verify Clerk JWT (`requireAuth`) and per-user rate limit (`extractLimiter`: 20 req / 15 min)
2. Reject non-PDF MIME types, files > 50 MB, and buffers missing the `%PDF-` signature
3. Base64-encode buffer in memory (zero disk writes) for Gemini multimodal input
4. Try configured Gemini models (`gemini-2.5-flash` → `2.0-flash` → `2.0-flash-exp` → `2.5-pro`)
5. Parse/return JSON metadata; client caches by `fileHash` in `globalKnowledgeStore`

---

## 9. Database & Storage Architecture

### 9.1 Entity-relationship diagram

> Schema is version-controlled in `server/migrations/001_init.sql` and `002_user_files.sql` and applied idempotently on server startup by `server/db.js`.

```mermaid
erDiagram
  projects ||--o{ documents : contains
  files ||--o{ documents : content_addressed
  user_files ||--o{ documents : user_scoped_r2
  documents ||--o{ notes : has
  documents ||--o{ highlights : has

  projects {
    text id PK
    text user_id
    text name
    text description
    timestamptz created_at
    timestamptz last_accessed
  }

  documents {
    text id PK
    text project_id FK
    text file_hash FK
    text title
    text file_name
    text file_type
    int version
    timestamptz deleted_at
    timestamptz trash_until
    timestamptz created_at
  }

  files {
    text file_hash PK
    text file_type
    bigint size
    text storage_url
    timestamptz created_at
  }

  user_files {
    text user_id PK
    text file_hash PK
    text file_type
    bigint size
    text storage_url
    timestamptz created_at
  }

  notes {
    text id PK
    text document_id FK
    text highlight_id
    text content
    timestamptz created_at
    timestamptz updated_at
  }

  highlights {
    text id PK
    text document_id FK
    text file_hash
    int page_number
    text text
    jsonb rects
    text color
    timestamptz created_at
  }

  citations {
    text id PK
    text file_hash
    text format
    text content
    text source
    timestamptz created_at
    timestamptz updated_at
  }
```

### 9.2 Table responsibilities

| Table | Responsibility | Synced by |
|-------|----------------|-----------|
| `projects` | User research folders | `projectSync.ts` → `/api/projects` |
| `documents` | Project membership of hashed PDFs + trash fields | `documentSync.ts` → `/api/documents` |
| `files` | Global FK integrity table for document hashes | `documents.js` & `files.js` |
| `user_files` | Per-user R2 ownership & cross-folder dedup (`r2:users/{userId}/{hash}.pdf` or `'local-indexeddb'`) | `files.js`, `documents.js`, `projects.js` |
| `notes` | Annotation text (document / highlight scoped) | `noteSync.ts` → `/api/notes` |
| `highlights` | Selection geometry + color | `highlightSync.ts` → `/api/highlights` |
| `citations` | Format-specific citation strings keyed by hash | `citationSync.ts` → `/api/citations` |

### 9.3 Local persistence map

```mermaid
flowchart LR
  subgraph IndexedDB
    GFS["paperbase-global-files\nPDF binary by SHA-256"]
    LFS["paperbase-files\nbinary by document id (legacy)"]
  end

  subgraph localStorage
    Proj["paperbase-projects-{userId}"]
    Docs["project-{id}-documents"]
    Notes["notes keys"]
    HL["highlights keys"]
    Know["paperbase-global-knowledge"]
    Settings["settings / zoom"]
  end

  Workspace[Project workspace] --> IndexedDB
  Workspace --> localStorage
```

### 9.4 Server-side authorization model

- Clerk session JWT (`Authorization: Bearer <token>`) is verified on every `/api/*` request via `@clerk/backend` `verifyToken(token, { secretKey })`.
- `req.userId = payload.sub` is injected into Express routes.
- All queries filter or join through `projects.user_id = $userId`, and `ON CONFLICT` upserts include ownership `WHERE` guards so one user can never overwrite another user's IDs.

---

## 10. Authentication & Authorization

### 10.1 Auth architecture

```mermaid
sequenceDiagram
  participant U as User
  participant FE as React SPA
  participant C as Clerk
  participant API as Express Server
  participant PG as PostgreSQL 16

  U->>FE: Open /signin
  FE->>C: Clerk SignIn component
  U->>C: Credentials / OAuth
  C-->>FE: Session cookie / token
  FE->>FE: ProtectedRoute checks isSignedIn

  FE->>C: getToken()
  C-->>FE: Session JWT (sub = userId)
  FE->>API: /api/* with Authorization: Bearer JWT
  API->>API: verifyToken() via @clerk/backend
  API->>PG: Ownership-scoped SQL (user_id = req.userId)
  PG-->>API: Authorized rows
  API-->>FE: JSON
```

### 10.2 Layers of protection

| Layer | Mechanism | Effect |
|-------|-----------|--------|
| **Route** | `ProtectedRoute` | Unauthenticated users redirected to `/signin` |
| **Identity** | Clerk session | User id for `localStorage` namespacing and JWT `sub` |
| **API Auth** | `requireAuth` (`server/middleware/auth.js`) | Rejects unauthenticated `/api/*` & `/api/extract-pdf` requests with `401` |
| **Database** | Ownership SQL joins + internal network | Per-user row isolation; Postgres port `5432` unreachable externally |

---

## 11. Core Data Flows

### 11.1 PDF upload → extract → cite → sync

```mermaid
sequenceDiagram
  participant U as User
  participant P as ProjectPage
  participant Hash as fileHash SHA-256
  participant GFS as GlobalFileStore (IndexedDB)
  participant R2 as Cloudflare R2
  participant API as Express API
  participant GM as Gemini
  participant PG as PostgreSQL 16

  U->>P: Drop / select PDF
  P->>Hash: computeFileHash(file)
  Hash-->>P: fileHash
  P->>P: canUploadFile (50 MB check)

  alt File not in IndexedDB
    P->>GFS: saveGlobalFile(hash, blob)
  end

  P->>API: POST /api/files/presign-upload {fileHash, size}
  API->>PG: Check user_files (user_id, file_hash) dedup & global cap <= 9.5 GB
  alt Not yet in user's R2 prefix
    API-->>P: 60s SigV4 PUT URL (users/{userId}/{hash}.pdf, ContentLength + SHA256)
    P->>R2: PUT uploadUrl (direct browser -> R2)
    P->>API: POST /api/files/confirm {fileHash}
    API->>R2: HeadObject + 5-byte Range GET (%PDF- check)
    API->>PG: UPSERT user_files (storage_url = "r2:users/{userId}/{hash}.pdf")
  end

  alt Knowledge cache miss
    P->>API: POST /api/extract-pdf (Bearer JWT)
    API->>API: Check %PDF- magic bytes + rate limit
    API->>GM: generateContent(PDF + prompt)
    GM-->>API: JSON metadata
    API-->>P: metadata
    P->>P: saveGlobalKnowledge(hash, metadata)
  else Knowledge cache hit
    P->>P: Reuse cached metadata
  end

  P->>API: PUT /api/citations
  API->>PG: Upsert citations
  P->>P: Write document row to localStorage
  P->>API: PUT /api/documents (best-effort)
  API->>PG: Upsert files metadata + document
```

### 11.2 Read, cross-device R2 recovery & annotate

```mermaid
sequenceDiagram
  participant U as User
  participant P as ProjectPage
  participant Local as IndexedDB / localStorage
  participant API as Express API
  participant R2 as Cloudflare R2

  U->>P: Open /project/:id + select document
  P->>Local: Load metadata + PDF blob from IndexedDB
  alt IndexedDB cache miss (new device / Incognito)
    P->>API: GET /api/files/{hash}/presign-download
    API-->>P: 60s signed GET URL
    P->>R2: Direct fetch PDF blob
    P->>Local: Cache blob in IndexedDB
  end
  P-->>U: Render PDFViewer (bundled worker)

  U->>P: Create / update / delete highlight or note
  P->>Local: Persist immediately
  P->>API: PUT or DELETE /api/highlights or /api/notes (best-effort)
```

### 11.3 Trash → restore → hard delete

```mermaid
stateDiagram-v2
  [*] --> Active
  Active --> SoftDeleted: Soft delete\n(PATCH /api/documents/trash)
  SoftDeleted --> Active: Restore\n(deleted_at = null)
  SoftDeleted --> HardDeleted: Retention expired\nAND hash unreferenced
  HardDeleted --> [*]: Remove local IndexedDB blob,\nknowledge, R2 object, and files/document rows
```

### 11.4 Project recovery & silent background reconciliation

- If `localStorage` is empty on a fresh device, `DashboardPage` calls `GET /api/projects` and `ProjectPage` calls `GET /api/documents/project/:id`, then `loadFileOnDemand` fetches PDF binaries directly from Cloudflare R2.
- Conversely, if an active project has local-only (`local-indexeddb`) or offline PDFs, `reconcileProjectStorage()` in `src/utils/backgroundSync.ts` queues them serially (concurrency `1`) on project open and browser `'online'` events to sync metadata + upload to Cloudflare R2 automatically, protected by `inFlightHashes`, `syncedHashes`, and a permanent-error circuit breaker (`400`/`403` quota or signature errors).

```mermaid
flowchart TB
  Trigger["Trigger: Open /project/:id OR browser 'online' event"] --> FetchDocs["GET /api/documents/project/:projectId"]

  subgraph Recovery["Path A — Cross-Device Recovery (Missing Locally)"]
    FetchDocs --> MissLocal{"Local IndexedDB missing PDF\nand storageUrl starts with r2:?"}
    MissLocal -->|"Yes (on document open)"| PresignGet["GET /api/files/{hash}/presign-download"]
    PresignGet --> R2Get["Direct fetch from Cloudflare R2"]
    R2Get --> SaveIDB["Cache PDF in IndexedDB + render"]
  end

  subgraph Backfill["Path B — Silent Background Sync (reconcileProjectStorage)"]
    FetchDocs --> CheckGap{"Active local doc missing DB row\nor storageUrl not r2:*?"}
    CheckGap -->|"No"| Skip["Already synced (skip)"]
    CheckGap -->|"Yes"| Guard{"Not in inFlightHashes / syncedHashes /\npermanentErrorHashes?"}
    Guard -->|"Enqueue (serial queue = 1)"| SyncMeta["Sync missing metadata via PUT /api/documents"]
    SyncMeta --> UploadR2["uploadPdfToR2() -> /presign-upload -> R2 PUT -> /confirm"]
    UploadR2 -->|"Success"| MarkSynced["Add hash to syncedHashes & update local storageUrl"]
    UploadR2 -->|"Permanent 400/403 (quota/invalid PDF)"| TripBreaker["Add hash to permanentErrorHashes (circuit breaker)"]
    UploadR2 -->|"Transient network error"| RetryLater["Ignore silently; retry on next open or 'online'"]
  end
```

---

## 12. Offline-First Sync Model

```mermaid
flowchart TB
  Action["User action"] --> LocalWrite["Write local IndexedDB / localStorage"] --> UI["Update UI immediately"]
  LocalWrite --> MetaSync["Async metadata sync (PUT /api/*)"] --> PG[("PostgreSQL 16")]
  LocalWrite --> R2Upload["Direct presigned upload (uploadPdfToR2)"] --> R2[("Cloudflare R2")]
  MetaSync -.->|"failure ignored"| Reconcile["reconcileProjectStorage()\non open or 'online'"]
  R2Upload -.->|"failure ignored"| Reconcile
  Reconcile -->|"Serial backfill"| PG
  Reconcile -->|"Serial backfill"| R2
```

| Rule | Implementation |
|------|----------------|
| Local is source of truth | `localStorage` & IndexedDB always update synchronously first |
| Sync is non-blocking | `*Sync.ts` calls return boolean/count without throwing to UI |
| Silent reconciliation | `reconcileProjectStorage()` in `src/utils/backgroundSync.ts` heals offline or legacy local-only documents |
| Dedup before AI & R2 | SHA-256 + `globalKnowledgeStore` + `files.storage_url LIKE 'r2:%'` check |

---

## 13. Deployment & Infrastructure

```mermaid
flowchart LR
  GH["GitHub Actions\nnpm ci + tsc + vite build"] -->|"SCP/SSH release.tar.gz"| VPS

  subgraph VPS["InterServer VPS (162.35.113.130)"]
    Caddy["Shared Caddy (mentor-connect-caddy-1)\nHTTPS :443 -> paperbase-hub.duckdns.org"]
    App["paperbase-app (:3001)\nnon-root USER node"]
    DB[("paperbase-db\npostgres:16-alpine (128MB buffers)")]
    Cron["Nightly Cron (03:00)\nbackup-to-github.sh"]
  end

  subgraph Cloud["External Services"]
    R2[("Cloudflare R2\npaperbase-files (9.5 GB Cap)")]
    Gemini["Google Gemini API"]
    Enc["Private GitHub Repo\npaperbase-db-backups (AES-256)"]
  end

  User["Browser Client"] -->|"HTTPS API & SPA"| Caddy --> App --> DB
  User <-->|"60s SigV4 Presigned PUT/GET"| R2
  App -->|"Presign / 5B %PDF- Verify / Delete"| R2
  App -->|"In-memory PDF"| Gemini
  DB --> Cron --> Enc
```

| Piece | Mechanism |
|-------|-----------|
| Build pipeline | GitHub Actions compiles Vite `dist/` (offloaded from 1-core VPS) |
| Runtime containers | `docker-compose.yml` (`paperbase-app` `512m` limit + `paperbase-db` `256m` limit) |
| Reverse proxy | Existing `mentor-connect-caddy-1` via `webproxy` external network (`/root/mentor-connect/Caddyfile`) |
| Health checks | Container healthcheck on `http://127.0.0.1:3001/health` + `pg_isready` |
| Backups | Nightly `pg_dump -Fc` encrypted via AES-256 (`openssl`) pushed to private `paperbase-db-backups` repo |

---

## 14. Security Model

### 14.1 Controls implemented

| Control | Detail |
|---------|--------|
| **Authenticated API & AI** | `@clerk/backend` `verifyToken()` required on all `/api/*` routes including `/api/files/*` and `/api/extract-pdf` |
| **HTTP security headers** | `helmet` CSP (`'self'`, Clerk Dev, Google Fonts, `https://*.r2.cloudflarestorage.com`, `blob:` PDF worker), `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN` |
| **Rate limiting** | `300 req / 15 min` on `/api/*`; `60 req / 15 min` on `/api/files/*`; `20 req / 15 min` per user on `/api/extract-pdf` |
| **R2 SigV4 & magic-byte checks** | `PutObjectCommand` signs exact `ContentLength` + `ChecksumSHA256`; `/confirm` checks 5-byte `%PDF-`; `GetObjectCommand` forces `application/pdf` attachment; `r2.dev` disabled |
| **Production error sanitization** | Stack traces and raw Gemini output suppressed in production |
| **Container & DB isolation** | Non-root `USER node`, `no-new-privileges:true`, Postgres on internal-only `paperbase_internal` network |
| **Secret & backup hygiene** | `.env` gitignored and `chmod 600`; nightly DB backups AES-256 encrypted before GitHub push |
| **Local PDF.js worker** | Bundled inside `dist/assets/` (removed external `unpkg.com` script) |

### 14.2 Known remaining considerations

| Item | Severity | Direction |
|------|----------|-----------|
| `react-router-dom` v6 advisory | Low–Med | Upgrade to v7 when ready for breaking router API changes |
| `localStorage` shared-browser persistence | Low | Intentional for offline-first PDF access; clear browser data when using shared machines |
| Clerk Development mode on DuckDNS | Operational | Switch to a custom domain with DNS CNAMEs (or `/__clerk` proxy) when moving to Clerk Production |

---

## 15. Limits, Quotas & Constraints

| Constraint | Value | Where |
|------------|-------|-------|
| PDF upload / AI extraction max | 50 MB PDF | `storageUsage.ts`, `r2.js`, Multer in `server/index.js` |
| Total Cloudflare R2 cap | 9.5 GB (buffer under 10 GB free tier) | `server/r2.js`, `src/utils/storageUsage.ts` |
| JSON body max | 1 MB | `server/index.js` |
| API rate limits | 300/15m API, 60/15m R2 presign, 20/15m AI | `express-rate-limit` in `server/index.js` |
| Trash retention | 10 days | `trashUntil` |
| Gemini models tried | `2.5-flash` / `2.0-flash` / `2.5-pro` | `server/index.js` |
| Citation formats | APA, IEEE, MLA, BibTeX | `citationEngine.ts` |

---

## 16. Future Considerations

1. **Automated CI smoke/integration tests** on pull requests (Vitest + Supertest against ephemeral Postgres)
2. **Router upgrade** from `react-router-dom` v6 → v7
3. **Settings cloud sync** — persist `settingsStorage.ts` preferences in PostgreSQL
4. **Custom domain + Clerk Production** when moving off `paperbase-hub.duckdns.org`

---

## Appendix A — Key file index

| Area | Path |
|------|------|
| App shell & routes | `src/App.tsx` |
| Auth API client | `src/hooks/useApiClient.ts`, `src/lib/apiClient.ts` |
| Unified Express server | `server/index.js`, `server/db.js`, `server/r2.js`, `server/middleware/auth.js` |
| PostgreSQL schema | `server/migrations/001_init.sql`, `server/migrations/002_user_files.sql` |
| Express CRUD & R2 routes | `server/routes/{projects,documents,notes,highlights,citations,files}.js` |
| Workspace & Dashboard | `src/pages/ProjectPage.tsx`, `src/pages/DashboardPage.tsx` |
| Sync & reconciliation | `src/utils/{project,document,note,highlight,citation}Sync.ts`, `backgroundSync.ts` |
| R2 & local storage / dedup | `src/utils/uploadPdfToR2.ts`, `globalFileStore.ts`, `globalKnowledgeStore.ts`, `fileHash.ts`, `storageUsage.ts` |
| AI client | `src/utils/pdfExtraction.ts` |
| Citations | `src/utils/citationEngine.ts` |
| Trash | `src/utils/trashUtils.ts`, `trashCleanup.ts` |
| Container & CI/CD | `docker-compose.yml`, `server/Dockerfile`, `.github/workflows/deploy.yml`, `deploy.sh` |
| Migration & backups | `scripts/migrate-from-supabase.sh`, `scripts/backup-to-github.sh` |
| Prior short overview | `SYSTEM_OVERVIEW.md` |
| Security audit | `SECURITY_AUDIT.md` |

---

## Appendix B — Glossary

| Term | Meaning |
|------|---------|
| **Source of truth** | Local IndexedDB / `localStorage` for interactive state and PDF binaries |
| **Best-effort sync** | Non-blocking PostgreSQL write that logs/ignores transient network errors |
| **File hash** | SHA-256 of PDF bytes; content address for local storage and AI cache |
| **Global knowledge** | Cached Gemini metadata keyed by file hash |
| **Soft delete** | Document marked deleted with 10-day retention window; restoreable |
| **webproxy** | Shared external Docker bridge network connecting `mentor-connect-caddy-1` to `paperbase-app` |
