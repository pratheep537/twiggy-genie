"""Unit & live Neon tests for Multi-Guest CSP Solver and Shareable Group Orders."""

from __future__ import annotations

import asyncio

import pytest
from httpx import ASGITransport, AsyncClient

from app.auth import create_user_with_token
from app.config import get_settings
from app.db import close_db_pool, init_db_pool
from app.group_solver import solve_group_order_from_snapshot
from app.guardrails import check_dish_safety
from app.main import app
from app.mcp_server import mcp


def test_csp_solver_elimination_speed_and_safety() -> None:
    rest_map = {}
    dishes_by_rest = {}
    # 20 Bengaluru restaurants (2 closed, 5 unsafe, 5 over budget, 8 feasible)
    for i in range(1, 21):
        rid = f"R{i:03d}"
        is_open = i > 2
        rest_map[rid] = {
            "id": rid,
            "name": f"Kitchen {i}",
            "city": "Bengaluru",
            "cuisine": "South Indian",
            "lat": 12.9716 + i * 0.002,
            "lng": 77.5946 + i * 0.002,
            "rating": 3.8 + (i % 5) * 0.25,
            "open_hours": "09:00-23:00",
            "is_open": is_open,
            "price_band": 2,
        }
        if 3 <= i <= 7:
            # Unsafe for Jain + peanut/dairy
            dishes_by_rest[rid] = [
                {
                    "id": f"D{i}01",
                    "restaurant_id": rid,
                    "name": "Peanut Paneer",
                    "veg_type": "veg",
                    "jain_friendly": False,
                    "spice_level": 2,
                    "allergens": ["peanut", "dairy"],
                    "price_rupees": 200,
                    "prep_minutes": 15,
                    "rating": 4.4,
                    "_name_low": "peanut paneer",
                }
            ]
        elif 8 <= i <= 12:
            # Over shared budget ₹900 (min 3 * 380 = 1140)
            dishes_by_rest[rid] = [
                {
                    "id": f"D{i}01",
                    "restaurant_id": rid,
                    "name": "Idli Platter",
                    "veg_type": "veg",
                    "jain_friendly": True,
                    "spice_level": 1,
                    "allergens": [],
                    "price_rupees": 380,
                    "prep_minutes": 12,
                    "rating": 4.6,
                    "_name_low": "idli platter",
                }
            ]
        else:
            dishes_by_rest[rid] = [
                {
                    "id": f"D{i}01",
                    "restaurant_id": rid,
                    "name": "Jain Millet Bowl",
                    "veg_type": "veg",
                    "jain_friendly": True,
                    "spice_level": 1,
                    "allergens": [],
                    "price_rupees": 180 + (i % 3) * 30,
                    "prep_minutes": 10 + (i % 4) * 4,
                    "rating": 4.1 + (i % 4) * 0.2,
                    "_name_low": "jain millet bowl",
                },
                {
                    "id": f"D{i}02",
                    "restaurant_id": rid,
                    "name": "Chole Rice",
                    "veg_type": "veg",
                    "jain_friendly": False,
                    "spice_level": 2,
                    "allergens": [],
                    "price_rupees": 220,
                    "prep_minutes": 14,
                    "rating": 4.5,
                    "_name_low": "chole rice",
                },
            ]

    guests = [
        {"name": "Jain Host", "diet": "jain", "allergens": []},
        {"name": "Sam", "diet": "veg", "allergens": ["peanut"]},
        {"name": "Priya", "diet": "veg", "allergens": ["dairy"]},
    ]
    res = solve_group_order_from_snapshot(
        rest_map,
        dishes_by_rest,
        city="Bengaluru",
        guests=guests,
        total_budget_rupees=900,
    )
    assert res["solver_ms"] < 50.0
    stats = res["elimination_stats"]
    assert stats["total_in_city"] == 20
    assert stats["eliminated_closed"] == 2
    assert stats["eliminated_no_safe_combo"] == 5
    assert stats["eliminated_over_budget"] == 5
    assert stats["feasible_restaurants"] == 8
    assert len(res["plans"]) >= 1

    for plan in res["plans"]:
        assert plan["total_rupees"] <= 900
        assert len(plan["assignments"]) == 3
        for g, a in zip(guests, plan["assignments"], strict=True):
            dish = next(
                d
                for d in dishes_by_rest[plan["restaurant"]["restaurant_id"]]
                if d["id"] == a["dish_id"]
            )
            assert (
                check_dish_safety(
                    user_diet=g["diet"],
                    user_allergens=g["allergens"],
                    dish_id=dish["id"],
                    dish_name=dish["name"],
                    dish_veg_type=dish["veg_type"],
                    dish_jain_friendly=dish["jain_friendly"],
                    dish_allergens=dish["allergens"],
                    restaurant_id=plan["restaurant"]["restaurant_id"],
                    restaurant_name=plan["restaurant"]["name"],
                    restaurant_is_open=True,
                )
                is None
            )


def test_mcp_exposes_solve_group_order_tool() -> None:
    tools = asyncio.run(mcp.list_tools())
    names = {t.name for t in tools}
    assert "solve_group_order" in names
    assert len(names) >= 12


@pytest.mark.asyncio
async def test_live_neon_group_order_safety_and_host_checkout() -> None:
    app_url = get_settings().database_app_url
    if not app_url or "twiggy_app:pass@host" in app_url:
        pytest.skip("DATABASE_APP_URL not configured in this environment")

    await init_db_pool()
    try:
        _, host_tok = await create_user_with_token(
            email=None,
            password=None,
            address="Host BLR",
            city="Bengaluru",
            diet="veg",
            allergens=["peanut"],
            budget_rupees=1200,
            is_eval=True,
        )
        _, friend_tok = await create_user_with_token(
            email=None,
            password=None,
            address="Friend BLR",
            city="Bengaluru",
            diet="veg",
            allergens=[],
            budget_rupees=500,
            is_eval=True,
        )
        host_h = {"Authorization": f"Bearer {host_tok}"}
        friend_h = {"Authorization": f"Bearer {friend_tok}"}

        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            # Create group locked to open Bengaluru restaurant R001
            cr = await client.post(
                "/api/groups",
                headers=host_h,
                json={"restaurant_id": "R001", "title": "Pytest Group", "city": "Bengaluru"},
            )
            assert cr.status_code == 201, cr.text
            code = cr.json()["code"]

            # Unsafe guest dish blocked (D0010 contains peanut)
            bad = await client.post(
                f"/api/groups/{code}/items",
                headers=friend_h,
                json={
                    "guest_name": "Sam",
                    "guest_diet": "veg",
                    "guest_allergens": ["peanut"],
                    "dish_id": "D0010",
                    "quantity": 1,
                },
            )
            assert bad.status_code == 422
            assert bad.json()["detail"]["code"] == "ALLERGEN_VIOLATION"

            # Safe guest dish accepted (D0001 Mysore Masala Dosa)
            good = await client.post(
                f"/api/groups/{code}/items",
                headers=friend_h,
                json={
                    "guest_name": "Sam",
                    "guest_diet": "veg",
                    "guest_allergens": ["peanut"],
                    "dish_id": "D0001",
                    "quantity": 1,
                },
            )
            assert good.status_code == 201, good.text
            assert good.json()["item_count"] == 1

            # Non-host cannot trigger checkout-to-cart
            unauth_co = await client.post(
                f"/api/groups/{code}/checkout-to-cart",
                headers=friend_h,
            )
            assert unauth_co.status_code == 403

            # Host checkout-to-cart loads items & returns preview + safety_proof
            ok_co = await client.post(
                f"/api/groups/{code}/checkout-to-cart",
                headers=host_h,
            )
            assert ok_co.status_code == 200, ok_co.text
            payload = ok_co.json()
            assert payload["preview"]["confirmation_id"]
            assert payload["preview"]["safety_proof"]["certificate_id"]
    finally:
        await close_db_pool()
