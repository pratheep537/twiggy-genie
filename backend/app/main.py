"""Twiggy Genie FastAPI entrypoint with mounted stateless Streamable HTTP MCP server & Web UI."""

from __future__ import annotations

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager, suppress
from pathlib import Path
from typing import Any

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from app.auth import (
    extract_bearer_token,
    reset_current_auth,
    resolve_bearer_token,
    set_current_auth,
)
from app.config import get_settings
from app.db import close_db_pool, get_pool, init_db_pool
from app.mcp_server import create_mcp_http_app, mcp
from app.routes.admin import router as admin_router
from app.routes.auth import router as auth_router
from app.routes.chat import router as chat_router
from app.routes.commerce import router as commerce_router
from app.routes.groups import router as groups_router
from app.routes.multimodal import router as multimodal_router

FRONTEND_DIR = Path(__file__).resolve().parents[2] / "frontend"
FRONTEND_DIST_DIR = FRONTEND_DIR / "dist"

# IMPORTANT (MCP SDK v2): build streamable_http_app BEFORE lifespan calls mcp.session_manager.run()
mcp_http_app = create_mcp_http_app()


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    await init_db_pool()
    # Warm in-memory catalogue snapshot on startup so first food discovery load is instant
    from app.retrieval import _get_catalog_snapshot

    with suppress(Exception):
        await _get_catalog_snapshot()
    try:
        async with mcp.session_manager.run():
            yield
    finally:
        await close_db_pool()


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(
        title="Twiggy Genie API & MCP Server",
        version="0.4.0",
        lifespan=lifespan,
    )

    origins = [o.strip() for o in settings.cors_origins.split(",") if o.strip()]
    app.add_middleware(
        CORSMiddleware,
        allow_origins=origins or ["*"],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
        expose_headers=["Mcp-Session-Id"],
    )

    @app.middleware("http")
    async def mcp_bearer_auth_middleware(request: Request, call_next: Any) -> Any:
        if request.url.path.rstrip("/") == "/mcp" and request.method != "OPTIONS":
            token = extract_bearer_token(request.headers.get("authorization"))
            if not token:
                return JSONResponse(
                    status_code=401,
                    content={"detail": "Missing Authorization: Bearer <token> header for /mcp"},
                )
            ctx = await resolve_bearer_token(token)
            if ctx is None:
                return JSONResponse(
                    status_code=401,
                    content={"detail": "Invalid or expired Bearer token"},
                )
            cv_token = set_current_auth(ctx)
            try:
                return await call_next(request)
            finally:
                reset_current_auth(cv_token)
        return await call_next(request)

    @app.get("/", include_in_schema=False)
    async def serve_ui() -> FileResponse:
        dist_index = FRONTEND_DIST_DIR / "index.html"
        if dist_index.exists():
            return FileResponse(dist_index)
        return FileResponse(FRONTEND_DIR / "index.html")

    @app.get("/health", tags=["system"])
    async def health() -> dict[str, Any]:
        pool = get_pool()
        async with pool.acquire() as conn:
            rest_count = await conn.fetchval("SELECT COUNT(*) FROM restaurants")
            dish_count = await conn.fetchval("SELECT COUNT(*) FROM dishes")
        return {
            "status": "ok",
            "restaurants": int(rest_count),
            "dishes": int(dish_count),
        }

    app.include_router(auth_router)
    app.include_router(admin_router)
    app.include_router(commerce_router)
    app.include_router(groups_router)
    app.include_router(multimodal_router)
    app.include_router(chat_router)

    dist_assets_dir = FRONTEND_DIST_DIR / "assets"
    if dist_assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=str(dist_assets_dir)), name="assets")

    if FRONTEND_DIR.exists():
        app.mount("/static", StaticFiles(directory=str(FRONTEND_DIR)), name="static")

    # Mount at "/" LAST so MCP's internal "/mcp" route serves at exactly "/mcp" (not "/mcp/mcp")
    _dist_root = Path(__file__).resolve().parents[2] / "frontend" / "dist"
    _images_dir = _dist_root / "images"
    if not _images_dir.exists():
        _images_dir = _dist_root.parent / "public" / "images"
    if _images_dir.exists():
        app.mount("/images", StaticFiles(directory=str(_images_dir)), name="images")

    @app.get("/twiggy-logo.svg", include_in_schema=False)
    async def serve_brand_logo() -> Any:
        for candidate in (
            _dist_root / "twiggy-logo.svg",
            _dist_root.parent / "public" / "twiggy-logo.svg",
        ):
            if candidate.exists():
                return FileResponse(candidate, media_type="image/svg+xml")
        return JSONResponse(status_code=404, content={"detail": "Logo not found"})

    app.mount("/", mcp_http_app)
    return app


app = create_app()
