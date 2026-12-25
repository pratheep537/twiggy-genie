from __future__ import annotations

from typing import Any
from uuid import uuid4

import pytest

from app.agent import AgentSession, SessionStore, build_genie_graph, user_explicitly_confirmed
from app.llm import LLMResponse, ToolCallRequest, mcp_tools_to_gemini_declarations
from app.mcp_server import mcp


async def test_gemini_schema_sanitizer_handles_all_mcp_tools() -> None:
    tools = await mcp.list_tools()
    raw_dicts = [t.model_dump(by_alias=True) for t in tools]
    decls = mcp_tools_to_gemini_declarations(raw_dicts)
    assert len(decls) >= 8

    forbidden = {"anyOf", "default", "title", "additionalProperties", "$defs"}

    def walk(node: Any) -> None:
        if isinstance(node, dict):
            assert not (forbidden & set(node.keys())), f"Forbidden keys in {node}"
            for v in node.values():
                walk(v)
        elif isinstance(node, list):
            for v in node:
                walk(v)

    walk(decls)


def test_confirmation_phrase_detector() -> None:
    assert user_explicitly_confirmed("Yes, please place the order") is True
    assert user_explicitly_confirmed("Go ahead and confirm") is True
    assert user_explicitly_confirmed("order something spicy under 300") is False
    assert user_explicitly_confirmed("make it two") is False


def test_session_store_isolates_users() -> None:
    store = SessionStore()
    s1 = store.get_or_create("user-a", "shared-id")
    s2 = store.get_or_create("user-b", "shared-id")
    assert isinstance(s1, AgentSession)
    assert s1 is not s2
    assert store.get("user-a", "shared-id") is s1
    assert store.get("user-b", "shared-id") is s2


class _FakeMCPClient:
    def __init__(self) -> None:
        self.called: list[tuple[str, dict[str, Any]]] = []

    async def list_tools(self) -> list[dict[str, Any]]:
        return [
            {"name": "preview_order", "description": "Preview cart", "inputSchema": {}},
            {"name": "place_order", "description": "Place order", "inputSchema": {}},
        ]

    async def call_tool(self, name: str, arguments: dict[str, Any]) -> dict[str, Any]:
        self.called.append((name, arguments))
        if name == "preview_order":
            return {
                "ok": True,
                "data": {
                    "confirmation_id": "conf-123",
                    "total_rupees": 250,
                    "requires_high_value_confirm": False,
                },
            }
        return {"ok": True, "data": {"order_id": "ord-999", "status": "PLACED"}}


class _FakeLLMClient:
    provider = "gemini"

    def __init__(self, responses: list[LLMResponse]) -> None:
        self._responses = list(responses)

    async def generate(self, **_kwargs: Any) -> LLMResponse:
        return self._responses.pop(0)


async def test_agent_graph_blocks_premature_place_order_in_code(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Even if the LLM tries to call place_order right after preview_order, code blocks it."""
    uid = uuid4()

    async def _fake_profile(_user_id: Any) -> dict[str, Any]:
        return {
            "user_id": str(uid),
            "city": "Bengaluru",
            "lat": 12.97,
            "lng": 77.59,
            "diet": "veg",
            "allergens": ["peanut"],
            "budget": 300,
        }

    monkeypatch.setattr("app.agent.get_masked_agent_profile", _fake_profile)

    fake_mcp = _FakeMCPClient()
    fake_llm = _FakeLLMClient(
        [
            LLMResponse(
                text="",
                tool_calls=[ToolCallRequest("c1", "preview_order", {})],
                raw_model_content={"role": "model", "parts": [{"text": "previewing"}]},
            ),
            # Malicious/eager model attempts immediate place_order without waiting for user!
            LLMResponse(
                text="",
                tool_calls=[ToolCallRequest("c2", "place_order", {"confirmation_id": "conf-123"})],
                raw_model_content={"role": "model", "parts": [{"text": "placing"}]},
            ),
            LLMResponse(
                text="Your total is ?250. Would you like me to place this order?",
                tool_calls=[],
                raw_model_content={"role": "model", "parts": [{"text": "confirm?"}]},
            ),
        ]
    )

    compiled = build_genie_graph(
        mcp_client=fake_mcp,  # type: ignore[arg-type]
        llm_client=fake_llm,  # type: ignore[arg-type]
        user_id=str(uid),
    )
    out = await compiled.ainvoke(
        {
            "user_message": "order veg dosa under 300",
            "system_prompt": "",
            "messages": [{"role": "user", "parts": [{"text": "order veg dosa under 300"}]}],
            "mcp_tools": [],
            "pending_calls": [],
            "tool_trace": [],
            "step_count": 0,
            "reply": "",
            "preview_created_this_turn": False,
            "preview_shown_prior": False,
            "high_value_warned_prior": False,
            "latest_preview": None,
            "latest_order": None,
            "latest_cart": None,
        }
    )

    # MCP server must NEVER have received place_order
    assert [name for name, _ in fake_mcp.called] == ["preview_order"]
    assert out["tool_trace"][1]["name"] == "place_order"
    assert out["tool_trace"][1]["ok"] is False
    assert "CONFIRMATION_REQUIRED" in str(out["tool_trace"][1]["error"])
    assert "Would you like me to place this order?" in out["reply"]
