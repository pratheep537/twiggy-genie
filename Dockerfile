# Stage 1: Build React + Tailwind frontend
FROM node:20-alpine AS frontend-builder
WORKDIR /app/frontend

COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci

COPY frontend/ ./
ARG VITE_NEON_AUTH_URL=""
ENV VITE_NEON_AUTH_URL=${VITE_NEON_AUTH_URL}
ARG VITE_MAPBOX_TOKEN=""
ENV VITE_MAPBOX_TOKEN=${VITE_MAPBOX_TOKEN}
RUN npm run build

# Stage 2: Lightweight Python 3.12 runtime
FROM python:3.12-slim AS runtime
WORKDIR /app

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PYTHONPATH=/app/backend \
    UV_LINK_MODE=copy

COPY --from=ghcr.io/astral-sh/uv:latest /uv /usr/local/bin/uv

COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project

COPY backend/ ./backend/
COPY --from=frontend-builder /app/frontend/dist ./frontend/dist
COPY deploy/docker-entrypoint.sh ./deploy/docker-entrypoint.sh
RUN sed -i 's/\r$//' ./deploy/docker-entrypoint.sh && chmod +x ./deploy/docker-entrypoint.sh

EXPOSE 10000
CMD ["./deploy/docker-entrypoint.sh"]
