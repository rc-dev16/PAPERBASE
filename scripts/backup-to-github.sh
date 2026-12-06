#!/bin/bash
set -euo pipefail

# Nightly AES-256 encrypted PostgreSQL backup pushed to a separate PRIVATE GitHub repo.
#
# Prerequisites on VPS:
#   1. Clone your private backup repo to /opt/paperbase-backups
#   2. Create /opt/paperbase/.backup-passphrase (chmod 600) with a strong passphrase
#   3. Add cron: 0 3 * * * /opt/paperbase/scripts/backup-to-github.sh >> /var/log/paperbase-backup.log 2>&1

BACKUP_REPO_DIR="/opt/paperbase-backups"
PASSPHRASE_FILE="/opt/paperbase/.backup-passphrase"
DATE_TAG="$(date +%F)"
RAW_DUMP="/tmp/paperbase_${DATE_TAG}.dump"
ENC_FILE="${BACKUP_REPO_DIR}/backups/paperbase_${DATE_TAG}.dump.enc"

if [ ! -f "$PASSPHRASE_FILE" ]; then
  echo "❌ Missing passphrase file: $PASSPHRASE_FILE"
  exit 1
fi

if [ ! -d "${BACKUP_REPO_DIR}/.git" ]; then
  echo "❌ Backup repo not cloned at $BACKUP_REPO_DIR"
  exit 1
fi

cd /opt/paperbase
set -a
source .env
set +a

mkdir -p "${BACKUP_REPO_DIR}/backups"

echo "📦 Dumping PostgreSQL database..."
docker exec paperbase-db pg_dump -U "${POSTGRES_USER:-paperbase}" -Fc "${POSTGRES_DB:-paperbase}" > "$RAW_DUMP"

echo "🔐 Encrypting dump..."
openssl enc -aes-256-cbc -pbkdf2 -salt -pass "file:${PASSPHRASE_FILE}" -in "$RAW_DUMP" -out "$ENC_FILE"
rm -f "$RAW_DUMP"

echo "🧹 Pruning encrypted backups older than 30 days..."
find "${BACKUP_REPO_DIR}/backups" -name "paperbase_*.dump.enc" -type f -mtime +30 -delete

echo "⬆️ Pushing encrypted backup to private GitHub repo..."
cd "$BACKUP_REPO_DIR"
git add backups/
if git diff --cached --quiet; then
  echo "ℹ️ No backup changes to commit."
else
  git commit -m "backup: encrypted pg_dump ${DATE_TAG}"
  git push origin main
fi

echo "✅ Encrypted backup completed: ${ENC_FILE}"
