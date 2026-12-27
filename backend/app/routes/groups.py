"""Multi-guest CSP solver & shareable live Group-Order API (SSE + SECURITY DEFINER)."""

from __future__ import annotations

import asyncio
import json
import secrets
import string
from collections.abc import AsyncIterator
from typing import Any

import asyncpg
from fastapi import APIRouter, HTTPException, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field, field_validator

from app import commerce, group_solver
from app.auth import CurrentUser
from app.commerce import CommerceError
from app.db import get_pool
from app.guardrails import (
    GuardrailViolation,
    assert_dish_safe,
    normalize_allergens,
    normalize_city,
    normalize_diet,
    requires_high_value_confirmation,
)

router = APIRouter(prefix="/api", tags=["groups"])

_CODE_ALPHABET = string.ascii_uppercase + string.digits
_CODE_ALPHABET = _CODE_ALPHABET.replace("O", "").replace("0", "").replace("I", "").replace("1", "")


def _generate_group_code() -> str:
    suffix = "".join(secrets.choice(_CODE_ALPHABET) for _ in range(4))
    return f"TWG-{suffix}"


class SolverGuest(BaseModel):
    name: str = Field(min_length=1, max_length=40)
    diet: str = "veg"
    allergens: list[str] = Field(default_factory=list)
    preference: str | None = None
    max_spice: int | None = Field(default=None, ge=0, le=5)

    @field_validator("diet")
    @classmethod
    def _v_diet(cls, v: str) -> str:
        return normalize_diet(v)

    @field_validator("allergens")
    @classmethod
    def _v_allergens(cls, v: list[str]) -> list[str]:
        return normalize_allergens(v)


class SolveGroupRequest(BaseModel):
    city: str | None = None
    guests: list[SolverGuest] = Field(min_length=2, max_length=10)
    total_budget_rupees: int | None = Field(default=None, gt=0)
    max_eta_minutes: int | None = Field(default=None, gt=0)


class GroupSeedItem(BaseModel):
    guest_name: str = Field(min_length=1, max_length=40)
    guest_diet: str = "veg"
    guest_allergens: list[str] = Field(default_factory=list)
    dish_id: str
    quantity: int = Field(default=1, ge=1, le=20)

    @field_validator("guest_diet")
    @classmethod
    def _v_diet(cls, v: str) -> str:
        return normalize_diet(v)

    @field_validator("guest_allergens")
    @classmethod
    def _v_allergens(cls, v: list[str]) -> list[str]:
        return normalize_allergens(v)


class CreateGroupRequest(BaseModel):
    restaurant_id: str
    title: str = Field(default="Group Order", max_length=80)
    city: str | None = None
    seed_items: list[GroupSeedItem] = Field(default_factory=list)


class AddGroupItemRequest(BaseModel):
    guest_name: str = Field(min_length=1, max_length=40)
    guest_diet: str = "veg"
    guest_allergens: list[str] = Field(default_factory=list)
    dish_id: str
    quantity: int = Field(default=1, ge=1, le=20)

    @field_validator("guest_diet")
    @classmethod
    def _v_diet(cls, v: str) -> str:
        return normalize_diet(v)

    @field_validator("guest_allergens")
    @classmethod
    def _v_allergens(cls, v: list[str]) -> list[str]:
        return normalize_allergens(v)


async def _fetch_group_state(conn: asyncpg.Connection, code: str) -> dict[str, Any] | None:
    session = await conn.fetchrow("SELECT * FROM group_get_session($1)", code)
    if session is None:
        return None
    item_rows = await conn.fetch("SELECT * FROM group_list_items($1)", code)

    items: list[dict[str, Any]] = []
    subtotal = 0
    members_seen: dict[str, dict[str, Any]] = {}
    for r in item_rows:
        line_total = int(r["unit_price_rupees"]) * int(r["quantity"])
        subtotal += line_total
        g_name = r["guest_name"]
        members_seen[g_name] = {
            "guest_name": g_name,
            "guest_diet": r["guest_diet"],
            "guest_allergens": list(r["guest_allergens"] or ()),
        }
        items.append(
            {
                "item_id": int(r["item_id"]),
                "member_user_id": str(r["member_user_id"]),
                "guest_name": g_name,
                "guest_diet": r["guest_diet"],
                "guest_allergens": list(r["guest_allergens"] or ()),
                "dish_id": r["dish_id"],
                "dish_name": r["dish_name"],
                "veg_type": r["veg_type"],
                "jain_friendly": bool(r["jain_friendly"]),
                "spice_level": int(r["spice_level"]),
                "dish_allergens": list(r["dish_allergens"] or ()),
                "unit_price_rupees": int(r["unit_price_rupees"]),
                "quantity": int(r["quantity"]),
                "line_total_rupees": line_total,
                "prep_minutes": int(r["prep_minutes"]),
                "safety_verified": True,
            }
        )

    return {
        "code": session["code"],
        "host_user_id": str(session["host_user_id"]),
        "city": session["city"],
        "title": session["title"],
        "status": session["status"],
        "created_at": session["created_at"].isoformat(),
        "expires_at": session["expires_at"].isoformat(),
        "restaurant": {
            "restaurant_id": session["restaurant_id"],
            "name": session["restaurant_name"],
            "cuisine": session["restaurant_cuisine"],
            "rating": round(float(session["restaurant_rating"]), 1),
            "is_open": bool(session["restaurant_is_open"]),
            "open_hours": session["restaurant_open_hours"],
        },
        "members": list(members_seen.values()),
        "items": items,
        "item_count": sum(i["quantity"] for i in items),
        "subtotal_rupees": subtotal,
        "requires_high_value_confirm": requires_high_value_confirmation(subtotal),
    }


async def _validate_guest_dish(
    conn: asyncpg.Connection,
    *,
    restaurant_id: str,
    restaurant_name: str,
    restaurant_is_open: bool,
    dish_id: str,
    guest_diet: str,
    guest_allergens: list[str],
) -> None:
    dish = await conn.fetchrow(
        """
        SELECT id, restaurant_id, name, veg_type, jain_friendly, allergens
        FROM dishes
        WHERE id = $1
        """,
        dish_id.strip(),
    )
    if dish is None:
        raise HTTPException(status_code=404, detail=f"Dish '{dish_id}' not found.")
    if dish["restaurant_id"] != restaurant_id:
        raise HTTPException(
            status_code=409,
            detail=f"Dish '{dish_id}' does not belong to restaurant '{restaurant_id}'.",
        )
    try:
        assert_dish_safe(
            user_diet=guest_diet,
            user_allergens=guest_allergens,
            dish_id=dish["id"],
            dish_name=dish["name"],
            dish_veg_type=dish["veg_type"],
            dish_jain_friendly=bool(dish["jain_friendly"]),
            dish_allergens=list(dish["allergens"] or ()),
            restaurant_id=restaurant_id,
            restaurant_name=restaurant_name,
            restaurant_is_open=restaurant_is_open,
        )
    except GuardrailViolation as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail={"code": exc.code, "message": exc.message, "detail": exc.detail},
        ) from exc


@router.post("/group-solver/solve")
async def solve_group_endpoint(body: SolveGroupRequest, user: CurrentUser) -> dict[str, Any]:
    """Pure in-memory neuro-symbolic CSP solver (< 10 ms) for multi-allergy groups."""
    try:
        target_city = normalize_city(body.city) if body.city else user.city
        return await group_solver.solve_group_order(
            city=target_city,
            guests=[g.model_dump() for g in body.guests],
            user_lat=user.lat,
            user_lng=user.lng,
            total_budget_rupees=body.total_budget_rupees,
            max_eta_minutes=body.max_eta_minutes,
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.post("/groups", status_code=status.HTTP_201_CREATED)
async def create_group_endpoint(body: CreateGroupRequest, user: CurrentUser) -> dict[str, Any]:
    pool = get_pool()
    code = _generate_group_code()
    target_city = normalize_city(body.city) if body.city else user.city

    async with pool.acquire() as conn:
        rest = await conn.fetchrow(
            "SELECT id, name, city, is_open FROM restaurants WHERE id = $1",
            body.restaurant_id.strip(),
        )
        if rest is None:
            raise HTTPException(
                status_code=404, detail=f"Restaurant '{body.restaurant_id}' not found."
            )
        if not rest["is_open"]:
            raise HTTPException(
                status_code=422,
                detail={
                    "code": "RESTAURANT_CLOSED",
                    "message": f"{rest['name']} ({rest['id']}) is currently closed.",
                },
            )

        # Validate any seeded items BEFORE creating the session
        for seed in body.seed_items:
            await _validate_guest_dish(
                conn,
                restaurant_id=rest["id"],
                restaurant_name=rest["name"],
                restaurant_is_open=bool(rest["is_open"]),
                dish_id=seed.dish_id,
                guest_diet=seed.guest_diet,
                guest_allergens=seed.guest_allergens,
            )

        try:
            await conn.fetchrow(
                "SELECT * FROM group_create_session($1, $2, $3, $4, $5)",
                code,
                user.user_id,
                rest["city"] or target_city,
                rest["id"],
                body.title.strip() or "Group Order",
            )
        except asyncpg.PostgresError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

        for seed in body.seed_items:
            await conn.fetchval(
                "SELECT group_add_item($1, $2, $3, $4, $5, $6, $7)",
                code,
                user.user_id,
                seed.guest_name.strip(),
                seed.guest_diet,
                seed.guest_allergens,
                seed.dish_id.strip(),
                seed.quantity,
            )

        state = await _fetch_group_state(conn, code)
    assert state is not None
    state["is_host"] = True
    return state


@router.get("/groups/{code}")
async def get_group_endpoint(code: str, user: CurrentUser) -> dict[str, Any]:
    pool = get_pool()
    async with pool.acquire() as conn:
        state = await _fetch_group_state(conn, code)
    if state is None:
        raise HTTPException(status_code=404, detail=f"Group '{code}' not found.")
    state["is_host"] = state["host_user_id"] == str(user.user_id)
    return state


@router.post("/groups/{code}/items", status_code=status.HTTP_201_CREATED)
async def add_group_item_endpoint(
    code: str,
    body: AddGroupItemRequest,
    user: CurrentUser,
) -> dict[str, Any]:
    pool = get_pool()
    async with pool.acquire() as conn:
        session = await conn.fetchrow("SELECT * FROM group_get_session($1)", code)
        if session is None:
            raise HTTPException(status_code=404, detail=f"Group '{code}' not found.")
        if session["status"] != "OPEN":
            raise HTTPException(status_code=409, detail="This group session is no longer open.")

        await _validate_guest_dish(
            conn,
            restaurant_id=session["restaurant_id"],
            restaurant_name=session["restaurant_name"],
            restaurant_is_open=bool(session["restaurant_is_open"]),
            dish_id=body.dish_id,
            guest_diet=body.guest_diet,
            guest_allergens=body.guest_allergens,
        )

        try:
            await conn.fetchval(
                "SELECT group_add_item($1, $2, $3, $4, $5, $6, $7)",
                code,
                user.user_id,
                body.guest_name.strip(),
                body.guest_diet,
                body.guest_allergens,
                body.dish_id.strip(),
                body.quantity,
            )
        except asyncpg.PostgresError as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc

        state = await _fetch_group_state(conn, code)
    assert state is not None
    state["is_host"] = state["host_user_id"] == str(user.user_id)
    return state


@router.delete("/groups/{code}/items/{item_id}")
async def remove_group_item_endpoint(
    code: str,
    item_id: int,
    user: CurrentUser,
) -> dict[str, Any]:
    pool = get_pool()
    async with pool.acquire() as conn:
        try:
            deleted = await conn.fetchval(
                "SELECT group_remove_item($1, $2, $3)",
                code,
                item_id,
                user.user_id,
            )
        except asyncpg.PostgresError as exc:
            msg = str(exc)
            if "forbidden" in msg:
                raise HTTPException(
                    status_code=403, detail="Only the item owner or host may remove this item."
                ) from exc
            if "group_not_found" in msg:
                raise HTTPException(status_code=404, detail=f"Group '{code}' not found.") from exc
            raise HTTPException(status_code=400, detail=msg) from exc

        if not deleted:
            raise HTTPException(status_code=404, detail="Item not found in this group.")
        state = await _fetch_group_state(conn, code)
    assert state is not None
    state["is_host"] = state["host_user_id"] == str(user.user_id)
    return state


@router.get("/groups/{code}/stream")
async def stream_group_endpoint(code: str, user: CurrentUser) -> StreamingResponse:
    """Bearer-authenticated SSE stream pushing live group state + 15s heartbeats."""
    pool = get_pool()
    async with pool.acquire() as conn:
        initial = await _fetch_group_state(conn, code)
    if initial is None:
        raise HTTPException(status_code=404, detail=f"Group '{code}' not found.")

    async def event_generator() -> AsyncIterator[str]:
        last_sig: str | None = None
        ticks = 0
        current = initial
        while True:
            current["is_host"] = current["host_user_id"] == str(user.user_id)
            sig = json.dumps(current, sort_keys=True)
            if sig != last_sig:
                last_sig = sig
                yield f"event: group\ndata: {json.dumps(current)}\n\n"
                ticks = 0
            elif ticks >= 5:
                yield ": keepalive\n\n"
                ticks = 0
            await asyncio.sleep(3)
            ticks += 1
            async with pool.acquire() as conn:
                refreshed = await _fetch_group_state(conn, code)
            if refreshed is None:
                yield "event: done\ndata: {}\n\n"
                return
            current = refreshed

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@router.post("/groups/{code}/checkout-to-cart")
async def checkout_group_to_cart_endpoint(code: str, user: CurrentUser) -> dict[str, Any]:
    """Host-only: load all verified group items into host cart and mint preview_order."""
    pool = get_pool()
    async with pool.acquire() as conn:
        state = await _fetch_group_state(conn, code)
        if state is None:
            raise HTTPException(status_code=404, detail=f"Group '{code}' not found.")
        if state["host_user_id"] != str(user.user_id):
            raise HTTPException(
                status_code=403,
                detail="Only the group host may load items into checkout.",
            )
        if not state["items"]:
            raise HTTPException(status_code=400, detail="Group order has no items yet.")
        if not state["restaurant"]["is_open"]:
            raise HTTPException(
                status_code=422,
                detail={
                    "code": "RESTAURANT_CLOSED",
                    "message": f"{state['restaurant']['name']} is currently closed.",
                },
            )

        # Re-verify every item against its declared guest safety profile
        for item in state["items"]:
            await _validate_guest_dish(
                conn,
                restaurant_id=state["restaurant"]["restaurant_id"],
                restaurant_name=state["restaurant"]["name"],
                restaurant_is_open=bool(state["restaurant"]["is_open"]),
                dish_id=item["dish_id"],
                guest_diet=item["guest_diet"],
                guest_allergens=item["guest_allergens"],
            )

    # Atomically reset host cart and add items through standard commerce guardrails
    await commerce.clear_cart(user)
    merged: dict[str, int] = {}
    for item in state["items"]:
        merged[item["dish_id"]] = merged.get(item["dish_id"], 0) + int(item["quantity"])

    try:
        for dish_id, qty in merged.items():
            cart = await commerce.add_to_cart(user, dish_id, qty, tool_name="group_checkout")
        preview = await commerce.preview_order(user)
    except (GuardrailViolation, CommerceError) as exc:
        if isinstance(exc, GuardrailViolation):
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail={"code": exc.code, "message": exc.message, "detail": exc.detail},
            ) from exc
        raise HTTPException(
            status_code=exc.status_code,
            detail={"code": exc.code, "message": exc.message, "detail": exc.detail},
        ) from exc

    return {"cart": cart, "preview": preview, "group": state}
