#!/usr/bin/env sh
set -eu

PORT="${PORT:-10000}"
export MCP_LOOPBACK_URL="http://127.0.0.1:${PORT}/mcp"

if [ -n "${RENDER_EXTERNAL_HOSTNAME:-}" ]; then
  if [ -z "${ALLOWED_HOSTS:-}" ]; then
    export ALLOWED_HOSTS="${RENDER_EXTERNAL_HOSTNAME},${RENDER_EXTERNAL_HOSTNAME}:443,127.0.0.1,127.0.0.1:${PORT},localhost"
  fi
  if [ -z "${CORS_ORIGINS:-}" ]; then
    export CORS_ORIGINS="https://${RENDER_EXTERNAL_HOSTNAME},http://localhost:5173"
  fi
fi

exec /app/.venv/bin/uvicorn app.main:app \
  --host 0.0.0.0 \
  --port "${PORT}" \
  --proxy-headers \
  --forwarded-allow-ips="*"
