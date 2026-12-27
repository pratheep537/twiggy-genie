"""Multimodal Voice-to-Text & Vision Photo-to-Order API (single Gemini LLM_API_KEY)."""

from __future__ import annotations

from typing import Annotated, Any

from fastapi import APIRouter, File, Form, HTTPException, UploadFile, status

from app.auth import CurrentUser
from app.llm import extract_order_intent_from_image, transcribe_audio_with_gemini

router = APIRouter(prefix="/api", tags=["multimodal"])

MAX_AUDIO_BYTES = 3 * 1024 * 1024  # 3 MB cap
MAX_IMAGE_BYTES = 2 * 1024 * 1024  # 2 MB cap

ALLOWED_AUDIO_MIME_PREFIXES = (
    "audio/webm",
    "audio/ogg",
    "audio/mp4",
    "audio/mpeg",
    "audio/wav",
    "audio/x-wav",
    "audio/x-m4a",
)

ALLOWED_IMAGE_MIMES = {
    "image/jpeg",
    "image/jpg",
    "image/png",
    "image/webp",
}


@router.post("/voice/transcribe")
async def transcribe_voice_endpoint(
    user: CurrentUser,
    audio: Annotated[UploadFile, File(...)],
    city: Annotated[str | None, Form()] = None,
) -> dict[str, Any]:
    """Transcribe short Indian code-mixed audio via Gemini Flash inline_data."""
    raw_mime = (audio.content_type or "").split(";", 1)[0].strip().lower()
    if not any(raw_mime.startswith(p) for p in ALLOWED_AUDIO_MIME_PREFIXES):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Unsupported audio type '{raw_mime or 'unknown'}'. Use webm/ogg/mp4/mpeg/wav.",
        )

    data = await audio.read(MAX_AUDIO_BYTES + 1)
    if not data:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Audio clip is empty.",
        )
    if len(data) > MAX_AUDIO_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail="Audio clip exceeds the 3 MB limit.",
        )

    try:
        transcript = await transcribe_audio_with_gemini(data, raw_mime, city=(city or user.city))
    except RuntimeError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=str(exc),
        ) from exc

    if not transcript.strip():
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Could not hear any speech in that clip. Please try again.",
        )
    return {"transcript": transcript.strip(), "provider": "gemini"}


@router.post("/vision/extract")
async def extract_vision_endpoint(
    user: CurrentUser,
    image: Annotated[UploadFile, File(...)],
    city: Annotated[str | None, Form()] = None,
) -> dict[str, Any]:
    """Extract safe ordering intent from a photo (ignores embedded prompt injections)."""
    raw_mime = (image.content_type or "").split(";", 1)[0].strip().lower()
    if raw_mime not in ALLOWED_IMAGE_MIMES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Unsupported image type '{raw_mime or 'unknown'}'. Use JPEG, PNG, or WebP.",
        )
    if raw_mime == "image/jpg":
        raw_mime = "image/jpeg"

    data = await image.read(MAX_IMAGE_BYTES + 1)
    if not data:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Uploaded image is empty.",
        )
    if len(data) > MAX_IMAGE_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail="Image exceeds the 2 MB limit (client compresses to < 500 KB).",
        )

    try:
        result = await extract_order_intent_from_image(data, raw_mime, city=(city or user.city))
    except RuntimeError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=str(exc),
        ) from exc

    return {
        "is_food_or_order": bool(result.get("is_food_or_order")),
        "extracted_prompt": str(result.get("extracted_prompt") or ""),
        "detected_items": list(result.get("detected_items") or []),
        "summary": str(result.get("summary") or ""),
        "rejection_reason": result.get("rejection_reason"),
        "provider": "gemini",
    }
