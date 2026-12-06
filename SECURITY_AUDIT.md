# Security Audit — Architecture & Environment Check

**Status:** ✅ **PASSED (Post-Migration Hardened)**

## Summary

Paperbase was audited across frontend code, Express API routes, Docker/CI/CD configuration, and VPS networking following migration from Railway & Supabase Cloud to InterServer VPS + self-hosted PostgreSQL 16.

## ✅ Security Controls Implemented

### 1. Environment Variables & Secrets Hygiene
- `.env` and `server/.env` are excluded in `.gitignore` and have never been committed to git.
- Production secrets (`POSTGRES_*`, `CLERK_SECRET_KEY`, `GEMINI_API_KEY`) are stored in GitHub Actions Secrets, written with `chmod 600 .env` on the VPS, and never exposed to the Vite frontend bundle.
- Frontend only receives public build-time variables (`VITE_CLERK_PUBLISHABLE_KEY`, `VITE_API_URL`).

### 2. Authentication & Authorization (`server/middleware/auth.js`)
- Every `/api/*` route—including `POST /api/extract-pdf` and all PostgreSQL CRUD routes—requires a valid Clerk session JWT verified via `@clerk/backend` `verifyToken()`.
- All database queries scope ownership by `req.userId` (`projects.user_id = $userId`) through verified SQL joins.

### 3. API & Upload Hardening (`server/index.js`)
- **HTTP Security Headers (`helmet`):** Sets `Content-Security-Policy` (restricted to `'self'`, Clerk Dev `*.clerk.accounts.dev`, Google Fonts, `https://*.r2.cloudflarestorage.com`, and locally bundled PDF.js `blob:` worker—zero external `unpkg.com` script dependency), `X-Content-Type-Options: nosniff`, and `X-Frame-Options: SAMEORIGIN`.
- **Rate Limiting (`express-rate-limit`):** `300 req / 15 min` on `/api/*`; `60 req / 15 min` per `userId` on `/api/files/*`; `20 req / 15 min` per `userId` on `POST /api/extract-pdf`.
- **Cloudflare R2 Presigned URL Security (`server/r2.js`, `server/routes/files.js`):**
  - Bucket `paperbase-files` keeps `r2.dev` public access disabled; R2 API token is scoped solely to **Object Read & Write** on `paperbase-files`.
  - Objects are strictly user-scoped under `users/{userId}/{fileHash}.pdf` (tracked per user in `user_files`), so each user's files deduplicate across their folders while never mixing objects or dedup state across different users.
  - Presigned `PUT` URLs lock exact `ContentLength` and `ChecksumSHA256` into SigV4 (`forcePathStyle: true`) to prevent quota bypass and hash poisoning.
  - `/api/files/confirm` verifies `HeadObject` and reads 5 bytes (`Range: bytes=0-4`) to enforce `%PDF-` magic-byte signatures, auto-deleting invalid objects.
  - `GET /api/files/:fileHash/presign-download` verifies document ownership + `user_files` ownership in PostgreSQL and forces `ResponseContentType: 'application/pdf'` + `ResponseContentDisposition: 'attachment'` to mitigate stored XSS.
  - `DELETE /api/documents/:id` and `DELETE /api/projects/:id` lock `user_files` (`FOR UPDATE`) inside a transaction and delete `users/{userId}/{fileHash}.pdf` once that user has 0 remaining references across their folders.
- **CORS:** Restricted to `ALLOWED_ORIGIN` (`https://paperbase-hub.duckdns.org`).
- **Payload & File Validation:** `express.json({ limit: '1mb' })`, Multer `50 MB` cap, and `%PDF-` magic-byte signature verification on uploaded PDF buffers.
- **Error Sanitization:** Stack traces and raw Gemini model responses are suppressed from production HTTP `500` payloads.

### 4. Container & Database Isolation (`docker-compose.yml`, `server/Dockerfile`)
- `paperbase-app` runs as non-root `USER node` with `no-new-privileges:true`.
- `paperbase-db` (`postgres:16-alpine`) runs with `no-new-privileges:true` on an isolated internal Docker network (`paperbase_internal`); port `5432` is never exposed to the host or public internet.
- Automated nightly `pg_dump` backups are encrypted with AES-256 (`openssl enc -aes-256-cbc -pbkdf2`) before pushing to a separate private GitHub repository (`scripts/backup-to-github.sh`).

## 📋 Environment Variables Inventory

### Frontend (Safe for Browser Bundle)
- `VITE_CLERK_PUBLISHABLE_KEY` — Clerk publishable key
- `VITE_API_URL` — Backend origin (`https://paperbase-hub.duckdns.org` in production)

### Backend (Server-Only Secrets)
- `DATABASE_URL` — Internal PostgreSQL connection URI
- `CLERK_SECRET_KEY` — Clerk secret key for JWT verification
- `GEMINI_API_KEY` — Google Gemini API key
- `ALLOWED_ORIGIN` — Allowed CORS origin(s)
- `R2_ACCOUNT_ID` / `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` / `R2_BUCKET_NAME` — Scoped Cloudflare R2 credentials
- `PORT` — Express listen port (`3001`)

## ⚠️ Remaining Low-Priority / Tracked Items

- **`react-router-dom` v6 → v7:** `npm audit --omit=dev` on `server/` reports **0 vulnerabilities**; root frontend has 1 high advisory in `react-router-dom` v6 requiring a breaking upgrade to v7 and 4 moderate advisories in build-time `sucrase`/`glob` dependencies.
- **Shared Browser Local Storage:** `project-{id}-documents` and `paperbase-global-knowledge` remain in browser `localStorage` across sessions by design for offline-first PDF access; users on shared public computers should clear browser data on sign-out.
