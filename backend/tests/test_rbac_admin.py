from __future__ import annotations

from uuid import uuid4

import asyncpg
import pytest
from fastapi import HTTPException
from httpx import ASGITransport, AsyncClient

from app.auth import (
    AuthContext,
    create_user_with_token,
    require_admin,
    resolve_bearer_token,
    revoke_bearer_token,
)
from app.config import get_settings
from app.db import close_db_pool, get_pool, init_db_pool
from app.main import app


async def test_require_admin_blocks_customer_and_allows_admin() -> None:
    customer = AuthContext(
        uuid4(), "Bengaluru", 12.97, 77.59, "veg", (), 500, "Home", role="customer"
    )
    admin = AuthContext(uuid4(), "Bengaluru", 12.97, 77.59, "veg", (), 500, "HQ", role="admin")

    assert await require_admin(admin) is admin
    with pytest.raises(HTTPException) as exc:
        await require_admin(customer)
    assert exc.value.status_code == 403


async def test_admin_endpoints_reject_unauthenticated_requests() -> None:
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        for path in (
            "/api/admin/overview",
            "/api/admin/orders",
            "/api/admin/audit-logs",
            "/api/admin/restaurants",
        ):
            resp = await client.get(path)
            assert resp.status_code == 401


async def test_live_neon_rbac_and_token_revocation() -> None:
    app_url = get_settings().database_app_url
    if not app_url or "twiggy_app:pass@host" in app_url:
        pytest.skip("DATABASE_APP_URL not configured in this environment")

    await init_db_pool(app_url)
    try:
        cust_id, cust_tok = await create_user_with_token(
            email=None,
            password=None,
            address="Customer Lane",
            city="Bengaluru",
            diet="veg",
            allergens=[],
            budget_rupees=500,
            is_eval=True,
        )
        ctx = await resolve_bearer_token(cust_tok)
        assert ctx is not None
        assert ctx.role == "customer"

        # FastAPI admin routes must return 403 for a customer Bearer token
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            resp = await client.get(
                "/api/admin/overview",
                headers={"Authorization": f"Bearer {cust_tok}"},
            )
            assert resp.status_code == 403

            toggle = await client.patch(
                "/api/admin/restaurants/R001",
                headers={"Authorization": f"Bearer {cust_tok}"},
                json={"is_open": False},
            )
            assert toggle.status_code == 403

        # DB SECURITY DEFINER admin functions must independently reject non-admins
        pool = get_pool()
        async with pool.acquire() as conn:
            with pytest.raises(asyncpg.PostgresError, match="admin_required"):
                await conn.fetchrow("SELECT * FROM admin_overview($1)", cust_id)

        # Logout / revoke must immediately invalidate the Bearer token
        await revoke_bearer_token(cust_tok)
        assert await resolve_bearer_token(cust_tok) is None
    finally:
        await close_db_pool()
