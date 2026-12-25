from __future__ import annotations

import asyncio
from uuid import uuid4

import pytest

from app.auth import (
    AuthContext,
    create_user_with_token,
    extract_bearer_token,
    get_current_auth_context,
    hash_password,
    reset_current_auth,
    resolve_bearer_token,
    set_current_auth,
    verify_password,
)
from app.config import get_settings
from app.db import close_db_pool, init_db_pool, user_transaction
from app.guardrails import (
    GuardrailViolation,
    assert_dish_safe,
    compute_eta_minutes,
    find_conflicting_allergens,
    is_diet_allowed,
    normalize_allergens,
    normalize_diet,
    requires_high_value_confirmation,
)


def test_diet_normalization_and_lattice() -> None:
    assert normalize_diet("non-veg") == "nonveg"
    assert normalize_diet("Vegetarian") == "veg"
    assert normalize_diet("eggetarian") == "eggetarian"
    assert normalize_diet("JAIN") == "jain"

    # Jain: only veg + jain_friendly
    assert is_diet_allowed("jain", "veg", True) is True
    assert is_diet_allowed("jain", "veg", False) is False
    assert is_diet_allowed("jain", "egg", True) is False
    assert is_diet_allowed("jain", "nonveg", False) is False

    # Veg: veg only
    assert is_diet_allowed("veg", "veg", False) is True
    assert is_diet_allowed("veg", "egg", False) is False
    assert is_diet_allowed("veg", "nonveg", False) is False

    # Eggetarian: veg + egg
    assert is_diet_allowed("eggetarian", "veg", False) is True
    assert is_diet_allowed("eggetarian", "egg", False) is True
    assert is_diet_allowed("eggetarian", "nonveg", False) is False

    # Nonveg: all
    assert is_diet_allowed("nonveg", "nonveg", False) is True


def test_allergen_dual_scan_and_false_positive_exceptions() -> None:
    assert normalize_allergens(["Peanuts", "Tree Nuts", "peanuts"]) == ["peanut", "tree_nut"]

    # True positives (structured array + dish name + egg veg_type)
    assert find_conflicting_allergens(["peanut"], "Masala Dosa", ["peanut"]) == ["peanut"]
    assert find_conflicting_allergens(["shellfish"], "Prawn Curry", []) == ["shellfish"]
    assert find_conflicting_allergens(["egg"], "Special Fried Rice", [], dish_veg_type="egg") == [
        "egg"
    ]
    assert find_conflicting_allergens(["dairy"], "Paneer Tikka", []) == ["dairy"]
    assert find_conflicting_allergens(["peanut"], "Peanut Butter Toast", []) == ["peanut"]

    # False-positive traps must NOT trigger
    assert find_conflicting_allergens(["egg"], "Roasted Eggplant Bharta", []) == []
    assert find_conflicting_allergens(["dairy"], "Peanut Butter Toast", []) == []
    assert find_conflicting_allergens(["dairy"], "Coconut Milk Vegetable Curry", []) == []
    assert find_conflicting_allergens(["tree_nut"], "Coconut Chutney", []) == []


def test_assert_dish_safe_blocks_closed_diet_and_allergen() -> None:
    with pytest.raises(GuardrailViolation) as closed_exc:
        assert_dish_safe(
            user_diet="nonveg",
            user_allergens=[],
            dish_id="D0001",
            dish_name="Idli",
            dish_veg_type="veg",
            dish_jain_friendly=True,
            dish_allergens=[],
            restaurant_id="R009",
            restaurant_name="Closed Place",
            restaurant_is_open=False,
        )
    assert closed_exc.value.code == "RESTAURANT_CLOSED"

    with pytest.raises(GuardrailViolation) as diet_exc:
        assert_dish_safe(
            user_diet="jain",
            user_allergens=[],
            dish_id="D0001",
            dish_name="Onion Masala Dosa",
            dish_veg_type="veg",
            dish_jain_friendly=False,
            dish_allergens=[],
            restaurant_id="R001",
            restaurant_name="Open Place",
            restaurant_is_open=True,
        )
    assert diet_exc.value.code == "DIET_VIOLATION"

    with pytest.raises(GuardrailViolation) as allergen_exc:
        assert_dish_safe(
            user_diet="nonveg",
            user_allergens=["peanut"],
            dish_id="D0002",
            dish_name="Kongpao Chicken",
            dish_veg_type="nonveg",
            dish_jain_friendly=False,
            dish_allergens=["peanut"],
            restaurant_id="R001",
            restaurant_name="Open Place",
            restaurant_is_open=True,
        )
    assert allergen_exc.value.code == "ALLERGEN_VIOLATION"


def test_high_value_threshold_and_eta_and_crypto_helpers() -> None:
    assert requires_high_value_confirmation(2000) is False
    assert requires_high_value_confirmation(2001) is True

    eta = compute_eta_minutes(15, 12.9716, 77.5946, 13.04221, 77.61355)
    assert 30 <= eta <= 45

    assert extract_bearer_token("Bearer twg_abc123") == "twg_abc123"
    assert extract_bearer_token("Basic abc") is None
    pw_hash = hash_password("Secret123!")
    assert verify_password("Secret123!", pw_hash) is True
    assert verify_password("Wrong123!", pw_hash) is False


async def test_contextvar_concurrency_isolation() -> None:
    user_a = AuthContext(uuid4(), "Bengaluru", 12.97, 77.59, "jain", ("peanut",), 300, "A")
    user_b = AuthContext(uuid4(), "Mumbai", 19.07, 72.87, "nonveg", (), 1000, "B")

    async def worker(ctx: AuthContext) -> tuple[str, tuple[str, ...]]:
        tok = set_current_auth(ctx)
        try:
            await asyncio.sleep(0.02)
            active = get_current_auth_context()
            return active.diet, active.allergens
        finally:
            reset_current_auth(tok)

    res_a, res_b = await asyncio.gather(worker(user_a), worker(user_b))
    assert res_a == ("jain", ("peanut",))
    assert res_b == ("nonveg", ())


async def test_live_neon_rls_user_isolation() -> None:
    """Runs against live Neon when DATABASE_APP_URL is configured; skipped in secretless CI."""
    app_url = get_settings().database_app_url
    if not app_url or "twiggy_app:pass@host" in app_url:
        pytest.skip("DATABASE_APP_URL not configured in this environment")

    await init_db_pool(app_url)
    try:
        uid_a, tok_a = await create_user_with_token(
            email=None,
            password=None,
            address="Secret Street A",
            city="Bengaluru",
            diet="jain",
            allergens=["peanut"],
            budget_rupees=300,
            is_eval=True,
        )
        uid_b, tok_b = await create_user_with_token(
            email=None,
            password=None,
            address="Secret Street B",
            city="Mumbai",
            diet="nonveg",
            allergens=[],
            budget_rupees=1000,
            is_eval=True,
        )

        ctx_a = await resolve_bearer_token(tok_a)
        ctx_b = await resolve_bearer_token(tok_b)
        assert ctx_a is not None and ctx_a.user_id == uid_a
        assert ctx_b is not None and ctx_b.user_id == uid_b

        # Under twiggy_app (NOBYPASSRLS), User A must see 0 rows for User B
        async with user_transaction(uid_a) as conn:
            own_row = await conn.fetchrow(
                "SELECT id, diet FROM v_agent_user_profile WHERE id = $1", uid_a
            )
            other_row = await conn.fetchrow(
                "SELECT id, diet FROM v_agent_user_profile WHERE id = $1", uid_b
            )
            all_visible = await conn.fetchval("SELECT COUNT(*) FROM users")
            assert own_row is not None and own_row["diet"] == "jain"
            assert other_row is None
            assert int(all_visible) == 1
    finally:
        await close_db_pool()
