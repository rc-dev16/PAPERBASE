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
- **HTTP Security Headers (`helmet`):** Sets `Content-Security-Policy` (restricted to `'self'`, Clerk Dev `*.clerk.accounts.dev`, Google Fonts, and locally bundled PDF.js `blob:` worker—zero external `unpkg.com` script dependency), `X-Content-Type-Options: nosniff`, and `X-Frame-Options: SAMEORIGIN`.
- **Rate Limiting (`express-rate-limit`):** `300 req / 15 min` on `/api/*`; `20 req / 15 min` per authenticated `userId` on `POST /api/extract-pdf`.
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
- `PORT` — Express listen port (`3001`)

## ⚠️ Remaining Low-Priority / Tracked Items

- **`react-router-dom` v6 → v7:** `npm audit --omit=dev` on `server/` reports **0 vulnerabilities**; root frontend has 1 high advisory in `react-router-dom` v6 requiring a breaking upgrade to v7 and 4 moderate advisories in build-time `sucrase`/`glob` dependencies.
- **Shared Browser Local Storage:** `project-{id}-documents` and `paperbase-global-knowledge` remain in browser `localStorage` across sessions by design for offline-first PDF access; users on shared public computers should clear browser data on sign-out.
