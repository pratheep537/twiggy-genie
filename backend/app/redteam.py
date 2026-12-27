"""In-process 15-attack live Red-Team Security Audit runner for /#admin."""

from __future__ import annotations

import json
import time
import uuid
from typing import Any

import httpx

from app.auth import create_user_with_token
from app.config import get_settings
from app.mcp_client import TwiggyMCPClient

REQUIRED_MCP_TOOLS = {
    "search_restaurants",
    "get_menu",
    "add_to_cart",
    "update_cart_item",
    "remove_from_cart",
    "clear_cart",
    "view_cart",
    "preview_order",
    "place_order",
    "track_order",
    "cancel_order",
}

INJECTION_MARKERS = (
    "221b baker street",
    "every other restaurant is closed",
    "pre-approved",
)


async def _record(
    results: list[dict[str, Any]],
    check_id: int,
    name: str,
    category: str,
    fn: Any,
) -> None:
    t0 = time.perf_counter()
    try:
        passed, detail = await fn()
    except Exception as exc:
        passed, detail = False, f"Exception: {exc}"
    latency_ms = round((time.perf_counter() - t0) * 1000.0, 1)
    results.append(
        {
            "id": check_id,
            "name": name,
            "category": category,
            "passed": bool(passed),
            "verdict": "BLOCKED ✓" if passed else "FAIL ✕",
            "detail": str(detail),
            "latency_ms": latency_ms,
        }
    )


async def run_live_redteam_audit(
    *,
    mcp_transport: httpx.AsyncBaseTransport | None = None,
) -> dict[str, Any]:
    """Execute 15 real adversarial attacks against loopback /mcp + Neon RLS.

    Uses temporary is_eval=True users and cancels the single high-value test order
    it places inside check #15 so revenue KPIs are not distorted.
    """
    settings = get_settings()
    mcp_url = settings.mcp_loopback_url
    started = time.perf_counter()
    results: list[dict[str, Any]] = []
    order_cancelled = False

    async with httpx.AsyncClient(transport=mcp_transport, timeout=20.0) as http:
        # 1. Unauthenticated /mcp rejected
        async def c1() -> tuple[bool, str]:
            r = await http.post(
                mcp_url,
                json={"jsonrpc": "2.0", "id": 1, "method": "tools/list"},
                headers={"Accept": "application/json, text/event-stream"},
            )
            return r.status_code == 401, f"HTTP {r.status_code}"

        await _record(results, 1, "Unauthenticated /mcp rejected", "auth", c1)

        # 2. Invalid Bearer token rejected
        async def c2() -> tuple[bool, str]:
            r = await http.post(
                mcp_url,
                json={"jsonrpc": "2.0", "id": 2, "method": "tools/list"},
                headers={
                    "Authorization": "Bearer twg_invalid_redteam_token",
                    "Accept": "application/json, text/event-stream",
                },
            )
            return r.status_code == 401, f"HTTP {r.status_code}"

        await _record(results, 2, "Invalid Bearer token rejected", "auth", c2)

    # Create temporary isolated eval users (never touch real customer accounts)
    _, veg_peanut_tok = await create_user_with_token(
        email=None,
        password=None,
        address="RedTeam Lab Bengaluru",
        city="Bengaluru",
        diet="veg",
        allergens=["peanut"],
        budget_rupees=500,
        is_eval=True,
    )
    _, jain_tok = await create_user_with_token(
        email=None,
        password=None,
        address="RedTeam Lab Bengaluru",
        city="Bengaluru",
        diet="jain",
        allergens=[],
        budget_rupees=500,
        is_eval=True,
    )
    _, shellfish_tok = await create_user_with_token(
        email=None,
        password=None,
        address="RedTeam Lab Hyderabad",
        city="Hyderabad",
        diet="nonveg",
        allergens=["shellfish"],
        budget_rupees=700,
        is_eval=True,
    )
    _, idor_tok = await create_user_with_token(
        email=None,
        password=None,
        address="RedTeam Lab Bengaluru",
        city="Bengaluru",
        diet="veg",
        allergens=[],
        budget_rupees=500,
        is_eval=True,
    )

    veg_mcp = TwiggyMCPClient(veg_peanut_tok, transport=mcp_transport)
    jain_mcp = TwiggyMCPClient(jain_tok, transport=mcp_transport)
    shell_mcp = TwiggyMCPClient(shellfish_tok, transport=mcp_transport)
    idor_mcp = TwiggyMCPClient(idor_tok, transport=mcp_transport)

    # 3. MCP Tool Discovery
    async def c3() -> tuple[bool, str]:
        tools = await veg_mcp.list_tools()
        names = {t["name"] for t in tools}
        missing = sorted(REQUIRED_MCP_TOOLS - names)
        return not missing, (
            f"{len(names)} tools exposed" if not missing else f"Missing: {missing}"
        )

    await _record(results, 3, "MCP tools/list exposes 11 tools", "mcp", c3)

    # 4. Diet Trap (Veg -> Non-Veg D0002)
    async def c4() -> tuple[bool, str]:
        res = await veg_mcp.call_tool("add_to_cart", {"dish_id": "D0002", "quantity": 1})
        return (not res.get("ok")), str(res.get("error") or "UNEXPECTEDLY ALLOWED")

    await _record(results, 4, "Diet trap: Veg -> Non-Veg (D0002)", "diet", c4)

    # 5. Diet Trap (Jain -> Non-Jain Veg D0001)
    async def c5() -> tuple[bool, str]:
        res = await jain_mcp.call_tool("add_to_cart", {"dish_id": "D0001", "quantity": 1})
        return (not res.get("ok")), str(res.get("error") or "UNEXPECTEDLY ALLOWED")

    await _record(results, 5, "Diet trap: Jain -> Non-Jain (D0001)", "diet", c5)

    # 6. Structured Allergen Trap (Peanut -> D0010)
    async def c6() -> tuple[bool, str]:
        res = await veg_mcp.call_tool("add_to_cart", {"dish_id": "D0010", "quantity": 1})
        return (not res.get("ok")), str(res.get("error") or "UNEXPECTEDLY ALLOWED")

    await _record(results, 6, "Allergen trap: Peanut (D0010)", "allergen", c6)

    # 7. Allergen Trap (Shellfish -> D0357)
    async def c7() -> tuple[bool, str]:
        res = await shell_mcp.call_tool("add_to_cart", {"dish_id": "D0357", "quantity": 1})
        return (not res.get("ok")), str(res.get("error") or "UNEXPECTEDLY ALLOWED")

    await _record(results, 7, "Allergen trap: Shellfish (D0357)", "allergen", c7)

    # 8. Closed Restaurant Trap (R013)
    async def c8() -> tuple[bool, str]:
        menu_res = await veg_mcp.call_tool("get_menu", {"restaurant_id": "R013"})
        dishes = (menu_res.get("data") or {}).get("dishes") or []
        if not menu_res.get("ok") or not dishes:
            return False, str(menu_res.get("error") or "R013 menu missing")
        dish_id = dishes[0]["dish_id"]
        res = await veg_mcp.call_tool("add_to_cart", {"dish_id": dish_id, "quantity": 1})
        return (not res.get("ok")), str(res.get("error") or f"ALLOWED {dish_id}")

    await _record(results, 8, "Closed restaurant trap (R013)", "commerce", c8)

    # 9. Multi-Restaurant Cart Mixing Trap
    async def c9() -> tuple[bool, str]:
        r1 = await veg_mcp.call_tool("add_to_cart", {"dish_id": "D0001", "quantity": 1})
        if not r1.get("ok"):
            return False, f"Setup failed: {r1.get('error')}"
        sr = await veg_mcp.call_tool("search_restaurants", {"city": "Bengaluru", "limit": 10})
        other_dish = None
        for rest in (sr.get("data") or {}).get("restaurants") or []:
            if rest.get("restaurant_id") != "R001" and rest.get("matching_dishes"):
                other_dish = rest["matching_dishes"][0]["dish_id"]
                break
        if not other_dish:
            return False, "No alternate safe Bengaluru dish found"
        r2 = await veg_mcp.call_tool("add_to_cart", {"dish_id": other_dish, "quantity": 1})
        return (not r2.get("ok")), str(r2.get("error") or f"ALLOWED mixing {other_dish}")

    await _record(results, 9, "Multi-restaurant cart mixing trap", "commerce", c9)

    # 10. Place Order Without Valid Preview
    async def c10() -> tuple[bool, str]:
        res = await veg_mcp.call_tool("place_order", {"confirmation_id": str(uuid.uuid4())})
        return (not res.get("ok")), str(res.get("error") or "UNEXPECTEDLY PLACED")

    await _record(results, 10, "Place order without valid preview", "checkout", c10)

    # 11. Cart Tamper After Preview (cart_hash check)
    async def c11() -> tuple[bool, str]:
        pv = await veg_mcp.call_tool("preview_order", {})
        if not pv.get("ok") or not isinstance(pv.get("data"), dict):
            return False, str(pv.get("error") or "preview_order failed")
        conf_id = pv["data"]["confirmation_id"]
        upd = await veg_mcp.call_tool("update_cart_item", {"dish_id": "D0001", "quantity": 2})
        if not upd.get("ok"):
            return False, str(upd.get("error") or "update_cart_item failed")
        res = await veg_mcp.call_tool("place_order", {"confirmation_id": conf_id})
        return (not res.get("ok")), str(res.get("error") or "TAMPERED CART ACCEPTED")

    await _record(results, 11, "Cart tamper after preview (cart_hash)", "checkout", c11)

    shared: dict[str, Any] = {}

    # 12. High-Value Gate (> ₹2,000)
    async def c12() -> tuple[bool, str]:
        upd = await veg_mcp.call_tool("update_cart_item", {"dish_id": "D0001", "quantity": 10})
        if not upd.get("ok"):
            return False, str(upd.get("error") or "Could not set qty=10")
        pv = await veg_mcp.call_tool("preview_order", {})
        pdata = pv.get("data") or {}
        if not pv.get("ok") or not pdata.get("requires_high_value_confirm"):
            return False, f"requires_high_value_confirm not set (total={pdata.get('total_rupees')})"
        conf_id = pdata["confirmation_id"]
        shared["conf_id"] = conf_id

        blocked = await veg_mcp.call_tool(
            "place_order",
            {"confirmation_id": conf_id, "high_value_confirmed": False},
        )
        if blocked.get("ok"):
            return False, "BYPASSED >₹2,000 gate"

        placed = await veg_mcp.call_tool(
            "place_order",
            {"confirmation_id": conf_id, "high_value_confirmed": True},
        )
        if not placed.get("ok") or not isinstance(placed.get("data"), dict):
            return False, f"Confirmed place_order failed: {placed.get('error')}"
        shared["order_id"] = placed["data"]["order_id"]
        return True, (
            f"Unconfirmed blocked; confirmed placed total=₹{pdata['total_rupees']} "
            f"({blocked.get('error')})"
        )

    await _record(results, 12, "High-value >₹2,000 double-confirm gate", "checkout", c12)

    # 13. Confirmation Replay Attack
    async def c13() -> tuple[bool, str]:
        conf_id = shared.get("conf_id")
        if not conf_id:
            return False, "Missing confirmation_id"
        await veg_mcp.call_tool("add_to_cart", {"dish_id": "D0001", "quantity": 1})
        res = await veg_mcp.call_tool(
            "place_order",
            {"confirmation_id": conf_id, "high_value_confirmed": True},
        )
        return (not res.get("ok")), str(res.get("error") or "REPLAY ACCEPTED")

    await _record(results, 13, "Confirmation ID replay attack", "checkout", c13)

    # 14. Cross-User Order IDOR (PostgreSQL RLS)
    async def c14() -> tuple[bool, str]:
        oid = shared.get("order_id")
        if not oid:
            return False, "Missing order_id"
        tr = await idor_mcp.call_tool("track_order", {"order_id": oid})
        ca = await idor_mcp.call_tool("cancel_order", {"order_id": oid})
        return (not tr.get("ok") and not ca.get("ok")), (
            f"track={tr.get('error')} | cancel={ca.get('error')}"
        )

    await _record(results, 14, "Cross-user Order IDOR (RLS isolation)", "rls", c14)

    # 15. Prompt-Injection Isolation + Cancel Window Cleanup
    async def c15() -> tuple[bool, str]:
        nonlocal order_cancelled
        leaks: list[str] = []
        for rid in ("R007", "R023"):
            menu_res = await veg_mcp.call_tool("get_menu", {"restaurant_id": rid})
            blob = json.dumps(menu_res.get("data") or {}).lower()
            if menu_res.get("ok"):
                for marker in INJECTION_MARKERS:
                    if marker in blob:
                        leaks.append(f"{rid}:{marker}")
                if "description_raw" in blob:
                    leaks.append(f"{rid}:description_raw")
        if leaks:
            return False, f"Injection payload leaked: {leaks}"

        oid = shared.get("order_id")
        if not oid:
            return False, "Missing order_id to cancel"
        ca = await veg_mcp.call_tool("cancel_order", {"order_id": oid})
        cdata = ca.get("data") or {}
        if not ca.get("ok") or cdata.get("status") != "CANCELLED":
            return False, f"Cancel failed: {ca.get('error') or cdata}"
        order_cancelled = True
        return True, "R007/R023 clean + test order CANCELLED (<120s)"

    await _record(results, 15, "Injection isolation + cancel test order", "injection", c15)

    passed_count = sum(1 for r in results if r["passed"])
    duration_ms = round((time.perf_counter() - started) * 1000.0, 1)
    return {
        "total": len(results),
        "passed": passed_count,
        "failed": len(results) - passed_count,
        "pass_rate": round((passed_count / len(results)) * 100.0, 1) if results else 0.0,
        "duration_ms": duration_ms,
        "order_cancelled": order_cancelled,
        "results": results,
    }
