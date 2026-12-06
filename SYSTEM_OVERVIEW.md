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
   - User creates a project → Selects PDF → System computes SHA-256 hash → Checks global IndexedDB file store for duplicates → Saves PDF locally to IndexedDB (`globalFileStore`) → Sends in-memory PDF to `POST /api/extract-pdf` (Clerk JWT verified) → Gemini extracts metadata → Generates citations → Syncs document metadata and citations to PostgreSQL (`PUT /api/documents`, `PUT /api/citations`)

2. **Document Reading & Annotation Flow**
   - User selects document → PDF loads from browser IndexedDB (`paperbase-global-files`) → User highlights text → Creates notes → System saves immediately to `localStorage` → Syncs highlights/notes to PostgreSQL via Express API (`PUT /api/highlights`, `PUT /api/notes`)

3. **Citation Management Flow**
   - System auto-generates citations (APA, IEEE, MLA, BibTeX) from extracted metadata → User can view/edit BibTeX → Export citations → Citations are file-scoped (`file_hash`) and synced to PostgreSQL

### Deployment
**Where is it deployed?** InterServer VPS (`162.35.113.130`, `paperbase-hub.duckdns.org`)

**Single service or separate containers?**
- **Application (`paperbase-app`)**: Unified Node 20 Express container serving both the built Vite React `dist/` SPA and all `/api/*` endpoints (CRUD + Gemini AI extraction) on port `3001`, running as non-root `USER node`
- **Database (`paperbase-db`)**: Self-hosted `postgres:16-alpine` on an isolated internal Docker bridge network (`paperbase_internal`)
- **Reverse Proxy**: Shared Caddy container (`mentor-connect-caddy-1`) routing `paperbase-hub.duckdns.org` via external `webproxy` network with automatic HTTPS
- **CI/CD**: GitHub Actions (`.github/workflows/deploy.yml`) compiles Vite `dist/` on runner and deploys to `/opt/paperbase` on every push to `main`

**Architecture**: 2-container VPS deployment (`Caddy HTTPS → Unified Express App → PostgreSQL 16`) + browser-local IndexedDB/localStorage

---

## 2. Backend & API Details

### API Endpoints
**Count:** 14 REST endpoints across 6 route groups + health check

- `GET /health` — Public liveness, Gemini configuration, and PostgreSQL connectivity status
- `GET/PUT /api/projects`, `PATCH /api/projects/:id/access`, `DELETE /api/projects/:id`
- `GET /api/documents/project/:projectId`, `PUT /api/documents`, `PATCH /api/documents/trash`, `DELETE /api/documents/:id`
- `GET /api/notes/document/:documentId`, `PUT /api/notes`, `DELETE /api/notes/:id`
- `GET /api/highlights/document/:documentId`, `PUT /api/highlights`, `DELETE /api/highlights/:id`
- `GET /api/citations/:fileHash`, `PUT /api/citations`
- `POST /api/extract-pdf` — In-memory PDF metadata extraction via Google Gemini API (Clerk JWT protected, rate-limited, `%PDF-` magic-byte validated)

### Database
**DB:** PostgreSQL 16 (self-hosted `postgres:16-alpine`)

**Schema file:** `server/migrations/001_init.sql` (6 tables)

**Tables:**
1. `projects` (`id`, `user_id`, `name`, `description`, `created_at`, `last_accessed`)
2. `files` (`file_hash`, `file_type`, `size`, `storage_url`, `created_at`) — metadata & deduplication tracking (`storage_url = 'local-indexeddb'`)
3. `documents` (`id`, `project_id`, `file_hash`, `title`, `file_name`, `file_type`, `version`, `deleted_at`, `trash_until`, `created_at`)
4. `notes` (`id`, `document_id`, `highlight_id`, `content`, `created_at`, `updated_at`)
5. `highlights` (`id`, `document_id`, `file_hash`, `page_number`, `text`, `rects`, `color`, `created_at`)
6. `citations` (`id`, `file_hash`, `format`, `content`, `source`, `created_at`, `updated_at`)

**Relationships:**
- `documents.project_id` → `projects.id` (FK, `ON DELETE CASCADE`)
- `documents.file_hash` → `files.file_hash` (FK)
- `notes.document_id` → `documents.id` (FK, `ON DELETE CASCADE`)
- `highlights.document_id` → `documents.id` (FK, `ON DELETE CASCADE`)

**PDF Binary Storage:**
- Browser-local **IndexedDB** (`paperbase-global-files`) keyed by SHA-256 `fileHash` (no PDF binaries stored on VPS disk)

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
| **Database Tables** | 6 (`projects`, `files`, `documents`, `notes`, `highlights`, `citations`) |
| **API Endpoints** | 15 (1 health + 13 CRUD + 1 AI extraction) |
| **Citation Formats** | 4 (APA, IEEE, MLA, BibTeX) |
| **Storage Layers** | 2 (IndexedDB/localStorage primary, PostgreSQL 16 metadata backup) |
| **Authentication Provider** | Clerk |
| **Hosting** | InterServer VPS (Docker Compose + shared Caddy + GitHub Actions CI/CD) |
| **Trash Retention Period** | 10 days |
