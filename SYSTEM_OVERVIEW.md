# Paperbase Research Hub - System Overview

## 1. Core System Basics

### User Roles
**How many roles?** 1 role (Single-user system)

**What can each role do?**
- **User**: Full access to their own projects, documents, notes, highlights, and citations. Can create projects, upload PDFs locally, annotate documents, generate citations, and manage their research workspace.

**Note**: No admin/mentor/student roles. The system uses **Clerk** authentication with backend JWT verification (`server/middleware/auth.js`) and ownership-scoped SQL queries (`user_id = req.userId`) in PostgreSQL 16 so users can only access their own data.

### Main Workflows
**Top 3 most important flows:**

1. **Project Creation & Document Upload Flow**
   - User creates a project → Selects PDF → System computes SHA-256 hash → Saves PDF locally to IndexedDB (`globalFileStore`) → Requests a 60s SigV4 presigned `PUT` URL from `/api/files/presign-upload` → Uploads PDF directly from browser to **Cloudflare R2** (`users/{userId}/{hash}.pdf`) → Confirms `%PDF-` signature via `/api/files/confirm` → Sends PDF in-memory to `POST /api/extract-pdf` → Gemini extracts metadata → Generates citations → Syncs document metadata and citations to PostgreSQL

2. **Document Reading, Recovery & Annotation Flow**
   - User selects document → PDF loads from browser IndexedDB (`paperbase-global-files`) → If missing locally (e.g., new device/Incognito), fetches a 60s signed `GET` URL from `/api/files/{hash}/presign-download` and caches the R2 download in IndexedDB → User highlights text and creates notes → System saves to `localStorage` and syncs to PostgreSQL
   - Legacy local-only or offline PDFs automatically reconcile to R2 via `src/utils/backgroundSync.ts` on project open and browser `'online'` events

3. **Citation Management Flow**
   - System auto-generates citations (APA, IEEE, MLA, BibTeX) from extracted metadata → User can view/edit BibTeX → Export citations → Citations are file-scoped (`file_hash`) and synced to PostgreSQL

### Deployment
**Where is it deployed?** InterServer VPS (`162.35.113.130`, `paperbase-hub.duckdns.org`)

**Single service or separate containers?**
- **Application (`paperbase-app`)**: Unified Node 20 Express container serving both the built Vite React `dist/` SPA and all `/api/*` endpoints (CRUD + Gemini AI extraction) on port `3001`, running as non-root `USER node`
- **Database (`paperbase-db`)**: Self-hosted `postgres:16-alpine` on an isolated internal Docker bridge network (`paperbase_internal`)
- **Reverse Proxy**: Shared Caddy container (`mentor-connect-caddy-1`) routing `paperbase-hub.duckdns.org` via external `webproxy` network with automatic HTTPS
- **CI/CD**: GitHub Actions (`.github/workflows/deploy.yml`) compiles Vite `dist/` on runner and deploys to `/opt/paperbase` on every push to `main`

**Architecture**: 2-container VPS deployment (`Caddy HTTPS → Unified Express App → PostgreSQL 16`) + direct-to-R2 presigned object storage + browser IndexedDB cache + silent background reconciliation (`src/utils/backgroundSync.ts`).

### Architecture & Workflow Diagram

```mermaid
flowchart LR
  User["Browser SPA (React + Vite)"]
  IDB["IndexedDB + localStorage\n(Primary Offline Cache)"]
  BgSync["backgroundSync.ts\n(Serial R2 Reconciliation)"]
  Clerk["Clerk Auth\n(Session JWTs)"]
  R2["Cloudflare R2\n(Private PDF Bucket, 9.5 GB Cap)"]
  Caddy["Shared Caddy Proxy\n(paperbase-hub.duckdns.org)"]
  App["paperbase-app (:3001)\n(Express API + Static dist/)"]
  PG["paperbase-db\n(PostgreSQL 16)"]
  Gemini["Google Gemini API\n(In-memory AI Extraction)"]

  User <--> IDB
  IDB --> BgSync
  BgSync --> App
  User <--> Clerk
  User <-->|"60s SigV4 Presigned PUT/GET"| R2
  User -->|"Clerk Bearer JWT"| Caddy --> App
  App -->|"Ownership SQL"| PG
  App -->|"Presign / 5-byte %PDF- Verify / Delete"| R2
  App -->|"PDF Buffer"| Gemini
```

---

## 2. Backend & API Details

### API Endpoints
**Count:** 19 REST endpoints across 6 route groups + health check

- `GET /health` — Public liveness, Gemini configuration, PostgreSQL connectivity, and R2 status
- `GET/PUT /api/projects`, `PATCH /api/projects/:id/access`, `DELETE /api/projects/:id`
- `GET /api/documents/project/:projectId` (includes `storage_url`), `PUT /api/documents`, `PATCH /api/documents/trash`, `DELETE /api/documents/:id`
- `GET /api/notes/document/:documentId`, `PUT /api/notes`, `DELETE /api/notes/:id`
- `GET /api/highlights/document/:documentId`, `PUT /api/highlights`, `DELETE /api/highlights/:id`
- `GET /api/citations/:fileHash`, `PUT /api/citations`
- `GET /api/files/usage`, `POST /api/files/presign-upload`, `POST /api/files/confirm`, `GET /api/files/:fileHash/presign-download`
- `POST /api/extract-pdf` — In-memory PDF metadata extraction via Google Gemini API (Clerk JWT protected, rate-limited, `%PDF-` magic-byte validated)

### Database
**DB:** PostgreSQL 16 (self-hosted `postgres:16-alpine`)

**Schema files:** `server/migrations/001_init.sql` & `002_user_files.sql` (7 tables)

**Tables:**
1. `projects` (`id`, `user_id`, `name`, `description`, `created_at`, `last_accessed`)
2. `files` (`file_hash`, `file_type`, `size`, `storage_url`, `created_at`) — global FK integrity table
3. `user_files` (`user_id`, `file_hash`, `file_type`, `size`, `storage_url`, `created_at`) — per-user R2 ownership & cross-folder deduplication (`r2:users/{userId}/{hash}.pdf` or `'local-indexeddb'`)
4. `documents` (`id`, `project_id`, `file_hash`, `title`, `file_name`, `file_type`, `version`, `deleted_at`, `trash_until`, `created_at`)
5. `notes` (`id`, `document_id`, `highlight_id`, `content`, `created_at`, `updated_at`)
6. `highlights` (`id`, `document_id`, `file_hash`, `page_number`, `text`, `rects`, `color`, `created_at`)
7. `citations` (`id`, `file_hash`, `format`, `content`, `source`, `created_at`, `updated_at`)

**Relationships:**
- `documents.project_id` → `projects.id` (FK, `ON DELETE CASCADE`)
- `documents.file_hash` → `files.file_hash` (FK)
- `notes.document_id` → `documents.id` (FK, `ON DELETE CASCADE`)
- `highlights.document_id` → `documents.id` (FK, `ON DELETE CASCADE`)

**PDF Binary Storage:**
- **Primary cache:** Browser-local **IndexedDB** (`paperbase-global-files`) keyed by SHA-256 `fileHash`
- **Cloud backup:** Private **Cloudflare R2** bucket (`paperbase-files`, key `users/{userId}/{fileHash}.pdf` — deduplicated across a user's folders and isolated per user, `9.5 GB` cap) accessed via 60s SigV4 presigned URLs (0 bytes stored on VPS disk)

---

## 3. Authentication & Security

### Auth Provider
**Clerk** (`@clerk/clerk-react` on frontend, `@clerk/backend` `verifyToken` on backend)

**Integration Pattern:**
- Clerk handles login, signup, and session management
- Frontend attaches Clerk session JWTs (`Authorization: Bearer <token>`) via `src/lib/apiClient.ts` and `useApiClient()`
- `server/middleware/auth.js` validates every `/api/*` request and attaches `req.userId`
- All PostgreSQL queries join to `projects.user_id = $userId`

### Security Controls
- **Frontend:** `<ProtectedRoute>` guards authenticated pages
- **Backend:** Clerk JWT verification on all `/api/*` routes, `helmet` CSP & security headers, `express-rate-limit`, restricted CORS (`ALLOWED_ORIGIN`), `%PDF-` signature validation, sanitized production 500 payloads
- **Infrastructure:** Non-root Docker `USER node`, `no-new-privileges:true`, `paperbase-db` isolated on internal Docker network (port `5432` never exposed publicly), nightly AES-256 encrypted `pg_dump` backups to private GitHub repo

---

## 4. Features Summary

| Feature | Status | Details |
|---|---|---|
| **Pagination** | ❌ NO | Loads project documents/notes/highlights directly |
| **Search** | ✅ YES | Project search, document search in sidebar |
| **Filters** | ✅ YES | Active vs. trash documents filter |
| **File uploads** | ✅ YES | Drag-and-drop PDFs stored locally in IndexedDB (50 MB max for Gemini AI extraction) |
| **AI Metadata Extraction** | ✅ YES | Google Gemini multimodal extraction via authenticated `POST /api/extract-pdf` |
| **Citation Management** | ✅ YES | APA, IEEE, MLA, BibTeX generation, editing, and export |
| **Smart Trash System** | ✅ YES | 10-day soft-delete retention + reference-aware hard delete |
| **Encrypted Backups** | ✅ YES | Nightly AES-256 encrypted `pg_dump` pushed to private GitHub repository |

---

## 5. System Metrics

| Metric | Value |
|---|---|
| **User Roles** | 1 (per-user data isolation) |
| **Database Tables** | 7 (`projects`, `files`, `user_files`, `documents`, `notes`, `highlights`, `citations`) |
| **API Endpoints** | 19 (1 health + 13 DB CRUD + 4 R2 presign/usage + 1 AI extraction) |
| **Citation Formats** | 4 (APA, IEEE, MLA, BibTeX) |
| **Storage Layers** | 3 (IndexedDB/localStorage primary, PostgreSQL 16 metadata, Cloudflare R2 PDF binaries) |
| **Authentication Provider** | Clerk |
| **Hosting** | InterServer VPS (Docker Compose + shared Caddy + GitHub Actions CI/CD) |
| **Trash Retention Period** | 10 days |
