# Paperbase Server — Unified Express & PostgreSQL Backend

Node.js 20 Express service for Paperbase Research Hub. It handles:
- **PostgreSQL 16 CRUD API** (`/api/projects`, `/api/documents`, `/api/notes`, `/api/highlights`, `/api/citations`)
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
   ```

3. **Database schema:**
   On startup, `server/db.js` automatically runs `server/migrations/001_init.sql` idempotently to ensure all 6 tables (`projects`, `files`, `documents`, `notes`, `highlights`, `citations`) and indexes exist.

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
- `GET /health` — Returns `{ status: 'ok', geminiConfigured, dbConfigured, dbConnected }`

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

### Extract PDF Information
- `POST /api/extract-pdf` (`multipart/form-data`, field `pdf`, max 50 MB, `%PDF-` signature validated, rate-limited to 20 requests / 15 min per user)

## Environment Variables

| Variable | Required | Description |
|---|---|---|
| `DATABASE_URL` | Yes | PostgreSQL connection string |
| `CLERK_SECRET_KEY` | Yes | Clerk secret key for JWT verification |
| `GEMINI_API_KEY` | Yes (for AI) | Google Gemini API key |
| `ALLOWED_ORIGIN` | Recommended | Comma-separated CORS origin(s) |
| `PORT` | Optional | Server port (default: `3001`) |
