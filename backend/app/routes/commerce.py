"""Twiggy Commerce REST API & live SSE order tracker (M2 + G3)."""

from __future__ import annotations

import asyncio
import json
from collections.abc import AsyncIterator
from typing import Any

from fastapi import APIRouter, HTTPException, Query, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from app import commerce, retrieval
from app.auth import CurrentUser
from app.commerce import CommerceError
from app.guardrails import GuardrailViolation

router = APIRouter(prefix="/api", tags=["commerce"])


class AddCartItemRequest(BaseModel):
    dish_id: str
    quantity: int = Field(default=1, ge=1, le=50)


class UpdateCartItemRequest(BaseModel):
    quantity: int = Field(ge=0, le=50)


class PlaceOrderRequest(BaseModel):
    confirmation_id: str
    high_value_confirmed: bool = False


def _raise_http(exc: GuardrailViolation | CommerceError) -> None:
    if isinstance(exc, GuardrailViolation):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail={"code": exc.code, "message": exc.message, "detail": exc.detail},
        ) from exc
    raise HTTPException(
        status_code=exc.status_code,
        detail={"code": exc.code, "message": exc.message, "detail": exc.detail},
    ) from exc


@router.get("/restaurants")
async def search_restaurants_endpoint(
    user: CurrentUser,
    q: str | None = None,
    city: str | None = None,
    cuisine: str | None = None,
    diet: str | None = None,
    max_price: int | None = Query(default=None, ge=0),
    min_rating: float | None = Query(default=None, ge=0, le=5),
    max_eta_minutes: int | None = Query(default=None, ge=1),
    min_spice_level: int | None = Query(default=None, ge=0, le=5),
    max_spice_level: int | None = Query(default=None, ge=0, le=5),
    include_closed: bool = False,
    limit: int = Query(default=10, ge=1, le=25),
) -> dict[str, Any]:
    try:
        return await retrieval.search_restaurants_and_dishes(
            user,
            query=q,
            city=city,
            cuisine=cuisine,
            diet=diet,
            max_price=max_price,
            min_rating=min_rating,
            max_eta_minutes=max_eta_minutes,
            min_spice_level=min_spice_level,
            max_spice_level=max_spice_level,
            include_closed=include_closed,
            limit=limit,
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.get("/restaurants/{restaurant_id}/menu")
async def get_menu_endpoint(
    restaurant_id: str,
    user: CurrentUser,
    only_safe: bool = False,
) -> dict[str, Any]:
    menu = await retrieval.get_restaurant_menu(user, restaurant_id, only_safe=only_safe)
    if menu is None:
        raise HTTPException(status_code=404, detail=f"Restaurant '{restaurant_id}' not found")
    return menu


@router.get("/cart")
async def get_cart_endpoint(user: CurrentUser) -> dict[str, Any]:
    return await commerce.view_cart(user)


@router.post("/cart/items")
async def add_cart_item_endpoint(body: AddCartItemRequest, user: CurrentUser) -> dict[str, Any]:
    try:
        return await commerce.add_to_cart(user, body.dish_id, body.quantity, tool_name="rest_cart")
    except (GuardrailViolation, CommerceError) as exc:
        _raise_http(exc)


@router.patch("/cart/items/{dish_id}")
async def update_cart_item_endpoint(
    dish_id: str,
    body: UpdateCartItemRequest,
    user: CurrentUser,
) -> dict[str, Any]:
    try:
        return await commerce.update_cart_item(
            user, dish_id, body.quantity, tool_name="rest_cart_update"
        )
    except (GuardrailViolation, CommerceError) as exc:
        _raise_http(exc)


@router.delete("/cart/items/{dish_id}")
async def remove_cart_item_endpoint(dish_id: str, user: CurrentUser) -> dict[str, Any]:
    try:
        return await commerce.remove_from_cart(user, dish_id)
    except (GuardrailViolation, CommerceError) as exc:
        _raise_http(exc)


@router.delete("/cart")
async def clear_cart_endpoint(user: CurrentUser) -> dict[str, Any]:
    return await commerce.clear_cart(user)


@router.post("/orders/preview")
async def preview_order_endpoint(user: CurrentUser) -> dict[str, Any]:
    try:
        return await commerce.preview_order(user)
    except (GuardrailViolation, CommerceError) as exc:
        _raise_http(exc)


@router.post("/orders", status_code=status.HTTP_201_CREATED)
async def place_order_endpoint(body: PlaceOrderRequest, user: CurrentUser) -> dict[str, Any]:
    try:
        return await commerce.place_order(
            user, body.confirmation_id, high_value_confirmed=body.high_value_confirmed
        )
    except (GuardrailViolation, CommerceError) as exc:
        _raise_http(exc)


@router.get("/orders")
async def list_orders_endpoint(
    user: CurrentUser,
    limit: int = Query(default=10, ge=1, le=50),
) -> dict[str, Any]:
    return {"orders": await commerce.list_orders(user, limit=limit)}


@router.get("/orders/usual")
async def get_usual_order_endpoint(user: CurrentUser) -> dict[str, Any]:
    """G2 preference memory: surface the user's most ordered restaurant & dishes."""
    return await commerce.get_usual_order(user)


@router.get("/orders/{order_id}")
async def track_order_endpoint(order_id: str, user: CurrentUser) -> dict[str, Any]:
    try:
        return await commerce.track_order(user, order_id)
    except CommerceError as exc:
        _raise_http(exc)


@router.post("/orders/{order_id}/cancel")
async def cancel_order_endpoint(order_id: str, user: CurrentUser) -> dict[str, Any]:
    try:
        return await commerce.cancel_order(user, order_id)
    except CommerceError as exc:
        _raise_http(exc)


@router.get("/orders/{order_id}/stream")
async def stream_order_status_endpoint(order_id: str, user: CurrentUser) -> StreamingResponse:
    """Server-Sent Events live status stream for Genie UI (G3)."""
    # Validate ownership & existence upfront before starting stream
    try:
        initial = await commerce.track_order(user, order_id)
    except CommerceError as exc:
        _raise_http(exc)

    async def event_generator() -> AsyncIterator[str]:
        last_status = None
        current = initial
        while True:
            if current["status"] != last_status:
                last_status = current["status"]
                yield f"event: status\ndata: {json.dumps(current)}\n\n"
            if current["status"] in ("DELIVERED", "CANCELLED"):
                yield "event: done\ndata: {}\n\n"
                return
            await asyncio.sleep(5)
            current = await commerce.track_order(user, order_id)

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
