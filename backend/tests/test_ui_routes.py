from __future__ import annotations

import re

from httpx import ASGITransport, AsyncClient

from app.main import FRONTEND_DIST_DIR, app


async def test_web_ui_and_static_assets_serve_cleanly() -> None:
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        index = await client.get("/")
        assert index.status_code == 200
        assert "Twiggy Genie" in index.text
        assert 'id="root"' in index.text

        if (FRONTEND_DIST_DIR / "assets").exists():
            asset_matches = re.findall(r'(?:src|href)="(/assets/[^"]+)"', index.text)
            assert asset_matches, "Expected built Vite /assets/ references in dist/index.html"
            for asset_path in asset_matches:
                asset_resp = await client.get(asset_path)
                assert asset_resp.status_code == 200, f"Missing built asset: {asset_path}"
        else:
            src_main = await client.get("/static/src/main.jsx")
            assert src_main.status_code == 200


async def test_mcp_route_remains_protected_with_ui_mounted() -> None:
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        resp = await client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/list"})
        assert resp.status_code == 401
