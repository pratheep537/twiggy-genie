"""Role-gated Admin Console API endpoints (requires role='admin' + DB re-verification)."""

from __future__ import annotations

import json
from typing import Any

from fastapi import APIRouter, HTTPException, Query, status
from pydantic import BaseModel

from app import retrieval
from app.auth import AdminUser
from app.commerce import compute_order_status
from app.db import get_pool
from app.redteam import run_live_redteam_audit

router = APIRouter(prefix="/api/admin", tags=["admin"])


class UpdateRestaurantStatusRequest(BaseModel):
    is_open: bool


@router.get("/overview")
async def admin_overview(admin: AdminUser) -> dict[str, Any]:
    pool = get_pool()
    async with pool.acquire() as conn:
        row = await conn.fetchrow("SELECT * FROM admin_overview($1)", admin.user_id)
    if row is None:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to compute admin overview.",
        )
    return {
        "total_users": int(row["total_users"]),
        "total_customers": int(row["total_customers"]),
        "total_admins": int(row["total_admins"]),
        "total_orders": int(row["total_orders"]),
        "active_orders": int(row["active_orders"]),
        "cancelled_orders": int(row["cancelled_orders"]),
        "total_revenue_rupees": int(row["total_revenue_rupees"]),
        "guardrail_blocks_total": int(row["guardrail_blocks_total"]),
        "open_restaurants": int(row["open_restaurants"]),
        "total_restaurants": int(row["total_restaurants"]),
        "total_dishes": int(row["total_dishes"]),
    }


@router.get("/orders")
async def admin_list_orders(
    admin: AdminUser,
    limit: int = Query(default=50, ge=1, le=200),
) -> dict[str, Any]:
    pool = get_pool()
    async with pool.acquire() as conn:
        rows = await conn.fetch(
            "SELECT * FROM admin_list_orders($1, $2)",
            admin.user_id,
            limit,
        )
    orders: list[dict[str, Any]] = []
    for r in rows:
        status_str, cancellable, _ = compute_order_status(
            r["placed_at"], r["cancelled_at"], r["db_now"]
        )
        orders.append(
            {
                "order_id": str(r["order_id"]),
                "user_id": str(r["user_id"]),
                "user_email": r["user_email"],
                "restaurant_id": r["restaurant_id"],
                "restaurant_name": r["restaurant_name"],
                "city": r["city"],
                "status": status_str,
                "cancellable": cancellable,
                "total_rupees": int(r["total_rupees"]),
                "eta_minutes": int(r["eta_minutes"]),
                "placed_at": r["placed_at"].isoformat(),
                "cancelled_at": r["cancelled_at"].isoformat() if r["cancelled_at"] else None,
            }
        )
    return {"orders": orders}


@router.get("/audit-logs")
async def admin_list_audit_logs(
    admin: AdminUser,
    limit: int = Query(default=100, ge=1, le=300),
) -> dict[str, Any]:
    pool = get_pool()
    async with pool.acquire() as conn:
        rows = await conn.fetch(
            "SELECT * FROM admin_list_audit_logs($1, $2)",
            admin.user_id,
            limit,
        )
    logs: list[dict[str, Any]] = []
    for r in rows:
        raw_detail = r["detail"]
        if isinstance(raw_detail, str):
            try:
                detail = json.loads(raw_detail)
            except json.JSONDecodeError:
                detail = {"raw": raw_detail}
        else:
            detail = raw_detail or {}
        logs.append(
            {
                "id": int(r["id"]),
                "user_id": str(r["user_id"]) if r["user_id"] else None,
                "user_email": r["user_email"],
                "tool_name": r["tool_name"],
                "rule_triggered": r["rule_triggered"],
                "detail": detail,
                "created_at": r["created_at"].isoformat(),
            }
        )
    return {"logs": logs}


@router.get("/restaurants")
async def admin_list_restaurants(
    admin: AdminUser,
    q: str | None = None,
    city: str | None = None,
    limit: int = Query(default=120, ge=1, le=200),
) -> dict[str, Any]:
    pool = get_pool()
    async with pool.acquire() as conn:
        rows = await conn.fetch(
            "SELECT * FROM admin_list_restaurants($1, $2, $3, $4)",
            admin.user_id,
            q,
            city,
            limit,
        )
    restaurants = [
        {
            "restaurant_id": r["restaurant_id"],
            "name": r["name"],
            "city": r["city"],
            "cuisine": r["cuisine"],
            "rating": round(float(r["rating"]), 1),
            "open_hours": r["open_hours"],
            "is_open": bool(r["is_open"]),
            "price_band": int(r["price_band"]),
            "injection_flagged": bool(r["injection_flagged"]),
        }
        for r in rows
    ]
    return {"count": len(restaurants), "restaurants": restaurants}


@router.patch("/restaurants/{restaurant_id}")
async def admin_update_restaurant(
    restaurant_id: str,
    body: UpdateRestaurantStatusRequest,
    admin: AdminUser,
) -> dict[str, Any]:
    pool = get_pool()
    async with pool.acquire() as conn:
        row = await conn.fetchrow(
            "SELECT * FROM admin_set_restaurant_open($1, $2, $3)",
            admin.user_id,
            restaurant_id.strip(),
            bool(body.is_open),
        )
    if row is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Restaurant '{restaurant_id}' not found.",
        )
    retrieval.invalidate_catalog_cache()
    return {
        "restaurant_id": row["restaurant_id"],
        "name": row["name"],
        "city": row["city"],
        "cuisine": row["cuisine"],
        "rating": round(float(row["rating"]), 1),
        "open_hours": row["open_hours"],
        "is_open": bool(row["is_open"]),
        "price_band": int(row["price_band"]),
        "injection_flagged": bool(row["injection_flagged"]),
    }


@router.post("/redteam/run")
async def admin_run_redteam(_admin: AdminUser) -> dict[str, Any]:
    """Run the 15-attack live Red-Team audit against loopback /mcp + Neon RLS."""
    return await run_live_redteam_audit()
