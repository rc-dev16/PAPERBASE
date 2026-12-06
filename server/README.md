# Paperbase Server — Unified Express & PostgreSQL Backend

Node.js 20 Express service for Paperbase Research Hub. It handles:
- **PostgreSQL 16 CRUD API** (`/api/projects`, `/api/documents`, `/api/notes`, `/api/highlights`, `/api/citations`)
- **Cloudflare R2 Presigned Storage API** (`/api/files/*` via `server/r2.js` — zero PDF bytes touch the VPS)
- **Clerk JWT Authentication** (`server/middleware/auth.js` via `@clerk/backend`)
- **AI PDF Metadata Extraction** (`POST /api/extract-pdf` via Google Gemini API, in-memory only)
- **Production SPA Hosting** (serves built `../dist` or `./dist` with React Router `*` fallback)
- **Security Middleware** (`helmet` CSP & headers, `express-rate-limit`, restricted CORS, `%PDF-` signature check)

## Setup

1. **Install dependencies:**
   ```bash
   cd server
   npm install
   ```

2. **Set up environment variables (`server/.env`):**
   ```env
   PORT=3001
   DATABASE_URL=postgresql://paperbase:your_password@localhost:5432/paperbase
   CLERK_SECRET_KEY=sk_test_your_clerk_secret_key
   GEMINI_API_KEY=your_gemini_api_key
   ALLOWED_ORIGIN=http://localhost:8080
   R2_ACCOUNT_ID=your_cloudflare_account_id
   R2_ACCESS_KEY_ID=your_r2_access_key_id
   R2_SECRET_ACCESS_KEY=your_r2_secret_access_key
   R2_BUCKET_NAME=paperbase-files
   ```

3. **Database schema:**
   On startup, `server/db.js` automatically runs all sorted SQL files in `server/migrations/` (`001_init.sql`, `002_user_files.sql`) idempotently to ensure all 7 tables (`projects`, `files`, `user_files`, `documents`, `notes`, `highlights`, `citations`) and indexes exist, and `migrateLegacyR2Objects()` migrates any legacy `files/{hash}.pdf` objects into `users/{userId}/{hash}.pdf`.

## Running the Server

```bash
# Development mode (with auto-reload)
npm run dev

# Production mode
npm start
```

The server listens on `http://localhost:3001` by default.

## API Endpoints

All `/api/*` endpoints require `Authorization: Bearer <clerk_session_token>`.

### Health Check (Public)
- `GET /health` — Returns `{ status: 'ok', geminiConfigured, dbConfigured, dbConnected, r2Configured }`

### Projects
- `GET /api/projects` — List projects for authenticated user
- `PUT /api/projects` — Upsert `{ project }` or `{ projects }`
- `PATCH /api/projects/:id/access` — Update `last_accessed`
- `DELETE /api/projects/:id` — Delete project (cascades to documents/notes/highlights)

### Documents
- `GET /api/documents/project/:projectId` — List documents for user's project
- `PUT /api/documents` — Upsert `{ document }` or `{ documents }`
- `PATCH /api/documents/trash` — Update `deleted_at` / `trash_until` for `{ documentIds }`
- `DELETE /api/documents/:id` — Hard-delete document and clean up unreferenced `files` metadata row

### Notes & Highlights
- `GET /api/notes/document/:documentId` | `PUT /api/notes` | `DELETE /api/notes/:id`
- `GET /api/highlights/document/:documentId` | `PUT /api/highlights` | `DELETE /api/highlights/:id`

### Citations
- `GET /api/citations/:fileHash` | `PUT /api/citations`

### Cloudflare R2 Storage (`/api/files`)
- `GET /api/files/usage` — Returns user R2 usage and configured cap (`9.5 GB`)
- `POST /api/files/presign-upload` — Checks dedup + quota and mints 60s SigV4 `PUT` URL locked to `ContentLength` + `ChecksumSHA256`
- `POST /api/files/confirm` — Verifies `HeadObject` + 5-byte `%PDF-` signature before saving `r2:users/{userId}/{hash}.pdf` in `user_files`
- `GET /api/files/:fileHash/presign-download` — Verifies ownership and returns 60s `GET` URL forcing `application/pdf` attachment headers

### Extract PDF Information
- `POST /api/extract-pdf` (`multipart/form-data`, field `pdf`, max 50 MB, `%PDF-` signature validated, rate-limited to 20 requests / 15 min per user)

## Environment Variables

| Variable | Required | Description |
|---|---|---|
| `DATABASE_URL` | Yes | PostgreSQL connection string |
| `CLERK_SECRET_KEY` | Yes | Clerk secret key for JWT verification |
| `GEMINI_API_KEY` | Yes (for AI) | Google Gemini API key |
| `ALLOWED_ORIGIN` | Recommended | Comma-separated CORS origin(s) |
| `R2_ACCOUNT_ID` | Yes (for R2) | Cloudflare R2 Account ID |
| `R2_ACCESS_KEY_ID` | Yes (for R2) | Scoped R2 API token access key |
| `R2_SECRET_ACCESS_KEY` | Yes (for R2) | Scoped R2 API token secret key |
| `R2_BUCKET_NAME` | Yes (for R2) | Cloudflare R2 bucket name (`paperbase-files`) |
| `PORT` | Optional | Server port (default: `3001`) |
