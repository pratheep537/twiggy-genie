from __future__ import annotations

from httpx import ASGITransport, AsyncClient

from app.main import app


async def test_web_ui_and_static_assets_serve_cleanly() -> None:
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        index = await client.get("/")
        assert index.status_code == 200
        assert "Twiggy Genie" in index.text

        css = await client.get("/static/styles.css")
        assert css.status_code == 200

        js = await client.get("/static/app.js")
        assert js.status_code == 200
        assert "consumeSSE" in js.text


async def test_mcp_route_remains_protected_with_ui_mounted() -> None:
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        resp = await client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/list"})
        assert resp.status_code == 401
