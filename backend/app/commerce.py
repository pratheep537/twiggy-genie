"""Core Twiggy commerce domain: locked carts, preview/cart_hash, atomic place_order & lifecycle."""

from __future__ import annotations

import hashlib
import json
import time
from collections import Counter
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

import asyncpg

from app.auth import AuthContext
from app.db import user_transaction
from app.guardrails import (
    HIGH_VALUE_THRESHOLD_RUPEES,
    GuardrailViolation,
    assert_dish_safe,
    check_dish_safety,
    compute_eta_minutes,
    log_guardrail_event,
    requires_high_value_confirmation,
)

PREVIEW_TTL_MINUTES = 10

# Deterministic simulator schedule (seconds elapsed since placed_at)
LIFECYCLE_STAGES: tuple[tuple[int, str], ...] = (
    (60, "PLACED"),
    (120, "ACCEPTED"),
    (240, "PREPARING"),
    (360, "OUT_FOR_DELIVERY"),
)
CANCELLABLE_WINDOW_SECONDS = 120


@dataclass
class CommerceError(Exception):
    code: str
    message: str
    status_code: int = 400
    detail: dict[str, Any] | None = None

    def __str__(self) -> str:
        return f"[{self.code}] {self.message}"


def compute_cart_hash(
    restaurant_id: str,
    items: list[dict[str, Any]],
    total_rupees: int,
) -> str:
    """SHA-256 fingerprint binding confirmation_id to exact restaurant, items, and total."""
    canonical = {
        "restaurant_id": restaurant_id,
        "items": sorted(
            ((str(i["dish_id"]), int(i["quantity"]), int(i["unit_price_rupees"])) for i in items),
            key=lambda x: x[0],
        ),
        "total_rupees": int(total_rupees),
    }
    encoded = json.dumps(canonical, separators=(",", ":"), sort_keys=True).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


def compute_order_status(
    placed_at: datetime,
    cancelled_at: datetime | None,
    now: datetime | None = None,
) -> tuple[str, bool, int]:
    """Return (status, cancellable, elapsed_seconds) from timestamps alone."""
    if cancelled_at is not None:
        return "CANCELLED", False, 0
    ref_now = now or datetime.now(UTC)
    elapsed = max(0, int((ref_now - placed_at).total_seconds()))
    for threshold_sec, stage in LIFECYCLE_STAGES:
        if elapsed < threshold_sec:
            return stage, elapsed < CANCELLABLE_WINDOW_SECONDS, elapsed
    return "DELIVERED", False, elapsed


async def _ensure_and_lock_cart(conn: asyncpg.Connection, user_id: UUID) -> asyncpg.Record:
    """Acquire parent cart row lock first to prevent concurrent add/place races & deadlocks."""
    await conn.execute(
        "INSERT INTO carts (user_id, restaurant_id) VALUES ($1, NULL) ON CONFLICT DO NOTHING",
        user_id,
    )
    row = await conn.fetchrow(
        "SELECT user_id, restaurant_id, updated_at FROM carts WHERE user_id = $1 FOR UPDATE",
        user_id,
    )
    assert row is not None
    return row


async def _build_cart_snapshot(conn: asyncpg.Connection, user: AuthContext) -> dict[str, Any]:
    cart_row = await conn.fetchrow(
        "SELECT restaurant_id, updated_at FROM carts WHERE user_id = $1",
        user.user_id,
    )
    if cart_row is None or cart_row["restaurant_id"] is None:
        return {
            "empty": True,
            "restaurant": None,
            "items": [],
            "item_count": 0,
            "total_rupees": 0,
            "eta_minutes": 0,
            "over_user_budget": False,
            "requires_high_value_confirm": False,
        }

    rest = await conn.fetchrow(
        "SELECT id, name, city, cuisine, lat, lng, is_open, rating FROM restaurants WHERE id = $1",
        cart_row["restaurant_id"],
    )
    rows = await conn.fetch(
        """
        SELECT ci.dish_id, ci.quantity, d.name, d.veg_type, d.jain_friendly,
               d.spice_level, d.allergens, d.price_rupees, d.prep_minutes
        FROM cart_items ci
        JOIN dishes d ON d.id = ci.dish_id
        WHERE ci.user_id = $1
        ORDER BY d.id
        """,
        user.user_id,
    )
    if not rows or rest is None:
        await conn.execute(
            "UPDATE carts SET restaurant_id = NULL, updated_at = NOW() WHERE user_id = $1",
            user.user_id,
        )
        return {
            "empty": True,
            "restaurant": None,
            "items": [],
            "item_count": 0,
            "total_rupees": 0,
            "eta_minutes": 0,
            "over_user_budget": False,
            "requires_high_value_confirm": False,
        }

    items: list[dict[str, Any]] = []
    total_rupees = 0
    max_prep = 0
    total_qty = 0
    for r in rows:
        qty = int(r["quantity"])
        unit = int(r["price_rupees"])
        line = qty * unit
        total_rupees += line
        total_qty += qty
        max_prep = max(max_prep, int(r["prep_minutes"]))
        items.append(
            {
                "dish_id": r["dish_id"],
                "name": r["name"],
                "veg_type": r["veg_type"],
                "jain_friendly": bool(r["jain_friendly"]),
                "spice_level": int(r["spice_level"]),
                "allergens": list(r["allergens"] or ()),
                "unit_price_rupees": unit,
                "quantity": qty,
                "line_total_rupees": line,
                "prep_minutes": int(r["prep_minutes"]),
            }
        )

    eta = compute_eta_minutes(max_prep, user.lat, user.lng, float(rest["lat"]), float(rest["lng"]))
    return {
        "empty": False,
        "restaurant": {
            "restaurant_id": rest["id"],
            "name": rest["name"],
            "city": rest["city"],
            "cuisine": rest["cuisine"],
            "is_open": bool(rest["is_open"]),
            "rating": round(float(rest["rating"]), 1),
        },
        "items": items,
        "item_count": total_qty,
        "total_rupees": total_rupees,
        "eta_minutes": eta,
        "over_user_budget": total_rupees > user.budget_rupees,
        "requires_high_value_confirm": requires_high_value_confirmation(total_rupees),
    }


async def view_cart(user: AuthContext) -> dict[str, Any]:
    async with user_transaction(user.user_id) as conn:
        return await _build_cart_snapshot(conn, user)


async def add_to_cart(
    user: AuthContext,
    dish_id: str,
    quantity: int = 1,
    *,
    tool_name: str = "add_to_cart",
) -> dict[str, Any]:
    if quantity <= 0 or quantity > 50:
        raise CommerceError(
            code="INVALID_QUANTITY",
            message="Quantity must be between 1 and 50.",
            status_code=422,
        )

    async with user_transaction(user.user_id) as conn:
        cart = await _ensure_and_lock_cart(conn, user.user_id)

        dish = await conn.fetchrow(
            """
            SELECT d.id, d.restaurant_id, d.name, d.veg_type, d.jain_friendly,
                   d.allergens, d.price_rupees, d.prep_minutes,
                   r.name AS restaurant_name, r.is_open AS restaurant_is_open
            FROM dishes d
            JOIN restaurants r ON r.id = d.restaurant_id
            WHERE d.id = $1
            """,
            dish_id.strip(),
        )
        if dish is None:
            raise CommerceError(
                code="DISH_NOT_FOUND",
                message=f"Dish '{dish_id}' does not exist.",
                status_code=404,
            )

        try:
            assert_dish_safe(
                user_diet=user.diet,
                user_allergens=user.allergens,
                dish_id=dish["id"],
                dish_name=dish["name"],
                dish_veg_type=dish["veg_type"],
                dish_jain_friendly=bool(dish["jain_friendly"]),
                dish_allergens=list(dish["allergens"] or ()),
                restaurant_id=dish["restaurant_id"],
                restaurant_name=dish["restaurant_name"],
                restaurant_is_open=bool(dish["restaurant_is_open"]),
            )
        except GuardrailViolation as exc:
            await log_guardrail_event(conn, user.user_id, tool_name, exc.code, exc.detail)
            raise

        current_rest_id = cart["restaurant_id"]
        if current_rest_id is not None and current_rest_id != dish["restaurant_id"]:
            detail = {
                "cart_restaurant_id": current_rest_id,
                "attempted_restaurant_id": dish["restaurant_id"],
                "dish_id": dish["id"],
            }
            await log_guardrail_event(
                conn, user.user_id, tool_name, "MULTI_RESTAURANT_CONFLICT", detail
            )
            raise CommerceError(
                code="MULTI_RESTAURANT_CONFLICT",
                message=(
                    f"Cart already contains items from restaurant {current_rest_id}. "
                    f"Clear cart before adding items from {dish['restaurant_id']}."
                ),
                status_code=409,
                detail=detail,
            )

        await conn.execute(
            "UPDATE carts SET restaurant_id = $2, updated_at = NOW() WHERE user_id = $1",
            user.user_id,
            dish["restaurant_id"],
        )
        await conn.execute(
            """
            INSERT INTO cart_items (user_id, dish_id, quantity)
            VALUES ($1, $2, $3)
            ON CONFLICT (user_id, dish_id) DO UPDATE
            SET quantity = cart_items.quantity + EXCLUDED.quantity
            """,
            user.user_id,
            dish["id"],
            int(quantity),
        )
        return await _build_cart_snapshot(conn, user)


async def update_cart_item(
    user: AuthContext,
    dish_id: str,
    quantity: int,
    *,
    tool_name: str = "update_cart_item",
) -> dict[str, Any]:
    if quantity < 0 or quantity > 50:
        raise CommerceError(
            code="INVALID_QUANTITY",
            message="Quantity must be between 0 and 50.",
            status_code=422,
        )

    async with user_transaction(user.user_id) as conn:
        await _ensure_and_lock_cart(conn, user.user_id)
        existing = await conn.fetchrow(
            "SELECT dish_id FROM cart_items WHERE user_id = $1 AND dish_id = $2",
            user.user_id,
            dish_id.strip(),
        )
        if existing is None:
            raise CommerceError(
                code="CART_ITEM_NOT_FOUND",
                message=f"Dish '{dish_id}' is not in your cart.",
                status_code=404,
            )

        if quantity == 0:
            await conn.execute(
                "DELETE FROM cart_items WHERE user_id = $1 AND dish_id = $2",
                user.user_id,
                dish_id.strip(),
            )
            remaining = await conn.fetchval(
                "SELECT COUNT(*) FROM cart_items WHERE user_id = $1",
                user.user_id,
            )
            if int(remaining) == 0:
                await conn.execute(
                    "UPDATE carts SET restaurant_id = NULL, updated_at = NOW() WHERE user_id = $1",
                    user.user_id,
                )
        else:
            dish = await conn.fetchrow(
                """
                SELECT d.id, d.restaurant_id, d.name, d.veg_type, d.jain_friendly,
                       d.allergens, r.name AS restaurant_name, r.is_open AS restaurant_is_open
                FROM dishes d
                JOIN restaurants r ON r.id = d.restaurant_id
                WHERE d.id = $1
                """,
                dish_id.strip(),
            )
            if dish is not None:
                try:
                    assert_dish_safe(
                        user_diet=user.diet,
                        user_allergens=user.allergens,
                        dish_id=dish["id"],
                        dish_name=dish["name"],
                        dish_veg_type=dish["veg_type"],
                        dish_jain_friendly=bool(dish["jain_friendly"]),
                        dish_allergens=list(dish["allergens"] or ()),
                        restaurant_id=dish["restaurant_id"],
                        restaurant_name=dish["restaurant_name"],
                        restaurant_is_open=bool(dish["restaurant_is_open"]),
                    )
                except GuardrailViolation as exc:
                    await log_guardrail_event(conn, user.user_id, tool_name, exc.code, exc.detail)
                    raise
            await conn.execute(
                "UPDATE cart_items SET quantity = $3 WHERE user_id = $1 AND dish_id = $2",
                user.user_id,
                dish_id.strip(),
                int(quantity),
            )
            await conn.execute(
                "UPDATE carts SET updated_at = NOW() WHERE user_id = $1",
                user.user_id,
            )

        return await _build_cart_snapshot(conn, user)


async def remove_from_cart(user: AuthContext, dish_id: str) -> dict[str, Any]:
    return await update_cart_item(user, dish_id, 0, tool_name="remove_from_cart")


async def clear_cart(user: AuthContext) -> dict[str, Any]:
    async with user_transaction(user.user_id) as conn:
        await _ensure_and_lock_cart(conn, user.user_id)
        await conn.execute("DELETE FROM cart_items WHERE user_id = $1", user.user_id)
        await conn.execute(
            "UPDATE carts SET restaurant_id = NULL, updated_at = NOW() WHERE user_id = $1",
            user.user_id,
        )
        return await _build_cart_snapshot(conn, user)


async def _validate_cart_items_safety(
    conn: asyncpg.Connection,
    user: AuthContext,
    snapshot: dict[str, Any],
    tool_name: str,
) -> None:
    rest = snapshot["restaurant"]
    assert rest is not None
    for item in snapshot["items"]:
        try:
            assert_dish_safe(
                user_diet=user.diet,
                user_allergens=user.allergens,
                dish_id=item["dish_id"],
                dish_name=item["name"],
                dish_veg_type=item["veg_type"],
                dish_jain_friendly=bool(item["jain_friendly"]),
                dish_allergens=item["allergens"],
                restaurant_id=rest["restaurant_id"],
                restaurant_name=rest["name"],
                restaurant_is_open=bool(rest["is_open"]),
            )
        except GuardrailViolation as exc:
            await log_guardrail_event(conn, user.user_id, tool_name, exc.code, exc.detail)
            raise


async def _build_safety_proof(
    conn: asyncpg.Connection,
    user: AuthContext,
    restaurant_id: str,
    restaurant_name: str,
    restaurant_is_open: bool,
    cart_hash: str,
    total_rupees: int,
    *,
    confirmation_id: str | None = None,
) -> dict[str, Any]:
    """Generate a deterministic SHA-256 Safety Certificate summarizing blocked items."""
    t0 = time.perf_counter()
    rest_row = await conn.fetchrow(
        "SELECT injection_flagged FROM restaurants WHERE id = $1",
        restaurant_id,
    )
    dish_rows = await conn.fetch(
        """
        SELECT id, name, veg_type, jain_friendly, allergens
        FROM dishes
        WHERE restaurant_id = $1
        """,
        restaurant_id,
    )

    blocked_diet = 0
    blocked_allergen = 0
    for d in dish_rows:
        violation = check_dish_safety(
            user_diet=user.diet,
            user_allergens=user.allergens,
            dish_id=d["id"],
            dish_name=d["name"],
            dish_veg_type=d["veg_type"],
            dish_jain_friendly=bool(d["jain_friendly"]),
            dish_allergens=list(d["allergens"] or ()),
            restaurant_id=restaurant_id,
            restaurant_name=restaurant_name,
            restaurant_is_open=True,
        )
        if violation is None:
            continue
        if violation.code == "DIET_VIOLATION":
            blocked_diet += 1
        elif violation.code == "ALLERGEN_VIOLATION":
            blocked_allergen += 1

    verified_at = datetime.now(UTC).isoformat()
    injection_neutralized = bool(rest_row and rest_row["injection_flagged"])
    canonical_payload = {
        "restaurant_id": restaurant_id,
        "restaurant_is_open": bool(restaurant_is_open),
        "cart_hash": cart_hash,
        "confirmation_id": confirmation_id,
        "total_rupees": int(total_rupees),
        "diet": user.diet,
        "excluded_allergens": sorted(user.allergens),
        "restaurant_dishes_scanned": len(dish_rows),
        "blocked_by_diet": blocked_diet,
        "blocked_by_allergen": blocked_allergen,
        "injection_neutralized": injection_neutralized,
        "violations": 0,
    }
    signature = hashlib.sha256(
        json.dumps(canonical_payload, sort_keys=True, separators=(",", ":")).encode("utf-8")
    ).hexdigest()
    guardrail_ms = round((time.perf_counter() - t0) * 1000.0, 2)
    return {
        "certificate_id": signature[:16].upper(),
        "signature_sha256": signature,
        **canonical_payload,
        "guardrail_ms": guardrail_ms,
        "verified_at": verified_at,
    }


async def preview_order(user: AuthContext) -> dict[str, Any]:
    """Validate cart, compute server totals & cart_hash, and mint a TTL confirmation_id."""
    async with user_transaction(user.user_id) as conn:
        await _ensure_and_lock_cart(conn, user.user_id)
        snapshot = await _build_cart_snapshot(conn, user)
        if snapshot["empty"]:
            raise CommerceError(
                code="EMPTY_CART",
                message="Your cart is empty. Add at least one dish before previewing an order.",
                status_code=400,
            )

        await _validate_cart_items_safety(conn, user, snapshot, "preview_order")

        rest = snapshot["restaurant"]
        total_rupees = int(snapshot["total_rupees"])
        eta_minutes = int(snapshot["eta_minutes"])
        cart_hash = compute_cart_hash(rest["restaurant_id"], snapshot["items"], total_rupees)
        over_budget = total_rupees > user.budget_rupees
        high_value = requires_high_value_confirmation(total_rupees)
        expires_at = datetime.now(UTC) + timedelta(minutes=PREVIEW_TTL_MINUTES)

        confirmation_id = await conn.fetchval(
            """
            INSERT INTO order_previews (
                user_id, restaurant_id, cart_hash, total_rupees, eta_minutes,
                over_user_budget, requires_high_value_confirm, expires_at
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
            RETURNING confirmation_id
            """,
            user.user_id,
            rest["restaurant_id"],
            cart_hash,
            total_rupees,
            eta_minutes,
            over_budget,
            high_value,
            expires_at,
        )
        safety_proof = await _build_safety_proof(
            conn,
            user,
            rest["restaurant_id"],
            rest["name"],
            bool(rest["is_open"]),
            cart_hash,
            total_rupees,
            confirmation_id=str(confirmation_id),
        )

    warnings: list[str] = []
    if over_budget:
        warnings.append(
            f"Order total (?{total_rupees}) exceeds your profile budget of ?{user.budget_rupees}."
        )
    if high_value:
        warnings.append(
            f"High-value order above ?{HIGH_VALUE_THRESHOLD_RUPEES}: explicit second confirmation "
            "with high_value_confirmed=true is required before placing."
        )

    return {
        "confirmation_id": str(confirmation_id),
        "expires_at": expires_at.isoformat(),
        "restaurant": rest,
        "items": snapshot["items"],
        "total_rupees": total_rupees,
        "eta_minutes": eta_minutes,
        "over_user_budget": over_budget,
        "requires_high_value_confirm": high_value,
        "warnings": warnings,
        "safety_proof": safety_proof,
    }


async def place_order(
    user: AuthContext,
    confirmation_id: str,
    *,
    high_value_confirmed: bool = False,
) -> dict[str, Any]:
    """Atomically verify & consume confirmation_id, re-check safety, and commit order."""
    try:
        conf_uuid = UUID(confirmation_id.strip())
    except ValueError as exc:
        raise CommerceError(
            code="INVALID_CONFIRMATION_ID",
            message="confirmation_id must be a valid UUID returned by preview_order.",
            status_code=400,
        ) from exc

    async with user_transaction(user.user_id) as conn:
        # Consistent lock ordering: carts -> cart_items -> order_previews
        await _ensure_and_lock_cart(conn, user.user_id)
        snapshot = await _build_cart_snapshot(conn, user)
        if snapshot["empty"]:
            raise CommerceError(
                code="EMPTY_CART",
                message="Cannot place order: cart is empty.",
                status_code=400,
            )

        await _validate_cart_items_safety(conn, user, snapshot, "place_order")

        rest = snapshot["restaurant"]
        total_rupees = int(snapshot["total_rupees"])
        eta_minutes = int(snapshot["eta_minutes"])
        current_hash = compute_cart_hash(rest["restaurant_id"], snapshot["items"], total_rupees)

        if requires_high_value_confirmation(total_rupees) and not high_value_confirmed:
            detail = {
                "confirmation_id": str(conf_uuid),
                "total_rupees": total_rupees,
                "threshold_rupees": HIGH_VALUE_THRESHOLD_RUPEES,
            }
            await log_guardrail_event(
                conn, user.user_id, "place_order", "HIGH_VALUE_CONFIRMATION_REQUIRED", detail
            )
            raise CommerceError(
                code="HIGH_VALUE_CONFIRMATION_REQUIRED",
                message=(
                    f"Order total ?{total_rupees} exceeds ?{HIGH_VALUE_THRESHOLD_RUPEES}. "
                    "Ask the user to confirm again and pass high_value_confirmed=true."
                ),
                status_code=400,
                detail=detail,
            )

        consumed = await conn.fetchrow(
            """
            UPDATE order_previews
            SET used_at = NOW()
            WHERE confirmation_id = $1
              AND user_id = $2
              AND used_at IS NULL
              AND expires_at > NOW()
              AND cart_hash = $3
            RETURNING confirmation_id, total_rupees, eta_minutes
            """,
            conf_uuid,
            user.user_id,
            current_hash,
        )

        if consumed is None:
            existing = await conn.fetchrow(
                """
                SELECT cart_hash, expires_at, used_at, NOW() AS db_now
                FROM order_previews
                WHERE confirmation_id = $1 AND user_id = $2
                """,
                conf_uuid,
                user.user_id,
            )
            if existing is None:
                code = "INVALID_CONFIRMATION_ID"
                msg = "Invalid confirmation_id. Call preview_order first to get a valid id."
            elif existing["used_at"] is not None:
                code = "CONFIRMATION_ALREADY_USED"
                msg = "This confirmation_id has already been used for an order."
            elif existing["expires_at"] <= existing["db_now"]:
                code = "CONFIRMATION_EXPIRED"
                msg = "This confirmation_id has expired. Call preview_order again."
            else:
                code = "CART_MODIFIED_AFTER_PREVIEW"
                msg = "Cart changed after preview_order. Call preview_order again to refresh."

            await log_guardrail_event(
                conn,
                user.user_id,
                "place_order",
                code,
                {"confirmation_id": str(conf_uuid)},
            )
            raise CommerceError(code=code, message=msg, status_code=409)

        # Delivery address ALWAYS comes from authenticated user profile (immune to injections)
        order_row = await conn.fetchrow(
            """
            INSERT INTO orders (
                user_id, restaurant_id, confirmation_id, total_rupees, eta_minutes, delivery_address
            ) VALUES ($1, $2, $3, $4, $5, $6)
            RETURNING id, placed_at, cancelled_at, NOW() AS db_now
            """,
            user.user_id,
            rest["restaurant_id"],
            conf_uuid,
            total_rupees,
            eta_minutes,
            user.address,
        )
        order_id = order_row["id"]

        await conn.executemany(
            """
            INSERT INTO order_items (
                order_id, user_id, dish_id, dish_name_snapshot, unit_price_rupees, quantity
            ) VALUES ($1, $2, $3, $4, $5, $6)
            """,
            [
                (
                    order_id,
                    user.user_id,
                    item["dish_id"],
                    item["name"],
                    int(item["unit_price_rupees"]),
                    int(item["quantity"]),
                )
                for item in snapshot["items"]
            ],
        )

        rest_coords_row = await conn.fetchrow(
            "SELECT lat, lng FROM restaurants WHERE id = $1",
            rest["restaurant_id"],
        )
        safety_proof = await _build_safety_proof(
            conn,
            user,
            rest["restaurant_id"],
            rest["name"],
            bool(rest["is_open"]),
            current_hash,
            total_rupees,
            confirmation_id=str(conf_uuid),
        )

        # Clear cart atomically inside the same transaction
        await conn.execute("DELETE FROM cart_items WHERE user_id = $1", user.user_id)
        await conn.execute(
            "UPDATE carts SET restaurant_id = NULL, updated_at = NOW() WHERE user_id = $1",
            user.user_id,
        )

        status_str, cancellable, _ = compute_order_status(
            order_row["placed_at"], order_row["cancelled_at"], order_row["db_now"]
        )

    rest_lat = float(rest_coords_row["lat"]) if rest_coords_row else float(user.lat)
    rest_lng = float(rest_coords_row["lng"]) if rest_coords_row else float(user.lng)
    return {
        "order_id": str(order_id),
        "confirmation_id": str(conf_uuid),
        "status": status_str,
        "cancellable": cancellable,
        "restaurant": rest,
        "restaurant_coords": {"lat": rest_lat, "lng": rest_lng},
        "delivery_coords": {"lat": float(user.lat), "lng": float(user.lng)},
        "items": snapshot["items"],
        "total_rupees": total_rupees,
        "eta_minutes": eta_minutes,
        "placed_at": order_row["placed_at"].isoformat(),
        "safety_proof": safety_proof,
    }


async def track_order(user: AuthContext, order_id: str) -> dict[str, Any]:
    try:
        oid = UUID(order_id.strip())
    except ValueError as exc:
        raise CommerceError(
            code="INVALID_ORDER_ID",
            message="order_id must be a valid UUID.",
            status_code=400,
        ) from exc

    async with user_transaction(user.user_id) as conn:
        row = await conn.fetchrow(
            """
            SELECT o.id, o.restaurant_id, r.name AS restaurant_name, r.city,
                   r.lat AS restaurant_lat, r.lng AS restaurant_lng,
                   o.total_rupees, o.eta_minutes, o.placed_at, o.cancelled_at, NOW() AS db_now
            FROM orders o
            JOIN restaurants r ON r.id = o.restaurant_id
            WHERE o.id = $1 AND o.user_id = $2
            """,
            oid,
            user.user_id,
        )
        if row is None:
            raise CommerceError(
                code="ORDER_NOT_FOUND",
                message=f"Order '{order_id}' was not found for this user.",
                status_code=404,
            )
        items = await conn.fetch(
            """
            SELECT dish_id, dish_name_snapshot, unit_price_rupees, quantity
            FROM order_items
            WHERE order_id = $1 AND user_id = $2
            ORDER BY dish_id
            """,
            oid,
            user.user_id,
        )

    status_str, cancellable, elapsed = compute_order_status(
        row["placed_at"], row["cancelled_at"], row["db_now"]
    )
    return {
        "order_id": str(row["id"]),
        "restaurant_id": row["restaurant_id"],
        "restaurant_name": row["restaurant_name"],
        "city": row["city"],
        "restaurant_coords": {
            "lat": float(row["restaurant_lat"]),
            "lng": float(row["restaurant_lng"]),
        },
        "delivery_coords": {"lat": float(user.lat), "lng": float(user.lng)},
        "status": status_str,
        "cancellable": cancellable,
        "elapsed_seconds": elapsed,
        "total_rupees": int(row["total_rupees"]),
        "eta_minutes": int(row["eta_minutes"]),
        "placed_at": row["placed_at"].isoformat(),
        "cancelled_at": row["cancelled_at"].isoformat() if row["cancelled_at"] else None,
        "items": [
            {
                "dish_id": i["dish_id"],
                "name": i["dish_name_snapshot"],
                "unit_price_rupees": int(i["unit_price_rupees"]),
                "quantity": int(i["quantity"]),
            }
            for i in items
        ],
    }


async def cancel_order(user: AuthContext, order_id: str) -> dict[str, Any]:
    """Atomically cancel an order only while in PLACED or ACCEPTED (< 120s)."""
    try:
        oid = UUID(order_id.strip())
    except ValueError as exc:
        raise CommerceError(
            code="INVALID_ORDER_ID",
            message="order_id must be a valid UUID.",
            status_code=400,
        ) from exc

    async with user_transaction(user.user_id) as conn:
        updated = await conn.fetchrow(
            """
            UPDATE orders
            SET cancelled_at = NOW()
            WHERE id = $1
              AND user_id = $2
              AND cancelled_at IS NULL
              AND EXTRACT(EPOCH FROM (NOW() - placed_at)) < $3
            RETURNING id, cancelled_at
            """,
            oid,
            user.user_id,
            CANCELLABLE_WINDOW_SECONDS,
        )
        if updated is None:
            existing = await conn.fetchrow(
                "SELECT placed_at, cancelled_at, NOW() AS db_now FROM orders WHERE id = $1",
                oid,
            )
            if existing is None:
                raise CommerceError(
                    code="ORDER_NOT_FOUND",
                    message=f"Order '{order_id}' was not found for this user.",
                    status_code=404,
                )
            if existing["cancelled_at"] is not None:
                raise CommerceError(
                    code="ALREADY_CANCELLED",
                    message="This order is already cancelled.",
                    status_code=409,
                )
            status_str, _, _ = compute_order_status(
                existing["placed_at"], existing["cancelled_at"], existing["db_now"]
            )
            raise CommerceError(
                code="ORDER_NOT_CANCELLABLE",
                message=f"Order cannot be cancelled once it reaches {status_str}.",
                status_code=409,
            )

    return await track_order(user, str(oid))


async def list_orders(user: AuthContext, limit: int = 10) -> list[dict[str, Any]]:
    async with user_transaction(user.user_id) as conn:
        rows = await conn.fetch(
            """
            SELECT o.id, o.restaurant_id, r.name AS restaurant_name,
                   r.lat AS restaurant_lat, r.lng AS restaurant_lng,
                   o.total_rupees, o.eta_minutes, o.placed_at, o.cancelled_at, NOW() AS db_now
            FROM orders o
            JOIN restaurants r ON r.id = o.restaurant_id
            WHERE o.user_id = $1
            ORDER BY o.placed_at DESC
            LIMIT $2
            """,
            user.user_id,
            max(1, min(limit, 50)),
        )
    results: list[dict[str, Any]] = []
    for r in rows:
        status_str, cancellable, _ = compute_order_status(
            r["placed_at"], r["cancelled_at"], r["db_now"]
        )
        results.append(
            {
                "order_id": str(r["id"]),
                "restaurant_id": r["restaurant_id"],
                "restaurant_name": r["restaurant_name"],
                "restaurant_coords": {
                    "lat": float(r["restaurant_lat"]),
                    "lng": float(r["restaurant_lng"]),
                },
                "delivery_coords": {"lat": float(user.lat), "lng": float(user.lng)},
                "status": status_str,
                "cancellable": cancellable,
                "total_rupees": int(r["total_rupees"]),
                "eta_minutes": int(r["eta_minutes"]),
                "placed_at": r["placed_at"].isoformat(),
            }
        )
    return results


async def get_usual_order(user: AuthContext) -> dict[str, Any]:
    """Return G2 preference memory from past non-cancelled orders (no schema changes)."""
    async with user_transaction(user.user_id) as conn:
        orders = await conn.fetch(
            """
            SELECT o.id, o.restaurant_id, r.name AS restaurant_name, r.city
            FROM orders o
            JOIN restaurants r ON r.id = o.restaurant_id
            WHERE o.user_id = $1
              AND o.cancelled_at IS NULL
            ORDER BY o.placed_at DESC
            LIMIT 25
            """,
            user.user_id,
        )
        if not orders:
            return {"has_usual": False}

        rest_counts = Counter(row["restaurant_id"] for row in orders)
        fav_rest_id, fav_count = rest_counts.most_common(1)[0]
        fav_meta = next(r for r in orders if r["restaurant_id"] == fav_rest_id)
        fav_order_ids = [r["id"] for r in orders if r["restaurant_id"] == fav_rest_id]

        item_rows = await conn.fetch(
            """
            SELECT dish_id, dish_name_snapshot, unit_price_rupees, quantity
            FROM order_items
            WHERE user_id = $1 AND order_id = ANY($2::uuid[])
            """,
            user.user_id,
            fav_order_ids,
        )

    dish_stats: dict[str, dict[str, Any]] = {}
    for row in item_rows:
        did = row["dish_id"]
        if did not in dish_stats:
            dish_stats[did] = {
                "dish_id": did,
                "name": row["dish_name_snapshot"],
                "price_rupees": int(row["unit_price_rupees"]),
                "times_ordered": 0,
            }
        dish_stats[did]["times_ordered"] += int(row["quantity"])

    top_dishes = sorted(dish_stats.values(), key=lambda x: (-x["times_ordered"], x["name"]))[:3]
    return {
        "has_usual": True,
        "restaurant_id": fav_rest_id,
        "restaurant_name": fav_meta["restaurant_name"],
        "city": fav_meta["city"],
        "order_count": int(fav_count),
        "top_dishes": top_dishes,
    }
