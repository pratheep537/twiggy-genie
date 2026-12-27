"""Twiggy Remote MCP Server (Official MCP Python SDK v2.4.1, Streamable HTTP)."""

from __future__ import annotations

from typing import Any

from mcp.server import MCPServer
from mcp.server.mcpserver.exceptions import ToolError
from mcp.server.transport_security import TransportSecuritySettings

from app import commerce, group_solver, retrieval
from app.auth import get_current_auth_context
from app.commerce import CommerceError
from app.config import get_settings
from app.guardrails import GuardrailViolation

mcp = MCPServer("Twiggy Genie")


def _auth_or_tool_error():
    try:
        return get_current_auth_context()
    except PermissionError as exc:
        raise ToolError(f"[UNAUTHENTICATED] {exc}") from exc


@mcp.tool()
async def search_restaurants(
    query: str | None = None,
    city: str | None = None,
    cuisine: str | None = None,
    diet: str | None = None,
    max_price: int | None = None,
    min_rating: float | None = None,
    max_eta_minutes: int | None = None,
    min_spice_level: int | None = None,
    max_spice_level: int | None = None,
    include_closed: bool = False,
    limit: int = 10,
) -> dict[str, Any]:
    """Search restaurants and safe matching dishes respecting the user's diet and allergens.

    Always filters out dishes containing user allergens or violating the user's diet.
    """
    user = _auth_or_tool_error()
    try:
        return await retrieval.search_restaurants_and_dishes(
            user,
            query=query,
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
        raise ToolError(f"[INVALID_FILTER] {exc}") from exc


@mcp.tool()
async def get_menu(restaurant_id: str, only_safe: bool = False) -> dict[str, Any]:
    """Fetch a restaurant's menu (e.g. R001) with per-dish safety flags and ETA."""
    user = _auth_or_tool_error()
    menu = await retrieval.get_restaurant_menu(user, restaurant_id, only_safe=only_safe)
    if menu is None:
        raise ToolError(f"[RESTAURANT_NOT_FOUND] Restaurant '{restaurant_id}' does not exist.")
    return menu


@mcp.tool()
async def add_to_cart(dish_id: str, quantity: int = 1) -> dict[str, Any]:
    """Add a dish (e.g. D0001) to the authenticated user's cart.

    Enforces diet, allergen, closed-restaurant, and single-restaurant cart guardrails in code.
    """
    user = _auth_or_tool_error()
    try:
        return await commerce.add_to_cart(user, dish_id, quantity, tool_name="add_to_cart")
    except (GuardrailViolation, CommerceError) as exc:
        raise ToolError(str(exc)) from exc


@mcp.tool()
async def update_cart_item(dish_id: str, quantity: int) -> dict[str, Any]:
    """Set exact quantity for a dish already in the cart (quantity=0 removes it)."""
    user = _auth_or_tool_error()
    try:
        return await commerce.update_cart_item(
            user, dish_id, quantity, tool_name="update_cart_item"
        )
    except (GuardrailViolation, CommerceError) as exc:
        raise ToolError(str(exc)) from exc


@mcp.tool()
async def remove_from_cart(dish_id: str) -> dict[str, Any]:
    """Remove a dish from the authenticated user's cart."""
    user = _auth_or_tool_error()
    try:
        return await commerce.remove_from_cart(user, dish_id)
    except (GuardrailViolation, CommerceError) as exc:
        raise ToolError(str(exc)) from exc


@mcp.tool()
async def clear_cart() -> dict[str, Any]:
    """Remove all items from the authenticated user's cart."""
    user = _auth_or_tool_error()
    return await commerce.clear_cart(user)


@mcp.tool()
async def view_cart() -> dict[str, Any]:
    """Inspect the authenticated user's current cart, total rupees, and ETA."""
    user = _auth_or_tool_error()
    return await commerce.view_cart(user)


@mcp.tool()
async def preview_order() -> dict[str, Any]:
    """Preview the current cart and generate a time-limited confirmation_id bound to cart_hash.

    Must be called before place_order. Flags orders over user budget or above ?2,000.
    """
    user = _auth_or_tool_error()
    try:
        return await commerce.preview_order(user)
    except (GuardrailViolation, CommerceError) as exc:
        raise ToolError(str(exc)) from exc


@mcp.tool()
async def place_order(
    confirmation_id: str,
    high_value_confirmed: bool = False,
) -> dict[str, Any]:
    """Place an order using an unexpired, unused confirmation_id from preview_order.

    Orders above ?2,000 require explicit second confirmation with high_value_confirmed=True.
    """
    user = _auth_or_tool_error()
    try:
        return await commerce.place_order(
            user, confirmation_id, high_value_confirmed=high_value_confirmed
        )
    except (GuardrailViolation, CommerceError) as exc:
        raise ToolError(str(exc)) from exc


@mcp.tool()
async def track_order(order_id: str) -> dict[str, Any]:
    """Track live order lifecycle status (PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY)."""
    user = _auth_or_tool_error()
    try:
        return await commerce.track_order(user, order_id)
    except CommerceError as exc:
        raise ToolError(str(exc)) from exc


@mcp.tool()
async def cancel_order(order_id: str) -> dict[str, Any]:
    """Cancel an active order if it is still in PLACED or ACCEPTED status."""
    user = _auth_or_tool_error()
    try:
        return await commerce.cancel_order(user, order_id)
    except CommerceError as exc:
        raise ToolError(str(exc)) from exc


@mcp.tool()
async def solve_group_order(
    guests: list[dict[str, Any]],
    city: str | None = None,
    total_budget_rupees: int | None = None,
    max_eta_minutes: int | None = None,
) -> dict[str, Any]:
    """Solve a multi-guest single-restaurant group order safely within budget & ETA.

    Each guest dict accepts: {name, diet, allergens, preference?, max_spice?}.
    Returns up to 3 Pareto-optimal plans (Best Rated, Fastest, Lowest Cost).
    """
    user = _auth_or_tool_error()
    try:
        return await group_solver.solve_group_order(
            city=city or user.city,
            guests=guests,
            user_lat=user.lat,
            user_lng=user.lng,
            total_budget_rupees=total_budget_rupees,
            max_eta_minutes=max_eta_minutes,
        )
    except ValueError as exc:
        raise ToolError(f"[INVALID_GROUP_REQUEST] {exc}") from exc


def create_mcp_http_app():
    """Build the stateless Streamable HTTP ASGI sub-app (call BEFORE FastAPI lifespan runs)."""
    settings = get_settings()
    security = TransportSecuritySettings(
        enable_dns_rebinding_protection=True,
        allowed_hosts=settings.allowed_host_list,
    )
    return mcp.streamable_http_app(
        stateless_http=True,
        json_response=True,
        transport_security=security,
    )
