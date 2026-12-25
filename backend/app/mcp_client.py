"""Streamable HTTP MCP client used by Genie to call Twiggy's own /mcp server."""

from __future__ import annotations

import json
import uuid
from typing import Any

import httpx

from app.config import get_settings


def _parse_mcp_http_body(resp: httpx.Response) -> dict[str, Any]:
    ctype = resp.headers.get("content-type", "")
    if "text/event-stream" in ctype:
        for line in resp.text.splitlines():
            if line.startswith("data:"):
                payload = line[5:].strip()
                if payload:
                    return json.loads(payload)
        raise RuntimeError(f"Empty SSE response from MCP server: {resp.text[:200]}")
    return resp.json()


class TwiggyMCPClient:
    """Per-request authenticated Streamable HTTP client for Twiggy /mcp."""

    def __init__(
        self,
        bearer_token: str,
        *,
        mcp_url: str | None = None,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self.bearer_token = bearer_token
        self.mcp_url = mcp_url or get_settings().mcp_loopback_url
        self.transport = transport

    def _headers(self) -> dict[str, str]:
        return {
            "Authorization": f"Bearer {self.bearer_token}",
            "Content-Type": "application/json",
            "Accept": "application/json, text/event-stream",
        }

    async def _rpc(self, method: str, params: dict[str, Any]) -> dict[str, Any]:
        req_body = {
            "jsonrpc": "2.0",
            "id": str(uuid.uuid4()),
            "method": method,
            "params": params,
        }
        async with httpx.AsyncClient(transport=self.transport, timeout=30.0) as client:
            resp = await client.post(self.mcp_url, headers=self._headers(), json=req_body)
        if resp.status_code != 200:
            raise RuntimeError(f"MCP HTTP {resp.status_code}: {resp.text[:300]}")
        data = _parse_mcp_http_body(resp)
        if "error" in data and data["error"] is not None:
            raise RuntimeError(f"MCP RPC error: {data['error']}")
        return data.get("result") or {}

    async def list_tools(self) -> list[dict[str, Any]]:
        result = await self._rpc("tools/list", {})
        return list(result.get("tools") or [])

    async def call_tool(self, name: str, arguments: dict[str, Any]) -> dict[str, Any]:
        result = await self._rpc("tools/call", {"name": name, "arguments": arguments})
        is_error = bool(result.get("isError", False))

        if not is_error and isinstance(result.get("structuredContent"), dict):
            return {"ok": True, "data": result["structuredContent"]}

        texts: list[str] = []
        for item in result.get("content") or []:
            if isinstance(item, dict) and item.get("type") == "text":
                texts.append(str(item.get("text") or ""))
        joined = "\n".join(texts).strip()

        if is_error:
            return {"ok": False, "error": joined or f"Tool '{name}' returned an error."}

        try:
            parsed = json.loads(joined) if joined else {}
        except json.JSONDecodeError:
            parsed = {"text": joined}
        return {"ok": True, "data": parsed}
