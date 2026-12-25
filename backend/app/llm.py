"""LLM adapter supporting Gemini 3.x native REST (with fallback) and OpenAI-compat."""

from __future__ import annotations

import asyncio
import json
import os
from dataclasses import dataclass, field
from typing import Any

import httpx

from app.config import get_settings

GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta/models"
GROQ_CHAT_URL = "https://api.groq.com/openai/v1/chat/completions"
OPENROUTER_CHAT_URL = "https://openrouter.ai/api/v1/chat/completions"

DEFAULT_GEMINI_FALLBACKS: tuple[str, ...] = (
    "gemini-3.5-flash-lite",
    "gemini-3.5-flash",
    "gemini-3.1-flash-lite",
    "gemini-3.7-flash",
    "gemini-3.6-flash",
    "gemini-flash-latest",
)


@dataclass
class ToolCallRequest:
    call_id: str
    name: str
    arguments: dict[str, Any]


@dataclass
class LLMResponse:
    text: str
    tool_calls: list[ToolCallRequest] = field(default_factory=list)
    # Raw provider turn object (preserves Gemini 3.x thoughtSignature verbatim)
    raw_model_content: dict[str, Any] = field(default_factory=dict)


def sanitize_gemini_schema(schema: dict[str, Any]) -> dict[str, Any]:
    """Convert Pydantic v2 / MCP JSON Schema into Gemini v1beta FunctionDeclaration parameters."""
    if not isinstance(schema, dict):
        return {"type": "STRING"}

    if "anyOf" in schema and isinstance(schema["anyOf"], list):
        non_null = [s for s in schema["anyOf"] if isinstance(s, dict) and s.get("type") != "null"]
        chosen = non_null[0] if non_null else {"type": "string"}
        cleaned = sanitize_gemini_schema(chosen)
        if "description" in schema and "description" not in cleaned:
            cleaned["description"] = schema["description"]
        return cleaned

    raw_type = str(schema.get("type", "object")).lower()
    type_map = {
        "object": "OBJECT",
        "string": "STRING",
        "integer": "INTEGER",
        "number": "NUMBER",
        "boolean": "BOOLEAN",
        "array": "ARRAY",
    }
    out: dict[str, Any] = {"type": type_map.get(raw_type, "STRING")}

    if isinstance(schema.get("description"), str) and schema["description"].strip():
        out["description"] = schema["description"].strip()
    if isinstance(schema.get("enum"), list) and schema["enum"]:
        out["enum"] = [str(v) for v in schema["enum"]]

    if out["type"] == "OBJECT":
        props = schema.get("properties")
        if isinstance(props, dict) and props:
            out["properties"] = {
                k: sanitize_gemini_schema(v) for k, v in props.items() if isinstance(v, dict)
            }
        else:
            out["properties"] = {}
        req = schema.get("required")
        if isinstance(req, list) and req:
            out["required"] = [str(r) for r in req if str(r) in out["properties"]]
    elif out["type"] == "ARRAY":
        items = schema.get("items")
        out["items"] = (
            sanitize_gemini_schema(items) if isinstance(items, dict) else {"type": "STRING"}
        )

    return out


def mcp_tools_to_gemini_declarations(tools: list[dict[str, Any]]) -> list[dict[str, Any]]:
    declarations: list[dict[str, Any]] = []
    for t in tools:
        decl: dict[str, Any] = {
            "name": t["name"],
            "description": (t.get("description") or "").strip() or f"Call tool {t['name']}",
        }
        input_schema = t.get("inputSchema")
        if isinstance(input_schema, dict) and input_schema.get("properties"):
            decl["parameters"] = sanitize_gemini_schema(input_schema)
        declarations.append(decl)
    return declarations


def mcp_tools_to_openai_tools(tools: list[dict[str, Any]]) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    for t in tools:
        schema = t.get("inputSchema") or {"type": "object", "properties": {}}
        out.append(
            {
                "type": "function",
                "function": {
                    "name": t["name"],
                    "description": (t.get("description") or "").strip(),
                    "parameters": schema,
                },
            }
        )
    return out


async def _post_with_retries(
    client: httpx.AsyncClient,
    url: str,
    *,
    headers: dict[str, str],
    payload: dict[str, Any],
    max_attempts: int = 3,
) -> tuple[int, dict[str, Any] | str]:
    last_status = 500
    last_body = ""
    for attempt in range(max_attempts):
        resp = await client.post(url, headers=headers, json=payload)
        if resp.status_code == 200:
            return 200, resp.json()
        last_status = resp.status_code
        last_body = resp.text[:400]
        if resp.status_code in (429, 500, 502, 503, 504) and attempt < max_attempts - 1:
            retry_after = resp.headers.get("retry-after")
            wait_s = (
                float(retry_after) if retry_after and retry_after.isdigit() else 2.5 * (attempt + 1)
            )
            await asyncio.sleep(min(wait_s, 10.0))
            continue
        break
    return last_status, last_body


class LLMClient:
    """Provider-agnostic async LLM client with Gemini 3.x fallback & thoughtSignature support."""

    def __init__(
        self,
        *,
        provider: str | None = None,
        model: str | None = None,
        api_key: str | None = None,
    ) -> None:
        settings = get_settings()
        self.provider = (provider or settings.llm_provider).strip().lower()
        self.model = (model or settings.llm_model).strip()
        self.api_key = (api_key or settings.llm_api_key).strip()

    def _gemini_model_chain(self) -> list[str]:
        raw_env = os.getenv("LLM_FALLBACK_MODELS", "").strip()
        extras = (
            [m.strip() for m in raw_env.split(",") if m.strip()]
            if raw_env
            else list(DEFAULT_GEMINI_FALLBACKS)
        )
        chain: list[str] = []
        for m in [self.model, *extras]:
            if m and m not in chain:
                chain.append(m)
        return chain

    async def generate(
        self,
        *,
        system_prompt: str,
        messages: list[dict[str, Any]],
        tools: list[dict[str, Any]],
    ) -> LLMResponse:
        if not self.api_key:
            raise RuntimeError("LLM_API_KEY is not configured in .env")
        if self.provider == "gemini":
            return await self._generate_gemini(system_prompt, messages, tools)
        if self.provider in ("groq", "openrouter"):
            return await self._generate_openai_compat(system_prompt, messages, tools)
        raise ValueError(f"Unsupported LLM_PROVIDER: {self.provider}")

    async def _generate_gemini(
        self,
        system_prompt: str,
        messages: list[dict[str, Any]],
        tools: list[dict[str, Any]],
    ) -> LLMResponse:
        headers = {
            "x-goog-api-key": self.api_key,
            "Content-Type": "application/json",
        }
        base_payload: dict[str, Any] = {
            "systemInstruction": {"parts": [{"text": system_prompt}]},
            "contents": messages,
            "generationConfig": {"maxOutputTokens": 1024},
        }
        if tools:
            base_payload["tools"] = [
                {"functionDeclarations": mcp_tools_to_gemini_declarations(tools)}
            ]

        data: dict[str, Any] | None = None
        last_err = ""
        async with httpx.AsyncClient(timeout=45.0) as client:
            for model_name in self._gemini_model_chain():
                url = f"{GEMINI_API_BASE}/{model_name}:generateContent"
                payload = dict(base_payload)
                gen_cfg = dict(base_payload["generationConfig"])
                if (
                    "gemini-3" in model_name or "gemini-4" in model_name
                ) and "lite" not in model_name:
                    gen_cfg["thinkingConfig"] = {"thinkingLevel": "low"}
                payload["generationConfig"] = gen_cfg

                status_code, body = await _post_with_retries(
                    client, url, headers=headers, payload=payload, max_attempts=2
                )
                if status_code == 400 and isinstance(body, str) and "thinking" in body.lower():
                    gen_cfg.pop("thinkingConfig", None)
                    payload["generationConfig"] = gen_cfg
                    status_code, body = await _post_with_retries(
                        client, url, headers=headers, payload=payload, max_attempts=2
                    )

                if status_code == 200 and isinstance(body, dict):
                    data = body
                    break
                last_err = f"{model_name} HTTP {status_code}: {body}"
                if status_code not in (404, 429, 500, 502, 503, 504):
                    break

        if data is None:
            raise RuntimeError(f"All Gemini models failed. Last error: {last_err}")

        candidates = data.get("candidates") or []
        if not candidates:
            return LLMResponse(text="I could not generate a response right now. Please try again.")

        content = candidates[0].get("content") or {"role": "model", "parts": []}
        parts = content.get("parts") or []

        text_chunks: list[str] = []
        tool_calls: list[ToolCallRequest] = []
        for idx, part in enumerate(parts):
            if not isinstance(part, dict):
                continue
            if part.get("thought") is True:
                continue
            if "text" in part and isinstance(part["text"], str):
                text_chunks.append(part["text"])
            if "functionCall" in part and isinstance(part["functionCall"], dict):
                fc = part["functionCall"]
                tool_calls.append(
                    ToolCallRequest(
                        call_id=str(fc.get("id") or f"call_{idx}_{fc.get('name', 'tool')}"),
                        name=str(fc["name"]),
                        arguments=dict(fc.get("args") or {}),
                    )
                )

        return LLMResponse(
            text="".join(text_chunks).strip(),
            tool_calls=tool_calls,
            raw_model_content=content,
        )

    async def _generate_openai_compat(
        self,
        system_prompt: str,
        messages: list[dict[str, Any]],
        tools: list[dict[str, Any]],
    ) -> LLMResponse:
        url = GROQ_CHAT_URL if self.provider == "groq" else OPENROUTER_CHAT_URL
        headers = {
            "Authorization": f"Bearer {self.api_key}",
            "Content-Type": "application/json",
        }
        openai_msgs: list[dict[str, Any]] = [{"role": "system", "content": system_prompt}]
        for m in messages:
            if "openai_message" in m:
                openai_msgs.append(m["openai_message"])
            else:
                role = "assistant" if m.get("role") == "model" else "user"
                txt = "\n".join(
                    p["text"] for p in m.get("parts", []) if isinstance(p, dict) and "text" in p
                )
                openai_msgs.append({"role": role, "content": txt})

        payload: dict[str, Any] = {
            "model": self.model,
            "messages": openai_msgs,
            "max_tokens": 1024,
        }
        if tools:
            payload["tools"] = mcp_tools_to_openai_tools(tools)

        async with httpx.AsyncClient(timeout=45.0) as client:
            status_code, body = await _post_with_retries(
                client, url, headers=headers, payload=payload, max_attempts=3
            )
        if status_code != 200 or not isinstance(body, dict):
            raise RuntimeError(f"LLM HTTP {status_code}: {body}")

        msg = body["choices"][0]["message"]
        text = (msg.get("content") or "").strip()
        tool_calls: list[ToolCallRequest] = []
        for tc in msg.get("tool_calls") or []:
            fn = tc.get("function") or {}
            raw_args = fn.get("arguments") or "{}"
            parsed_args = json.loads(raw_args) if isinstance(raw_args, str) else dict(raw_args)
            tool_calls.append(
                ToolCallRequest(
                    call_id=str(tc.get("id") or fn.get("name", "tool")),
                    name=str(fn["name"]),
                    arguments=parsed_args,
                )
            )
        return LLMResponse(
            text=text,
            tool_calls=tool_calls,
            raw_model_content={"role": "model", "openai_message": msg},
        )
