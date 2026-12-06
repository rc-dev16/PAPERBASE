#!/bin/bash
set -euo pipefail

# Migrate data from Supabase Cloud (public schema) into self-hosted paperbase-db.
# Run this on the InterServer VPS during the short maintenance cutover window.
#
# Usage:
#   SUPABASE_DB_URL="postgresql://postgres:YOUR_DB_PASSWORD@db.YOUR_REF.supabase.co:5432/postgres" \
#     bash /opt/paperbase/scripts/migrate-from-supabase.sh

if [ -z "${SUPABASE_DB_URL:-}" ]; then
  echo "❌ Please set SUPABASE_DB_URL before running this script."
  exit 1
fi

cd /opt/paperbase
set -a
source .env
set +a

DUMP_FILE="/tmp/supabase_public_data_$(date +%F_%H%M%S).dump"

echo "1️⃣ Exporting public schema data from Supabase Cloud..."
docker run --rm --network host -v /tmp:/tmp postgres:16-alpine \
  pg_dump "$SUPABASE_DB_URL" \
  --data-only --schema=public --no-owner --no-acl -F c -f "$DUMP_FILE"

echo "2️⃣ Ensuring paperbase-db schema exists..."
docker cp /opt/paperbase/server/migrations/001_init.sql paperbase-db:/tmp/001_init.sql
docker exec paperbase-db psql -U "${POSTGRES_USER:-paperbase}" -d "${POSTGRES_DB:-paperbase}" -f /tmp/001_init.sql

echo "3️⃣ Restoring data into paperbase-db..."
docker cp "$DUMP_FILE" paperbase-db:/tmp/restore.dump
docker exec paperbase-db pg_restore \
  -U "${POSTGRES_USER:-paperbase}" \
  -d "${POSTGRES_DB:-paperbase}" \
  --data-only --disable-triggers --no-owner --no-privileges \
  /tmp/restore.dump

echo "4️⃣ Running ANALYZE and comparing row counts..."
docker exec paperbase-db psql -U "${POSTGRES_USER:-paperbase}" -d "${POSTGRES_DB:-paperbase}" -c "ANALYZE;"

echo "--- Local paperbase-db row counts ---"
docker exec paperbase-db psql -U "${POSTGRES_USER:-paperbase}" -d "${POSTGRES_DB:-paperbase}" -c "
SELECT 'projects' AS tbl, COUNT(*) FROM projects
UNION ALL SELECT 'files', COUNT(*) FROM files
UNION ALL SELECT 'documents', COUNT(*) FROM documents
UNION ALL SELECT 'notes', COUNT(*) FROM notes
UNION ALL SELECT 'highlights', COUNT(*) FROM highlights
UNION ALL SELECT 'citations', COUNT(*) FROM citations;
"

echo "--- Supabase Cloud row counts ---"
docker run --rm --network host postgres:16-alpine \
  psql "$SUPABASE_DB_URL" -c "
SELECT 'projects' AS tbl, COUNT(*) FROM public.projects
UNION ALL SELECT 'files', COUNT(*) FROM public.files
UNION ALL SELECT 'documents', COUNT(*) FROM public.documents
UNION ALL SELECT 'notes', COUNT(*) FROM public.notes
UNION ALL SELECT 'highlights', COUNT(*) FROM public.highlights
UNION ALL SELECT 'citations', COUNT(*) FROM public.citations;
"

rm -f "$DUMP_FILE"
echo "✅ Migration import & row count verification finished."
