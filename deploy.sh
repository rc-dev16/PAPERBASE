#!/bin/bash
set -euo pipefail

echo "🚀 Starting Paperbase deployment on InterServer VPS..."
cd /opt/paperbase

# Ensure shared Caddy reverse proxy network exists
if ! docker network inspect webproxy >/dev/null 2>&1; then
  echo "🔗 Creating shared webproxy Docker network..."
  docker network create webproxy
fi

# Ensure mentor-connect Caddy is connected to webproxy if running
if docker ps --format '{{.Names}}' | grep -q '^mentor-connect-caddy-1$'; then
  docker network connect webproxy mentor-connect-caddy-1 2>/dev/null || true
fi

echo "🐳 Building and starting paperbase-db & paperbase-app..."
docker compose up -d --build --remove-orphans

echo "🧹 Cleaning dangling Docker images & old build cache..."
docker image prune -f
docker builder prune -f --filter "until=168h" >/dev/null 2>&1 || true

echo "🩺 Waiting for paperbase-app health check..."
for i in $(seq 1 15); do
  if docker exec paperbase-app node -e "fetch('http://127.0.0.1:3001/health').then(r => r.json()).then(d => { if (d.status === 'ok' && d.dbConnected) process.exit(0); process.exit(1); }).catch(() => process.exit(1))" 2>/dev/null; then
    echo "✅ Paperbase is healthy and connected to PostgreSQL!"
    exit 0
  fi
  sleep 2
done

echo "❌ Paperbase health check timed out. Inspect logs with: docker compose logs --tail=50"
exit 1
