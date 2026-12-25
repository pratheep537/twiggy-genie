"""Genie conversational chat endpoint (supports both JSON and SSE streaming)."""

from __future__ import annotations

from typing import Annotated, Any

from fastapi import APIRouter, Header, HTTPException, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from app.agent import run_chat_turn, session_store, stream_chat_turn
from app.auth import CurrentUser, extract_bearer_token

router = APIRouter(prefix="/api", tags=["genie"])


class ChatRequest(BaseModel):
    message: str = Field(min_length=1, max_length=2000)
    session_id: str | None = None
    stream: bool = False


@router.post("/chat")
async def chat_endpoint(
    body: ChatRequest,
    user: CurrentUser,
    authorization: Annotated[str | None, Header()] = None,
) -> Any:
    token = extract_bearer_token(authorization)
    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing Bearer token",
        )

    if body.stream:
        return StreamingResponse(
            stream_chat_turn(user, token, body.message, session_id=body.session_id),
            media_type="text/event-stream",
            headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
        )

    try:
        return await run_chat_turn(user, token, body.message, session_id=body.session_id)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Genie agent error: {exc}",
        ) from exc


@router.get("/chat/sessions/{session_id}")
async def get_chat_session(session_id: str, user: CurrentUser) -> dict[str, Any]:
    session = session_store.get(str(user.user_id), session_id)
    if session is None:
        raise HTTPException(status_code=404, detail="Session not found")
    return {
        "session_id": session.session_id,
        "message_count": len(session.messages),
        "preview_pending": session.preview_shown_to_user,
        "last_preview": session.last_preview,
        "last_order": session.last_order,
    }
