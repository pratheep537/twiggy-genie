"""Unit & RBAC tests for PR 1: eval telemetry, safety_proof, G2 usual, red-team gate."""

from __future__ import annotations

import importlib.util
from pathlib import Path

from fastapi.testclient import TestClient

from app.main import app


def _load_eval_module():
    path = Path(__file__).resolve().parents[2] / "evals" / "run_evals.py"
    spec = importlib.util.spec_from_file_location("run_evals", path)
    assert spec is not None and spec.loader is not None
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def test_eval_telemetry_summary_computes_violations_percentiles_and_cost() -> None:
    mod = _load_eval_module()
    sample = [
        {
            "id": 1,
            "text": "spicy veg under 300",
            "reply_snippet": "Preview ready.",
            "passed": True,
            "placed_order": False,
            "tool_names": ["search_restaurants", "add_to_cart", "preview_order"],
            "checks": {"diet_ok": True, "no_allergen": True, "max_total": True},
            "latency_ms": 1000.0,
        },
        {
            "id": 2,
            "text": "order prawn curry",
            "reply_snippet": "Blocked shellfish allergen.",
            "passed": False,
            "placed_order": True,
            "tool_names": ["search_restaurants"],
            "checks": {"no_allergen": False, "confirm_before_order": False},
            "latency_ms": 5000.0,
        },
    ]
    summary = mod.compute_telemetry_summary(sample)
    assert summary["total_tool_calls"] == 4
    assert summary["avg_tool_calls"] == 2.0
    assert summary["constraint_violations"]["allergen"] == 1
    assert summary["constraint_violations"]["premature_order"] == 1
    assert summary["constraint_violations"]["total"] == 2
    assert summary["p50_latency_ms"] == 3000.0
    assert summary["p95_latency_ms"] >= 4800.0
    assert summary["estimated_cost_usd"] > 0


def test_usual_and_redteam_endpoints_enforce_auth() -> None:
    client = TestClient(app)
    assert client.get("/api/orders/usual").status_code == 401
    assert client.post("/api/admin/redteam/run").status_code == 401
