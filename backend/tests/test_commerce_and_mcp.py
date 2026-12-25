from __future__ import annotations

from datetime import UTC, datetime, timedelta

import pytest
from httpx import ASGITransport, AsyncClient

from app.auth import create_user_with_token, resolve_bearer_token
from app.commerce import (
    CommerceError,
    add_to_cart,
    cancel_order,
    compute_cart_hash,
    compute_order_status,
    place_order,
    preview_order,
    track_order,
    update_cart_item,
)
from app.config import get_settings
from app.db import close_db_pool, init_db_pool
from app.guardrails import GuardrailViolation
from app.main import app
from app.mcp_server import mcp
from app.retrieval import extract_food_keywords, get_restaurant_menu, search_restaurants_and_dishes


def test_cart_hash_is_order_independent_and_tamper_sensitive() -> None:
    items_a = [
        {"dish_id": "D0002", "quantity": 1, "unit_price_rupees": 200},
        {"dish_id": "D0001", "quantity": 2, "unit_price_rupees": 150},
    ]
    items_b = list(reversed(items_a))
    h1 = compute_cart_hash("R001", items_a, 500)
    h2 = compute_cart_hash("R001", items_b, 500)
    h_tampered = compute_cart_hash(
        "R001",
        [
            {"dish_id": "D0002", "quantity": 2, "unit_price_rupees": 200},
            {"dish_id": "D0001", "quantity": 2, "unit_price_rupees": 150},
        ],
        700,
    )
    assert h1 == h2
    assert h1 != h_tampered


def test_order_lifecycle_simulator_stages() -> None:
    t0 = datetime(2026, 12, 25, 12, 0, 0, tzinfo=UTC)
    assert compute_order_status(t0, None, t0 + timedelta(seconds=10))[:2] == ("PLACED", True)
    assert compute_order_status(t0, None, t0 + timedelta(seconds=90))[:2] == ("ACCEPTED", True)
    assert compute_order_status(t0, None, t0 + timedelta(seconds=150))[:2] == ("PREPARING", False)
    assert compute_order_status(t0, None, t0 + timedelta(seconds=300))[:2] == (
        "OUT_FOR_DELIVERY",
        False,
    )
    assert compute_order_status(t0, None, t0 + timedelta(seconds=400))[:2] == ("DELIVERED", False)
    assert compute_order_status(t0, t0 + timedelta(seconds=20), t0 + timedelta(seconds=50))[:2] == (
        "CANCELLED",
        False,
    )


def test_extract_food_keywords_strips_filler() -> None:
    kw = extract_food_keywords(
        "order something spicy paneer biryani under 300 in 30 minutes without peanuts"
    )
    assert "paneer" in kw.lower()
    assert "biryani" in kw.lower()
    assert "order" not in kw.lower()
    assert "300" not in kw.lower()


async def test_mcp_exposes_all_required_tools() -> None:
    tools = await mcp.list_tools()
    names = {t.name for t in tools}
    required = {
        "search_restaurants",
        "get_menu",
        "add_to_cart",
        "view_cart",
        "preview_order",
        "place_order",
        "track_order",
        "cancel_order",
    }
    assert required.issubset(names)


async def test_live_commerce_guardrails_and_confirmation_flow() -> None:
    """End-to-end DB test verifying guardrails, cart_hash, >?2000 gate, and cross-user isolation."""
    app_url = get_settings().database_app_url
    if not app_url or "twiggy_app:pass@host" in app_url:
        pytest.skip("DATABASE_APP_URL not configured in this environment")

    await init_db_pool(app_url)
    try:
        _, tok_veg = await create_user_with_token(
            email=None,
            password=None,
            address="MG Road, Bengaluru",
            city="Bengaluru",
            diet="veg",
            allergens=["peanut"],
            budget_rupees=400,
            is_eval=True,
        )
        _, tok_other = await create_user_with_token(
            email=None,
            password=None,
            address="Bandra, Mumbai",
            city="Mumbai",
            diet="nonveg",
            allergens=[],
            budget_rupees=1000,
            is_eval=True,
        )
        user_veg = await resolve_bearer_token(tok_veg)
        user_other = await resolve_bearer_token(tok_other)
        assert user_veg is not None and user_other is not None

        # 1. Search omits untrusted description_raw (prompt-injection protection)
        res = await search_restaurants_and_dishes(user_veg, max_price=400, limit=5)
        assert res["count"] > 0
        for r in res["restaurants"]:
            assert "description" not in r
            assert "description_raw" not in r

        # 2. Menu lookup on R001 succeeds & blocks non-veg dish D0002 for veg user
        menu = await get_restaurant_menu(user_veg, "R001")
        assert menu is not None and menu["dish_count"] == 25
        with pytest.raises(GuardrailViolation) as diet_exc:
            await add_to_cart(user_veg, "D0002", 1)
        assert diet_exc.value.code == "DIET_VIOLATION"

        # 3. Safe veg dish D0001 adds cleanly -> preview -> modify cart -> old id rejected
        cart = await add_to_cart(user_veg, "D0001", 1)
        assert cart["total_rupees"] == 343
        prev1 = await preview_order(user_veg)
        await update_cart_item(user_veg, "D0001", 2)
        with pytest.raises(CommerceError) as stale_exc:
            await place_order(user_veg, prev1["confirmation_id"])
        assert stale_exc.value.code == "CART_MODIFIED_AFTER_PREVIEW"

        # 4. High-value > ?2,000 gate requires explicit high_value_confirmed=True
        await update_cart_item(user_veg, "D0001", 7)  # 7 * 343 = ?2,401
        prev_hv = await preview_order(user_veg)
        assert prev_hv["requires_high_value_confirm"] is True
        with pytest.raises(CommerceError) as hv_exc:
            await place_order(user_veg, prev_hv["confirmation_id"], high_value_confirmed=False)
        assert hv_exc.value.code == "HIGH_VALUE_CONFIRMATION_REQUIRED"

        # 5. Confirming places order; reusing confirmation_id fails; other user cannot track
        order = await place_order(user_veg, prev_hv["confirmation_id"], high_value_confirmed=True)
        assert order["status"] == "PLACED"
        with pytest.raises(CommerceError) as reuse_exc:
            await place_order(user_veg, prev_hv["confirmation_id"], high_value_confirmed=True)
        assert reuse_exc.value.code in ("EMPTY_CART", "CONFIRMATION_ALREADY_USED")

        with pytest.raises(CommerceError) as iso_exc:
            await track_order(user_other, order["order_id"])
        assert iso_exc.value.code == "ORDER_NOT_FOUND"

        # 6. Cancel works within PLACED window
        cancelled = await cancel_order(user_veg, order["order_id"])
        assert cancelled["status"] == "CANCELLED"

        # 7. REST /api/eval/token & /health check via ASGI client
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            h = await client.get("/health")
            assert h.status_code == 200 and h.json()["dishes"] == 3000
            ev = await client.post(
                "/api/eval/token",
                json={"diet": "jain", "allergens": ["peanut"], "city": "Mumbai", "budget": 500},
            )
            assert ev.status_code == 200 and ev.json()["token"].startswith("twg_")
    finally:
        await close_db_pool()
