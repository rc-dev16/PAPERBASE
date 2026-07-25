# Paperbase Research Hub — System Design Document

> **Version:** 1.0  
> **Status:** Active development  
> **Last updated:** July 2026  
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
- Durable cloud backup across devices
- Deterministic multi-format citations without fighting reference managers

### Core value proposition

| Principle | What it means in practice |
|-----------|---------------------------|
| **Local-first** | IndexedDB + localStorage are the source of truth; the UI never blocks on the network |
| **Cloud as backup** | Supabase Postgres + Storage sync is best-effort and non-blocking |
| **Content-addressed files** | SHA-256 hashing deduplicates binaries and AI results across projects |
| **Thin AI edge** | Gemini runs only on a small Express service; the API key never ships to the browser |

### What Paperbase is *not*

- Not a RAG / chat-over-papers product
- Not a collaborative multi-user editing suite
- Not a full Zotero replacement (no browser connector, no group libraries)
- Not a custom CRUD API server — most data ops go browser → Supabase directly

---

## 2. Goals & Non-Goals

### Goals

1. Instant PDF open / annotate / note UX from local storage
2. Safe, deduplicated cloud backup of files and research metadata
3. AI-assisted bibliographic extraction without exposing secrets client-side
4. Soft-delete trash with restore and reference-safe hard delete
5. Deterministic citations (APA, IEEE, MLA, BibTeX) reusable across projects

### Non-goals (current scope)

1. Vector search / semantic retrieval over paper corpora
2. Real-time multiplayer collaboration
3. Role-based access (admin / mentor / student)
4. In-repo SQL migration pipeline (schema lives in Supabase dashboard today)
5. Authenticated / rate-limited public AI API (documented as a known gap)

---

## 3. Tech Stack

### Stack at a glance

```mermaid
flowchart LR
  subgraph Client
    React[React 18 + TypeScript]
    Vite[Vite 5]
    Tailwind[Tailwind + shadcn/ui]
    PDF[react-pdf / pdf.js]
    IDB[(IndexedDB + localStorage)]
  end

  subgraph Auth
    Clerk[Clerk]
  end

  subgraph Data
    SB[(Supabase Postgres)]
    Storage[(Supabase Storage)]
  end

  subgraph AI
    Express[Express on Railway]
    Gemini[Google Gemini]
  end

  React --> Vite
  React --> Tailwind
  React --> PDF
  React --> IDB
  React --> Clerk
  React -->|JWT accessToken| SB
  React -->|JWT accessToken| Storage
  React -->|multipart PDF| Express
  Express --> Gemini
```

### Detailed inventory

| Layer | Technology | Version / notes |
|-------|------------|-----------------|
| **Language** | TypeScript | `^5.8.3` |
| **UI** | React + React DOM | `^18.3.1` |
| **Build** | Vite + SWC | `^5.4.19` / `@vitejs/plugin-react-swc` |
| **Routing** | React Router | `^6.30.1` |
| **Styling** | Tailwind CSS + shadcn/ui + Radix | Tailwind `^3.4.17` |
| **Motion** | Framer Motion | `^11.18.2` |
| **PDF** | `react-pdf` + `pdfjs-dist` | `^9.2.1` / `^5.4.449` |
| **Auth** | Clerk (`@clerk/clerk-react`) | `^5.59.0` |
| **Database client** | `@supabase/supabase-js` | `^2.89.0` |
| **AI service** | Express + `@google/generative-ai` | Express `^4.21.1`, Gemini SDK `^0.21.0` |
| **Uploads (AI)** | Multer (memory) | `^1.4.5-lts.1` |
| **Hosting** | Railway (Nixpacks, Node 20) | Frontend + backend as separate services |
| **Object storage** | Supabase Storage bucket `files` | Path = `{fileHash}.pdf` |
| **IDs** | `nanoid` | `^5.1.6` |

### Environment variables

**Frontend (build-time `VITE_*`):**

| Variable | Purpose |
|----------|---------|
| `VITE_CLERK_PUBLISHABLE_KEY` | Clerk browser SDK |
| `VITE_SUPABASE_URL` | Supabase project URL |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Supabase anon / publishable key |
| `VITE_API_URL` | Express AI service base URL |

**Backend (`server/.env`):**

| Variable | Purpose |
|----------|---------|
| `GEMINI_API_KEY` | Google Generative AI secret |
| `PORT` | Listen port (default `3001`) |

---

## 4. Why This Stack

| Choice | Rationale |
|--------|-----------|
| **Offline-first (IndexedDB + localStorage)** | Research reading must feel native. Sync failures must never block highlighting, notes, or navigation. |
| **Clerk** | Hosted auth (Sign-in / Sign-up UI, sessions, JWT templates) without building identity infrastructure. |
| **Supabase (Postgres + Storage + RLS)** | Browser-direct PostgREST + object storage with row-level security. Avoids writing a custom CRUD API for projects, documents, notes, highlights, citations, and files. |
| **Clerk JWT → Supabase RLS** | Official third-party auth pattern: `sub` claim = Clerk user id = `projects.user_id`. Isolation without an app server. |
| **Express + Gemini on Railway** | Keeps `GEMINI_API_KEY` off the client. Multer memory upload is enough for metadata extraction on moderate PDFs. |
| **Vite + React + shadcn** | Fast SPA iteration for a document-heavy workspace; Radix primitives for accessible dialogs/sheets. |
| **react-pdf / pdf.js** | In-browser rendering and text selection for highlights — no native PDF plugin. |
| **SHA-256 content addressing** | One binary + one Gemini extraction per unique PDF, even if the paper appears in many projects. Cuts storage and AI cost. |
| **Railway dual services** | Separate frontend static host and AI microservice; independent scaling and deploys. |

### Architectural trade-offs accepted

1. **Most “backend” is the browser talking to Supabase** — simpler ops, but requires correct RLS and careful client usage.
2. **Sync is best-effort** — eventual consistency; local wins for UX.
3. **AI service is intentionally thin** — two endpoints only; not a domain API.
4. **Schema not versioned in-repo** — faster iteration early; migration discipline is a follow-up.

---

## 5. Features

### 5.1 Research organization

- Create / rename / delete research **projects**
- Multiple documents per project
- Dashboard search by project name / description (client-side filter)
- User-scoped localStorage with Supabase recovery when local cache is empty

**Key files:** `src/pages/DashboardPage.tsx`, `src/utils/projectStorage.ts`, `src/utils/projectSync.ts`

### 5.2 PDF upload & deduplication

- Drag-and-drop PDF add dialog
- SHA-256 hash before store
- Global IndexedDB file store keyed by hash
- Supabase Storage upload with dedup on `files.file_hash`
- Soft storage quotas (per-file and total)

**Key files:** `src/components/workspace/AddDocumentDialog.tsx`, `src/utils/fileHash.ts`, `src/utils/globalFileStore.ts`, `src/utils/uploadPdfToSupabase.ts`

### 5.3 AI metadata extraction

- `POST /api/extract-pdf` sends PDF to Express → Gemini
- Returns structured bibliographic JSON (title, authors, abstract, DOI, journal, …)
- Results cached in a global knowledge store keyed by file hash (avoid reprocessing)

**Key files:** `server/index.js`, `src/utils/pdfExtraction.ts`, `src/utils/globalKnowledgeStore.ts`

### 5.4 PDF reading & annotation

- In-browser PDF viewer (zoom, page nav, fullscreen)
- Color-coded highlights (yellow, green, blue, pink, orange)
- Page-linked and highlight-linked notes
- Instant local persistence; cloud sync best-effort

**Key files:** `src/components/workspace/PDFViewer.tsx`, `HighlightsPanel.tsx`, `NotePanel.tsx`, `src/utils/noteStorage.ts`, `highlightStorage.ts`

### 5.5 Citation management

- Auto-generate **APA / IEEE / MLA / BibTeX** from extracted metadata
- Deterministic citation IDs scoped by `fileHash` + format
- View / edit BibTeX; export `.txt` / `.bib` / `.rtf`
- Synced to Supabase `citations` table

**Key files:** `src/utils/citationEngine.ts`, `citationNormalizer.ts`, `bibtexParser.ts`, `CitationHelper.tsx`, `citationSync.ts`

### 5.6 Paper details

- Inspect and edit bibliographic fields produced by AI / user

**Key files:** `src/components/workspace/PaperDetails.tsx`

### 5.7 Smart trash

- Soft delete sets `deleted_at` + `trash_until` (+10 days)
- Restore clears markers and keeps notes/highlights
- Opportunistic hard delete when retention expires **and** the hash is unreferenced

**Key files:** `src/utils/trashUtils.ts`, `trashCleanup.ts`

### 5.8 Settings

- Citation defaults, highlight color, zoom, sync toggles
- Currently **local-only** (cloud settings sync stubbed)

**Key files:** `src/pages/SettingsPage.tsx`, `src/utils/settingsStorage.ts`

### 5.9 Marketing / auth surfaces

- Landing, manifesto, capabilities, pricing UI
- Clerk Sign-in / Sign-up with redirect to `/dashboard`

**Key files:** `src/pages/LandingPage.tsx`, `SignInPage.tsx`, `SignUpPage.tsx`, `ProtectedRoute.tsx`

---

## 6. High-Level Architecture

Paperbase is a **3-tier cloud deployment** with a **4th local persistence tier** that is authoritative for UX:

```mermaid
flowchart TB
  User[Researcher]

  subgraph Browser["Browser (SPA)"]
    FE[React + Vite App]
    Local[(IndexedDB + localStorage<br/>Source of Truth)]
  end

  subgraph Identity["Identity"]
    Clerk[Clerk Auth]
  end

  subgraph CloudData["Data plane — Supabase"]
    PG[(PostgreSQL + RLS)]
    Obj[(Storage bucket: files)]
  end

  subgraph AIPlane["AI plane — Railway"]
    API[Express Gemini Service]
    Gemini[Google Gemini API]
  end

  User --> FE
  FE <--> Local
  FE <--> Clerk
  FE -->|Clerk JWT via accessToken| PG
  FE -->|Clerk JWT via accessToken| Obj
  FE -.->|best-effort sync| PG
  FE -->|FormData PDF — no auth today| API
  API --> Gemini
```

### Responsibility split

| Concern | Owner |
|---------|--------|
| UI, routing, PDF UX | React SPA |
| Auth session | Clerk |
| Projects / docs / notes / highlights / citations / file metadata | Supabase Postgres (via client) |
| PDF binaries (cloud) | Supabase Storage |
| PDF binaries (local) | IndexedDB |
| Document metadata, notes, highlights (local) | localStorage |
| AI bibliographic extraction | Express → Gemini |
| Static hosting | Railway frontend service (`server-frontend.js`) |

---

## 7. Frontend Architecture

### 7.1 Application structure

```mermaid
flowchart TB
  main[main.tsx] --> App[App.tsx]
  App --> ClerkProvider
  ClerkProvider --> QueryClientProvider
  QueryClientProvider --> Router[BrowserRouter]

  Router --> Public["Public routes<br/>/ /manifesto /capabilities /signin /signup"]
  Router --> Protected["ProtectedRoute<br/>/dashboard /project/:id /paper/:id /settings"]

  Protected --> Pages[pages/*]
  Pages --> Components[components/*]
  Pages --> Hooks[hooks/useSupabaseClient]
  Pages --> Utils[utils/* storage + sync]
  Components --> UI[components/ui — shadcn]
  Hooks --> Lib[lib/supabase.ts]
  Utils --> LocalStores[(IndexedDB / localStorage)]
  Utils --> Lib
  Utils --> AIClient[VITE_API_URL fetch]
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
| Clerk `useUser` / `useAuth` | Identity + tokens |
| IndexedDB | Binary PDFs (global by hash; legacy by document id) |
| localStorage | Projects, documents metadata, notes, highlights, settings, knowledge cache |
| TanStack Query | Provider wired in `App.tsx` — **not actively used** for server state today |
| Supabase client | Cloud read/write when online |

**Design rule:** Persist first locally, sync second. Network latency must not gate interaction.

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

The workspace is the product’s center of gravity: document list, PDF canvas, annotation side panels, citations, and trash all live here (`src/pages/ProjectPage.tsx`).

### 7.6 How the frontend talks to backends

```mermaid
sequenceDiagram
  participant Page as React Page
  participant Local as IndexedDB / localStorage
  participant Clerk as Clerk
  participant SB as Supabase
  participant API as Express AI

  Page->>Local: Read/write instantly
  Page->>Clerk: getToken(template: "supabase")
  Clerk-->>Page: JWT
  Page->>SB: PostgREST / Storage with accessToken
  Page->>API: fetch(FormData) to VITE_API_URL
```

1. **Supabase** — `useSupabaseClient()` builds a client with Clerk `accessToken` callback (`src/hooks/useSupabaseClient.ts`, `src/lib/supabase.ts`).
2. **AI API** — plain `fetch` + `FormData` from `src/utils/pdfExtraction.ts` (no auth header today).

---

## 8. Backend Architecture

### 8.1 Role of the Express service

The Express app is an **AI microservice**, not the system of record for user data.

```mermaid
flowchart TB
  Client[React SPA]

  subgraph RailwayBackend["Railway — server/"]
    Health[GET /health]
    Extract[POST /api/extract-pdf]
    Multer[Multer memory<br/>PDF only · 50MB]
    Models[Model fallback loop<br/>gemini-2.5-flash → 2.0-flash → …]
    Parse[Parse JSON metadata]
  end

  Gemini[Google Gemini]

  Client --> Health
  Client --> Extract
  Extract --> Multer --> Models --> Parse
  Models --> Gemini
  Parse --> Client
```

### 8.2 API surface

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| `GET` | `/health` | None | Liveness + whether Gemini is configured |
| `POST` | `/api/extract-pdf` | **None (gap)** | Multipart field `pdf` → Gemini → bibliographic JSON |

**Implementation:** single file `server/index.js` (no `routes/` / `services/` split yet).

### 8.3 Extraction pipeline

1. Reject non-PDF / oversize (> 50 MB) via Multer filter/limits  
2. Buffer → base64 for Gemini multimodal input  
3. Prompt asks for a strict JSON metadata object  
4. Try models in preference order until one succeeds  
5. Parse / sanitize JSON and return to client  
6. Client caches by file hash so identical PDFs skip Gemini next time  

### 8.4 Frontend static server

`server-frontend.js` serves the Vite `dist/` build on Railway with SPA fallback (`index.html` for client routes). This is **not** the AI API — it is packaging for the frontend Railway service.

---

## 9. Database & Storage Architecture

### 9.1 Logical entity-relationship diagram

> Schema is inferred from TypeScript sync mappers. **SQL migrations are not in this repository**; policies and tables are managed in the Supabase dashboard.

```mermaid
erDiagram
  projects ||--o{ documents : contains
  files ||--o{ documents : content_addressed
  files ||--o{ highlights : content_addressed
  files ||--o{ citations : content_addressed
  documents ||--o{ notes : has
  documents ||--o{ highlights : has
  highlights ||--o| notes : optional_anchor

  projects {
    string id PK
    string user_id
    string name
    string description
    timestamptz created_at
    timestamptz last_accessed
  }

  documents {
    string id PK
    string project_id FK
    string file_hash
    string title
    string file_name
    string file_type
    int version
    timestamptz deleted_at
    timestamptz trash_until
    timestamptz created_at
  }

  files {
    string file_hash PK
    string file_type
    bigint size
    string storage_url
  }

  notes {
    string id PK
    string document_id FK
    string highlight_id FK
    text content
    timestamptz created_at
    timestamptz updated_at
  }

  highlights {
    string id PK
    string document_id FK
    string file_hash
    int page_number
    text text
    jsonb rects
    string color
    timestamptz created_at
  }

  citations {
    string id PK
    string file_hash
    string format
    text content
    string source
    timestamptz created_at
    timestamptz updated_at
  }
```

### 9.2 Table responsibilities

| Table | Responsibility | Synced by |
|-------|----------------|-----------|
| `projects` | User research folders | `projectSync.ts` |
| `documents` | Project membership of a hashed PDF + trash fields | `documentSync.ts` |
| `files` | Global binary metadata + size for quotas | `uploadPdfToSupabase.ts` |
| `notes` | Annotation text (document / highlight scoped) | `noteSync.ts` |
| `highlights` | Selection geometry + color | `highlightSync.ts` |
| `citations` | Format-specific citation strings keyed by hash | `citationSync.ts` |

### 9.3 Object storage

| Concern | Detail |
|---------|--------|
| Bucket | `files` |
| Object key | `{fileHash}.pdf` |
| Upload mode | Immutable (`upsert: false`) — first writer wins |
| DB pointer | `files.storage_url` ≈ `files/{hash}.pdf` |

### 9.4 Local persistence map

```mermaid
flowchart LR
  subgraph IndexedDB
    GFS["paperbase-global-files<br/>binary by SHA-256"]
    LFS["paperbase-files<br/>binary by document id (legacy)"]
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

### 9.5 RLS model (intended)

- Clerk JWT template `"supabase"` includes `role: "authenticated"`
- JWT `sub` = Clerk user id
- Typical policy shape for ownership tables: `user_id = auth.jwt()->>'sub'`
- Document/note/highlight access should be constrained via project ownership joins (configured in dashboard)

> **Note:** Policy SQL is not version-controlled in-repo. Treat dashboard RLS as part of the production contract.

---

## 10. Authentication & Authorization

### 10.1 Auth architecture

```mermaid
sequenceDiagram
  participant U as User
  participant FE as React SPA
  participant C as Clerk
  participant S as Supabase
  participant API as Express AI

  U->>FE: Open /signin
  FE->>C: Clerk SignIn component
  U->>C: Credentials / OAuth
  C-->>FE: Session cookie / token
  FE->>FE: ProtectedRoute checks isSignedIn

  Note over FE,S: Data plane
  FE->>C: getToken({ template: "supabase" })
  C-->>FE: JWT (sub, role=authenticated)
  FE->>S: Query / Storage with accessToken
  S->>S: RLS evaluates auth.jwt()
  S-->>FE: Only caller's rows / objects

  Note over FE,API: AI plane (current)
  FE->>API: POST /api/extract-pdf
  API-->>FE: Metadata JSON
  Note right of API: No Clerk verification today
```

### 10.2 Layers of protection

| Layer | Mechanism | Effect |
|-------|-----------|--------|
| **Route** | `ProtectedRoute` | Unauthenticated users redirected to `/signin` |
| **Identity** | Clerk session | User id for localStorage namespacing and JWT `sub` |
| **Database** | Supabase RLS | Row isolation by JWT claims |
| **Storage** | Supabase Storage policies | Object access control (dashboard-configured) |
| **AI API** | *(missing)* | Anyone who can reach `VITE_API_URL` can call extraction |

### 10.3 Roles

**Single role:** authenticated user.  
No admin, mentor, or org roles. Isolation is **per-user**, not multi-tenant RBAC.

### 10.4 Clerk ↔ Supabase contract

Required Clerk JWT template (`supabase`):

- `sub` — Clerk user id (must match `projects.user_id`)
- `role` — must be `"authenticated"` for Supabase RLS role checks

Client construction lives in `createSupabaseClient(getAccessToken)` and `useSupabaseClient()`.

---

## 11. Core Data Flows

### 11.1 PDF upload → extract → cite → sync

```mermaid
sequenceDiagram
  participant U as User
  participant P as ProjectPage
  participant Hash as fileHash SHA-256
  participant GFS as GlobalFileStore
  participant SB as Supabase
  participant API as Express
  participant GM as Gemini
  participant Cite as citationEngine

  U->>P: Drop / select PDF
  P->>Hash: computeFileHash(file)
  Hash-->>P: fileHash

  alt File not in IndexedDB
    P->>GFS: saveGlobalFile(hash, blob)
  end

  P->>SB: uploadPdfToSupabase (dedup on files.file_hash)
  SB-->>P: storage_url / existing row

  alt Knowledge cache miss
    P->>API: POST /api/extract-pdf
    API->>GM: generateContent(PDF + prompt)
    GM-->>API: JSON metadata
    API-->>P: metadata
    P->>P: saveGlobalKnowledge(hash, metadata)
  else Knowledge cache hit
    P->>P: Reuse cached metadata
  end

  P->>Cite: generate APA / IEEE / MLA / BibTeX
  P->>SB: syncCitationsToBackend
  P->>P: Write document row to localStorage
  P->>SB: syncDocumentToBackend (best-effort)
```

### 11.2 Read & annotate

```mermaid
sequenceDiagram
  participant U as User
  participant P as ProjectPage
  participant Local as Local stores
  participant SB as Supabase

  U->>P: Open /project/:id + select document
  P->>Local: Load metadata + PDF blob
  alt Blob missing locally
    P->>SB: Download from Storage
    P->>Local: Cache blob
  end
  P-->>U: Render PDFViewer

  U->>P: Create highlight / note
  P->>Local: Persist immediately
  P->>SB: syncHighlight / syncNote (best-effort)
```

### 11.3 Trash → restore → hard delete

```mermaid
stateDiagram-v2
  [*] --> Active
  Active --> SoftDeleted: Soft delete\n(deleted_at, trash_until = now+10d)
  SoftDeleted --> Active: Restore
  SoftDeleted --> HardDeleted: Retention expired\nAND hash unreferenced
  HardDeleted --> [*]: Remove Storage object,\nfiles row, local blob,\nknowledge, document row
```

Hard delete is **reference-aware**: a shared hash used by another project document must not be purged.

### 11.4 Project recovery

If local project list is empty after sign-in, the app can hydrate from Supabase `projects` (and related rows) into localStorage — cloud acts as disaster recovery, not the hot path.

---

## 12. Offline-First Sync Model

```mermaid
flowchart TB
  Action[User action]
  LocalWrite[Write local store]
  UI[Update UI]
  Sync[Fire-and-forget sync*]
  Cloud[(Supabase)]

  Action --> LocalWrite --> UI
  LocalWrite --> Sync --> Cloud
  Sync -.->|failure logged| Ignore[Do not block UX]
```

| Rule | Implementation |
|------|----------------|
| Local is source of truth | Comments and structure in `*Sync.ts` utilities |
| Sync is non-blocking | Errors logged; functions return boolean success |
| Dedup before AI / upload | SHA-256 + global stores |
| Cloud hydrate on empty | Dashboard / project recovery paths |

---

## 13. Deployment & Infrastructure

```mermaid
flowchart LR
  subgraph Railway
    FESvc[Frontend service<br/>npm run build → node server-frontend.js]
    BESvc[Backend service<br/>root: server/]
  end

  subgraph SupabaseCloud[Supabase]
    PG[(Postgres)]
    ST[(Storage)]
  end

  subgraph ClerkCloud[Clerk]
    Auth[Auth & JWT templates]
  end

  subgraph Google[Google Cloud AI]
    Gemini[Gemini API]
  end

  User --> FESvc
  FESvc --> Auth
  FESvc --> PG
  FESvc --> ST
  FESvc --> BESvc
  BESvc --> Gemini
```

| Piece | Mechanism |
|-------|-----------|
| Frontend build | `npm run build` (Vite) |
| Frontend serve | `npm start` → `server-frontend.js` |
| Backend | Railway service with root `server/` |
| Node | 20 (`.nvmrc`, `nixpacks.toml`) |
| Restart policy | `railway.json` — ON_FAILURE, max 10 |
| CI / automated tests | **Not present** in-repo |

**Deploy checklist**

1. Set frontend `VITE_*` at **build** time on Railway  
2. Point `VITE_API_URL` at the backend public URL  
3. Set `GEMINI_API_KEY` on the backend service  
4. Configure Clerk JWT template `supabase`  
5. Confirm Supabase RLS + Storage policies match the sync layer  

---

## 14. Security Model

### 14.1 Strengths

| Control | Detail |
|---------|--------|
| Secret isolation | `GEMINI_API_KEY` only on server |
| Client keys | Publishable Clerk + Supabase anon keys only |
| Env hygiene | `.env` gitignored; see `SECURITY_AUDIT.md` |
| RLS-ready data path | Clerk JWT wired via `accessToken` |
| Dedup + quotas | Reduce storage abuse surface |
| Trash hard-delete checks | Shared hashes not deleted while referenced |

### 14.2 Known gaps

| Risk | Severity | Mitigation direction |
|------|----------|----------------------|
| Unauthenticated `/api/extract-pdf` + open CORS | High (cost abuse) | Require Clerk JWT / shared secret + rate limits |
| Verbose 500 error payloads | Medium | Sanitize production errors |
| Some sync paths use default (unauth) Supabase client | Medium | Always pass authenticated client |
| RLS SQL not in repo | Medium | Add migrations / policy-as-code |
| localStorage XSS exposure | Inherent SPA | Strict CSP, dependency hygiene |
| Quota query under wrong client/RLS | Low–Med | Authenticated aggregate or RPC |

---

## 15. Limits, Quotas & Constraints

| Constraint | Value | Where |
|------------|-------|-------|
| AI upload max | 50 MB PDF | Multer in `server/index.js` |
| Free-tier style per-file cap | ~25 MB | `storageUsage.ts` |
| Approximate total cloud cap | ~900 MB | Sum of `files.size` |
| Trash retention | 10 days | `trashUntil` |
| Gemini models tried | flash / pro variants | Fallback list in server |
| Citation formats | APA, IEEE, MLA, BibTeX | `citationEngine.ts` |

---

## 16. Future Considerations

These are **not** implemented; they are logical next steps implied by the current design:

1. **Secure the AI API** — Clerk middleware, rate limiting, request size accounting  
2. **Versioned schema** — `supabase/migrations` for tables + RLS  
3. **Unify authenticated clients** — no fallback unauth Supabase usage in sync/trash  
4. **Conflict resolution** — if multi-device edits diverge, define LWW vs merge rules explicitly  
5. **Optional RAG** — embeddings on extracted text would be a new plane (vector store + retrieval API)  
6. **CI** — lint, typecheck, and smoke tests on PR  
7. **Settings cloud sync** — finish the stubbed backend path  

---

## Appendix A — Key file index

| Area | Path |
|------|------|
| App shell & routes | `src/App.tsx` |
| Clerk ↔ Supabase | `src/hooks/useSupabaseClient.ts`, `src/lib/supabase.ts` |
| AI server | `server/index.js` |
| Frontend static host | `server-frontend.js` |
| Workspace | `src/pages/ProjectPage.tsx` |
| Dashboard | `src/pages/DashboardPage.tsx` |
| Sync layer | `src/utils/{project,document,note,highlight,citation}Sync.ts` |
| Upload / dedup | `src/utils/uploadPdfToSupabase.ts`, `globalFileStore.ts`, `fileHash.ts` |
| AI client | `src/utils/pdfExtraction.ts` |
| Citations | `src/utils/citationEngine.ts` |
| Trash | `src/utils/trashUtils.ts`, `trashCleanup.ts` |
| Deploy | `railway.json`, `nixpacks.toml` |
| Prior short overview | `SYSTEM_OVERVIEW.md` |
| Env leakage audit | `SECURITY_AUDIT.md` |

---

## Appendix B — Glossary

| Term | Meaning |
|------|---------|
| **Source of truth** | Local IndexedDB / localStorage for interactive state |
| **Best-effort sync** | Cloud write that may fail without failing the UX |
| **File hash** | SHA-256 of PDF bytes; content address for storage + AI cache |
| **Global knowledge** | Cached Gemini metadata keyed by file hash |
| **Soft delete** | Document marked deleted with retention window; restoreable |
| **RLS** | Postgres Row Level Security evaluated against JWT claims |

---

*This document describes the system as implemented in the repository. Where docs and code previously disagreed (e.g. claimed API auth, note column shapes, server folder layout), this design doc prefers the code.*
