from __future__ import annotations

from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def test_render_docker_artifacts_exist_and_align_port() -> None:
    dockerfile = (ROOT / "Dockerfile").read_text(encoding="utf-8")
    entrypoint = (ROOT / "deploy" / "docker-entrypoint.sh").read_text(encoding="utf-8")
    render_yaml = (ROOT / "render.yaml").read_text(encoding="utf-8")

    assert "FROM node:20-alpine" in dockerfile
    assert "ARG VITE_NEON_AUTH_URL" in dockerfile
    assert "MCP_LOOPBACK_URL" in entrypoint
    assert "RENDER_EXTERNAL_HOSTNAME" in entrypoint
    assert "healthCheckPath: /health" in render_yaml
