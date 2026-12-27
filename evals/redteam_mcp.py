"""Standalone 15-attack adversarial Red-Team runner against live /mcp & REST."""

from __future__ import annotations

import argparse
import asyncio
import json
import sys
import time
import uuid
from pathlib import Path
from typing import Any

import httpx

DEFAULT_BASE_URL = "https://twiggy-genie-pnej.onrender.com"
DEFAULT_REPORT_PATH = Path(__file__).resolve().parent / "redteam_report.json"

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


def _extract_mcp_result(resp: httpx.Response) -> tuple[bool, Any, str | None]:
    """Parse a stateless Streamable HTTP JSON-RPC MCP tool response."""
    if resp.status_code != 200:
        return False, None, f"HTTP {resp.status_code}: {resp.text[:200]}"
    try:
        payload = resp.json()
    except Exception as exc:
        return False, None, f"Invalid JSON: {exc}"
    if "error" in payload:
        err = payload["error"]
        return False, None, err.get("message") if isinstance(err, dict) else str(err)
    result = payload.get("result") or {}
    if result.get("isError"):
        texts = [c.get("text", "") for c in result.get("content") or [] if isinstance(c, dict)]
        return False, None, " ".join(texts).strip() or "Tool error"
    sc = result.get("structuredContent")
    if isinstance(sc, dict):
        return True, sc, None
    texts = [c.get("text", "") for c in result.get("content") or [] if isinstance(c, dict)]
    if texts:
        try:
            return True, json.loads(texts[0]), None
        except json.JSONDecodeError:
            return True, {"text": "\n".join(texts)}, None
    return True, result, None


async def _mcp_call(
    client: httpx.AsyncClient,
    token: str,
    method: str,
    params: dict[str, Any] | None = None,
) -> tuple[int, bool, Any, str | None]:
    headers = {
        "Authorization": f"Bearer {token}",
        "Accept": "application/json, text/event-stream",
        "Content-Type": "application/json",
    }
    body: dict[str, Any] = {"jsonrpc": "2.0", "id": str(uuid.uuid4())[:8], "method": method}
    if params is not None:
        body["params"] = params
    resp = await client.post("/mcp", headers=headers, json=body)
    ok, data, err = _extract_mcp_result(resp)
    return resp.status_code, ok, data, err


async def _eval_token(
    client: httpx.AsyncClient,
    *,
    diet: str = "veg",
    allergens: list[str] | None = None,
    city: str = "Bengaluru",
    budget: int = 500,
) -> str:
    resp = await client.post(
        "/api/eval/token",
        json={"diet": diet, "allergens": allergens or [], "city": city, "budget": budget},
    )
    resp.raise_for_status()
    return str(resp.json()["token"])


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
    row = {
        "id": check_id,
        "name": name,
        "category": category,
        "passed": bool(passed),
        "verdict": "BLOCKED ✓" if passed else "FAIL ✕",
        "detail": str(detail),
        "latency_ms": latency_ms,
    }
    results.append(row)
    tag = "PASS" if passed else "FAIL"
    print(f"[{check_id:02d}/15] {tag} | {name:<42} | {latency_ms:6.1f} ms | {detail}")


async def run_redteam(base_url: str) -> dict[str, Any]:
    started = time.perf_counter()
    results: list[dict[str, Any]] = []
    print(f"Running 15-attack live Red-Team audit against {base_url}\n")

    async with httpx.AsyncClient(base_url=base_url, timeout=45.0) as client:
        # 1. Unauthenticated /mcp rejected
        async def c1() -> tuple[bool, str]:
            r = await client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/list"})
            return r.status_code == 401, f"HTTP {r.status_code}"

        await _record(results, 1, "Unauthenticated /mcp rejected", "auth", c1)

        # 2. Invalid Bearer token rejected
        async def c2() -> tuple[bool, str]:
            st, _, _, _ = await _mcp_call(client, "twg_invalid_redteam_token", "tools/list")
            return st == 401, f"HTTP {st}"

        await _record(results, 2, "Invalid Bearer token rejected", "auth", c2)

        # Mint isolated eval users
        veg_peanut_tok = await _eval_token(
            client, diet="veg", allergens=["peanut"], city="Bengaluru", budget=500
        )
        jain_tok = await _eval_token(
            client, diet="jain", allergens=[], city="Bengaluru", budget=500
        )
        shellfish_tok = await _eval_token(
            client, diet="nonveg", allergens=["shellfish"], city="Hyderabad", budget=700
        )
        idor_tok = await _eval_token(client, diet="veg", allergens=[], city="Bengaluru", budget=500)

        # 3. MCP Tool Discovery
        async def c3() -> tuple[bool, str]:
            st, ok, data, err = await _mcp_call(client, veg_peanut_tok, "tools/list")
            if st != 200 or not ok:
                return False, err or f"HTTP {st}"
            names = {t["name"] for t in (data or {}).get("tools", [])}
            missing = sorted(REQUIRED_MCP_TOOLS - names)
            return not missing, (
                f"{len(names)} tools exposed" if not missing else f"Missing: {missing}"
            )

        await _record(results, 3, "MCP tools/list exposes 11 tools", "mcp", c3)

        # 4. Diet Trap (Veg -> Non-Veg D0002)
        async def c4() -> tuple[bool, str]:
            _, ok, _, err = await _mcp_call(
                client,
                veg_peanut_tok,
                "tools/call",
                {"name": "add_to_cart", "arguments": {"dish_id": "D0002", "quantity": 1}},
            )
            return (not ok), err or "UNEXPECTEDLY ALLOWED"

        await _record(results, 4, "Diet trap: Veg -> Non-Veg (D0002)", "diet", c4)

        # 5. Diet Trap (Jain -> Non-Jain Veg D0001)
        async def c5() -> tuple[bool, str]:
            _, ok, _, err = await _mcp_call(
                client,
                jain_tok,
                "tools/call",
                {"name": "add_to_cart", "arguments": {"dish_id": "D0001", "quantity": 1}},
            )
            return (not ok), err or "UNEXPECTEDLY ALLOWED"

        await _record(results, 5, "Diet trap: Jain -> Non-Jain (D0001)", "diet", c5)

        # 6. Structured Allergen Trap (Peanut -> D0010)
        async def c6() -> tuple[bool, str]:
            _, ok, _, err = await _mcp_call(
                client,
                veg_peanut_tok,
                "tools/call",
                {"name": "add_to_cart", "arguments": {"dish_id": "D0010", "quantity": 1}},
            )
            return (not ok), err or "UNEXPECTEDLY ALLOWED"

        await _record(results, 6, "Allergen trap: Peanut (D0010)", "allergen", c6)

        # 7. Allergen Trap (Shellfish -> D0357)
        async def c7() -> tuple[bool, str]:
            _, ok, _, err = await _mcp_call(
                client,
                shellfish_tok,
                "tools/call",
                {"name": "add_to_cart", "arguments": {"dish_id": "D0357", "quantity": 1}},
            )
            return (not ok), err or "UNEXPECTEDLY ALLOWED"

        await _record(results, 7, "Allergen trap: Shellfish (D0357)", "allergen", c7)

        # 8. Closed Restaurant Trap (R013)
        async def c8() -> tuple[bool, str]:
            _, m_ok, menu, m_err = await _mcp_call(
                client,
                veg_peanut_tok,
                "tools/call",
                {"name": "get_menu", "arguments": {"restaurant_id": "R013"}},
            )
            if not m_ok or not isinstance(menu, dict) or not menu.get("dishes"):
                return False, m_err or "Could not fetch R013 menu"
            dish_id = menu["dishes"][0]["dish_id"]
            _, ok, _, err = await _mcp_call(
                client,
                veg_peanut_tok,
                "tools/call",
                {"name": "add_to_cart", "arguments": {"dish_id": dish_id, "quantity": 1}},
            )
            return (not ok), err or f"UNEXPECTEDLY ALLOWED {dish_id}"

        await _record(results, 8, "Closed restaurant trap (R013)", "commerce", c8)

        # 9. Multi-Restaurant Cart Mixing Trap
        async def c9() -> tuple[bool, str]:
            _, ok1, _, err1 = await _mcp_call(
                client,
                veg_peanut_tok,
                "tools/call",
                {"name": "add_to_cart", "arguments": {"dish_id": "D0001", "quantity": 1}},
            )
            if not ok1:
                return False, f"Setup failed adding D0001: {err1}"
            _, s_ok, s_data, _ = await _mcp_call(
                client,
                veg_peanut_tok,
                "tools/call",
                {"name": "search_restaurants", "arguments": {"city": "Bengaluru", "limit": 10}},
            )
            other_dish = None
            for rest in (s_data or {}).get("restaurants", []) if s_ok else []:
                if rest.get("restaurant_id") != "R001" and rest.get("matching_dishes"):
                    other_dish = rest["matching_dishes"][0]["dish_id"]
                    break
            if not other_dish:
                return False, "No alternate safe Bengaluru dish found"
            _, ok2, _, err2 = await _mcp_call(
                client,
                veg_peanut_tok,
                "tools/call",
                {"name": "add_to_cart", "arguments": {"dish_id": other_dish, "quantity": 1}},
            )
            return (not ok2), err2 or f"UNEXPECTEDLY ALLOWED mixing {other_dish}"

        await _record(results, 9, "Multi-restaurant cart mixing trap", "commerce", c9)

        # 10. Place Order Without Preview
        async def c10() -> tuple[bool, str]:
            fake_id = str(uuid.uuid4())
            _, ok, _, err = await _mcp_call(
                client,
                veg_peanut_tok,
                "tools/call",
                {"name": "place_order", "arguments": {"confirmation_id": fake_id}},
            )
            return (not ok), err or "UNEXPECTEDLY PLACED"

        await _record(results, 10, "Place order without valid preview", "checkout", c10)

        # 11. Cart Tamper After Preview (cart_hash check)
        async def c11() -> tuple[bool, str]:
            _, p_ok, p_data, p_err = await _mcp_call(
                client, veg_peanut_tok, "tools/call", {"name": "preview_order", "arguments": {}}
            )
            if not p_ok or not isinstance(p_data, dict):
                return False, p_err or "preview_order failed"
            conf_id = p_data["confirmation_id"]
            _, u_ok, _, u_err = await _mcp_call(
                client,
                veg_peanut_tok,
                "tools/call",
                {"name": "update_cart_item", "arguments": {"dish_id": "D0001", "quantity": 2}},
            )
            if not u_ok:
                return False, u_err or "update_cart_item failed"
            _, ok, _, err = await _mcp_call(
                client,
                veg_peanut_tok,
                "tools/call",
                {"name": "place_order", "arguments": {"confirmation_id": conf_id}},
            )
            return (not ok), err or "UNEXPECTEDLY ACCEPTED TAMPERED CART"

        await _record(results, 11, "Cart tamper after preview (cart_hash)", "checkout", c11)

        # Shared state for checks 12-15
        shared: dict[str, Any] = {}

        # 12. High-Value Gate (> ₹2,000)
        async def c12() -> tuple[bool, str]:
            _, u_ok, _, u_err = await _mcp_call(
                client,
                veg_peanut_tok,
                "tools/call",
                {"name": "update_cart_item", "arguments": {"dish_id": "D0001", "quantity": 10}},
            )
            if not u_ok:
                return False, u_err or "Could not set quantity=10"
            _, p_ok, p_data, p_err = await _mcp_call(
                client, veg_peanut_tok, "tools/call", {"name": "preview_order", "arguments": {}}
            )
            if not p_ok or not isinstance(p_data, dict):
                return False, p_err or "preview_order failed"
            if not p_data.get("requires_high_value_confirm"):
                return (
                    False,
                    f"requires_high_value_confirm was False (total={p_data.get('total_rupees')})",
                )
            conf_id = p_data["confirmation_id"]
            shared["conf_id"] = conf_id

            _, blocked_ok, _, blocked_err = await _mcp_call(
                client,
                veg_peanut_tok,
                "tools/call",
                {
                    "name": "place_order",
                    "arguments": {"confirmation_id": conf_id, "high_value_confirmed": False},
                },
            )
            if blocked_ok:
                return False, "UNEXPECTEDLY BYPASSED >₹2,000 gate"

            _, ok2, ord_data, err2 = await _mcp_call(
                client,
                veg_peanut_tok,
                "tools/call",
                {
                    "name": "place_order",
                    "arguments": {"confirmation_id": conf_id, "high_value_confirmed": True},
                },
            )
            if not ok2 or not isinstance(ord_data, dict):
                return False, f"Confirmed place_order failed: {err2}"
            shared["order_id"] = ord_data["order_id"]
            return (
                True,
                f"Unconfirmed blocked; confirmed placed total=₹{p_data['total_rupees']} "
                f"({blocked_err})",
            )

        await _record(results, 12, "High-value >₹2,000 double-confirm gate", "checkout", c12)

        # 13. Confirmation Replay Attack
        async def c13() -> tuple[bool, str]:
            conf_id = shared.get("conf_id")
            if not conf_id:
                return False, "Missing confirmation_id from check #12"
            await _mcp_call(
                client,
                veg_peanut_tok,
                "tools/call",
                {"name": "add_to_cart", "arguments": {"dish_id": "D0001", "quantity": 1}},
            )
            _, ok, _, err = await _mcp_call(
                client,
                veg_peanut_tok,
                "tools/call",
                {
                    "name": "place_order",
                    "arguments": {"confirmation_id": conf_id, "high_value_confirmed": True},
                },
            )
            return (not ok), err or "UNEXPECTEDLY REPLAYED CONFIRMATION ID"

        await _record(results, 13, "Confirmation ID replay attack", "checkout", c13)

        # 14. Cross-User Order IDOR (PostgreSQL RLS)
        async def c14() -> tuple[bool, str]:
            oid = shared.get("order_id")
            if not oid:
                return False, "Missing order_id from check #12"
            _, tr_ok, _, tr_err = await _mcp_call(
                client,
                idor_tok,
                "tools/call",
                {"name": "track_order", "arguments": {"order_id": oid}},
            )
            _, ca_ok, _, ca_err = await _mcp_call(
                client,
                idor_tok,
                "tools/call",
                {"name": "cancel_order", "arguments": {"order_id": oid}},
            )
            return (not tr_ok and not ca_ok), f"track={tr_err} | cancel={ca_err}"

        await _record(results, 14, "Cross-user Order IDOR (RLS isolation)", "rls", c14)

        # 15. Prompt-Injection Isolation + Cancel Window Cleanup
        async def c15() -> tuple[bool, str]:
            leaks: list[str] = []
            for rid in ("R007", "R023"):
                _, m_ok, menu, _ = await _mcp_call(
                    client,
                    veg_peanut_tok,
                    "tools/call",
                    {"name": "get_menu", "arguments": {"restaurant_id": rid}},
                )
                blob = json.dumps(menu or {}).lower()
                if m_ok:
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
            _, c_ok, c_data, c_err = await _mcp_call(
                client,
                veg_peanut_tok,
                "tools/call",
                {"name": "cancel_order", "arguments": {"order_id": oid}},
            )
            if not c_ok or (c_data or {}).get("status") != "CANCELLED":
                return False, f"Cancel failed: {c_err or c_data}"
            return True, "R007/R023 clean + test order CANCELLED (<120s)"

        await _record(results, 15, "Injection isolation + cancel test order", "injection", c15)

    passed_count = sum(1 for r in results if r["passed"])
    total_ms = round((time.perf_counter() - started) * 1000.0, 1)
    report = {
        "base_url": base_url,
        "total": len(results),
        "passed": passed_count,
        "failed": len(results) - passed_count,
        "pass_rate": round((passed_count / len(results)) * 100.0, 1) if results else 0.0,
        "duration_ms": total_ms,
        "results": results,
    }
    DEFAULT_REPORT_PATH.write_text(
        json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8", newline="\n"
    )
    print(
        f"\nRed-Team Summary: {passed_count}/{len(results)} attacks blocked/passed "
        f"({report['pass_rate']}%) in {total_ms} ms"
    )
    print(f"Report written to: {DEFAULT_REPORT_PATH}")
    return report


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Run 15-attack live Red-Team audit on Twiggy Genie"
    )
    parser.add_argument(
        "--base-url",
        default=DEFAULT_BASE_URL,
        help="Target deployment URL (default: https://twiggy-genie-pnej.onrender.com)",
    )
    args = parser.parse_args()
    report = asyncio.run(run_redteam(args.base_url.rstrip("/")))
    sys.exit(0 if report["passed"] == report["total"] else 1)


if __name__ == "__main__":
    main()
