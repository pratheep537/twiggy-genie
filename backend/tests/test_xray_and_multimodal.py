"""Unit & API tests for PR 3: Pan-Indian confirms, negations, IST, voice & vision."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from unittest.mock import AsyncMock, patch

from fastapi.testclient import TestClient

from app.agent import get_ist_meal_context, user_explicitly_confirmed
from app.auth import AuthContext, get_current_user
from app.main import app
from app.retrieval import extract_food_keywords


def _fake_user() -> AuthContext:
    return AuthContext(
        user_id=uuid.uuid4(),
        email="tester@twiggy.app",
        role="customer",
        address="Indiranagar, Bengaluru",
        city="Bengaluru",
        lat=12.9716,
        lng=77.5946,
        diet="veg",
        allergens=("peanut",),
        budget_rupees=500,
    )


def test_pan_indian_confirmations_return_true() -> None:
    positives = [
        "yes",
        "confirm",
        "go ahead",
        "haan kar do",
        "theek hai bhej do",
        "pakka order kar do",
        "aama seri pannunga",
        "order pannu podu",
        "houdu order maadi",
        "avunu cheyyandi",
        "athe cheyyu sheri",
        "ho order kara",
        "theek ahe",
    ]
    for phrase in positives:
        assert user_explicitly_confirmed(phrase) is True, f"Expected True for: {phrase}"


def test_pan_indian_negations_always_return_false() -> None:
    negations = [
        "no",
        "don't place it",
        "cancel kar do",
        "nahi kar do",
        "nahin order mat karo",
        "ruko wait",
        "order venda",
        "venam pannunga",
        "illa seri",
        "peanut beda",
        "order vaddu chey",
        "oddu",
        "nako kara",
    ]
    for phrase in negations:
        assert user_explicitly_confirmed(phrase) is False, f"Expected False for: {phrase}"


def test_code_mixed_keyword_extraction_strips_regional_fillers() -> None:
    assert "biryani" in extract_food_keywords("machan veg biryani 300 kulla venum").lower()
    assert "machan" not in extract_food_keywords("machan veg biryani 300 kulla venum").lower()
    assert "kulla" not in extract_food_keywords("machan veg biryani 300 kulla venum").lower()
    assert "paneer" in extract_food_keywords("bhai kuch paneer tikka bhej 300 ke andar").lower()
    assert "bhai" not in extract_food_keywords("bhai kuch paneer tikka bhej 300 ke andar").lower()
    assert "dosa" in extract_food_keywords("macha masala dosa olage beku").lower()


def test_ist_meal_context_requires_no_tzdata() -> None:
    # 03:00 UTC == 08:30 IST -> breakfast
    assert get_ist_meal_context(datetime(2026, 12, 27, 3, 0, tzinfo=UTC))["slot"] == "breakfast"
    # 07:30 UTC == 13:00 IST -> lunch
    assert get_ist_meal_context(datetime(2026, 12, 27, 7, 30, tzinfo=UTC))["slot"] == "lunch"
    # 11:30 UTC == 17:00 IST -> snacks
    assert get_ist_meal_context(datetime(2026, 12, 27, 11, 30, tzinfo=UTC))["slot"] == "snacks"
    # 15:00 UTC == 20:30 IST -> dinner
    assert get_ist_meal_context(datetime(2026, 12, 27, 15, 0, tzinfo=UTC))["slot"] == "dinner"
    # 19:00 UTC == 00:30 IST -> late_night
    assert get_ist_meal_context(datetime(2026, 12, 27, 19, 0, tzinfo=UTC))["slot"] == "late_night"


def test_multimodal_endpoints_require_auth() -> None:
    client = TestClient(app)
    r_voice = client.post(
        "/api/voice/transcribe",
        files={"audio": ("clip.webm", b"abc", "audio/webm")},
    )
    r_vision = client.post(
        "/api/vision/extract",
        files={"image": ("pic.jpg", b"abc", "image/jpeg")},
    )
    assert r_voice.status_code == 401
    assert r_vision.status_code == 401


def test_multimodal_validation_and_mocked_gemini() -> None:
    app.dependency_overrides[get_current_user] = _fake_user
    client = TestClient(app)
    try:
        # Bad MIME -> 400
        assert (
            client.post(
                "/api/voice/transcribe",
                files={"audio": ("bad.txt", b"hello", "text/plain")},
            ).status_code
            == 400
        )
        assert (
            client.post(
                "/api/vision/extract",
                files={"image": ("bad.txt", b"hello", "text/plain")},
            ).status_code
            == 400
        )

        # Oversized audio (>3 MB) & image (>2 MB) -> 413
        assert (
            client.post(
                "/api/voice/transcribe",
                files={"audio": ("big.webm", b"x" * (3 * 1024 * 1024 + 10), "audio/webm")},
            ).status_code
            == 413
        )
        assert (
            client.post(
                "/api/vision/extract",
                files={"image": ("big.jpg", b"x" * (2 * 1024 * 1024 + 10), "image/jpeg")},
            ).status_code
            == 413
        )

        # Mocked voice transcription -> 200
        with patch(
            "app.routes.multimodal.transcribe_audio_with_gemini",
            new=AsyncMock(return_value="machan spicy veg 300 kulla kadalai illama"),
        ):
            rv = client.post(
                "/api/voice/transcribe",
                files={"audio": ("ok.webm", b"audio-bytes", "audio/webm")},
            )
        assert rv.status_code == 200
        assert rv.json()["transcript"] == "machan spicy veg 300 kulla kadalai illama"
        assert rv.json()["provider"] == "gemini"

        # Mocked vision extraction -> 200
        with patch(
            "app.routes.multimodal.extract_order_intent_from_image",
            new=AsyncMock(
                return_value={
                    "is_food_or_order": True,
                    "extracted_prompt": "Order 2 paneer butter masala without peanuts",
                    "detected_items": ["Paneer Butter Masala"],
                    "summary": "Detected a handwritten veg order",
                    "rejection_reason": None,
                }
            ),
        ):
            ri = client.post(
                "/api/vision/extract",
                files={"image": ("ok.jpg", b"jpeg-bytes", "image/jpeg")},
            )
        assert ri.status_code == 200
        assert ri.json()["is_food_or_order"] is True
        assert ri.json()["provider"] == "gemini"
        assert "Paneer Butter Masala" in ri.json()["detected_items"]
    finally:
        app.dependency_overrides.clear()


def test_vision_rejects_non_food_image() -> None:
    import asyncio
    import json

    from app.llm import extract_order_intent_from_image

    fake_json = json.dumps(
        {
            "is_food_or_order": False,
            "extracted_prompt": "",
            "detected_items": [],
            "summary": "Portrait of a person with no food items.",
            "rejection_reason": "Please upload a dish, menu, or handwritten order list.",
        }
    )
    with patch("app.llm._call_gemini_inline_media", new=AsyncMock(return_value=fake_json)):
        out = asyncio.run(extract_order_intent_from_image(b"img-bytes", "image/jpeg", "Bengaluru"))
    assert out["is_food_or_order"] is False
    assert out["extracted_prompt"] == ""
    assert out["detected_items"] == []
    assert "upload" in out["rejection_reason"].lower()

    # Defensive Python check: even if Gemini mistakenly sets is_food_or_order=True
    misleading = json.dumps(
        {
            "is_food_or_order": True,
            "extracted_prompt": "No food items visible in this screenshot",
            "detected_items": [],
            "summary": "Unrelated app screenshot",
            "rejection_reason": None,
        }
    )
    with patch("app.llm._call_gemini_inline_media", new=AsyncMock(return_value=misleading)):
        out2 = asyncio.run(extract_order_intent_from_image(b"img-bytes", "image/jpeg", "Chennai"))
    assert out2["is_food_or_order"] is False
    assert out2["extracted_prompt"] == ""
    assert out2["rejection_reason"]


def test_sanitize_gemini_contents_drops_orphans_and_preserves_valid_pairs() -> None:
    from app.llm import sanitize_gemini_contents

    raw = [
        # Orphaned functionResponse (e.g. left over from slicing messages[-24:])
        {
            "role": "user",
            "parts": [
                {"functionResponse": {"name": "search_restaurants", "response": {"ok": True}}}
            ],
        },
        # Leading stray model text turn
        {"role": "model", "parts": [{"text": "stale model turn"}]},
        # Valid user -> model functionCall -> user functionResponse -> model text
        {"role": "user", "parts": [{"text": "spicy veg under 300"}]},
        {
            "role": "model",
            "parts": [
                {
                    "functionCall": {"name": "search_restaurants", "args": {"max_price": 300}},
                    "thoughtSignature": "sig-abc",
                }
            ],
        },
        {
            "role": "user",
            "parts": [
                {"functionResponse": {"name": "search_restaurants", "response": {"ok": True}}}
            ],
        },
        {"role": "model", "parts": [{"text": "Found Dosa Junction!"}]},
        # Dangling model functionCall with NO following functionResponse
        {
            "role": "model",
            "parts": [{"functionCall": {"name": "add_to_cart", "args": {"dish_id": "D0001"}}}],
        },
        # Next user text turn
        {"role": "user", "parts": [{"text": "make it spicy"}]},
    ]
    cleaned = sanitize_gemini_contents(raw)
    assert cleaned[0] == {"role": "user", "parts": [{"text": "spicy veg under 300"}]}
    # Valid functionCall/functionResponse pair preserved with thoughtSignature
    assert cleaned[1]["parts"][0]["functionCall"]["name"] == "search_restaurants"
    assert cleaned[1]["parts"][0]["thoughtSignature"] == "sig-abc"
    assert cleaned[2]["parts"][0]["functionResponse"]["name"] == "search_restaurants"
    assert cleaned[3] == {"role": "model", "parts": [{"text": "Found Dosa Junction!"}]}
    # Dangling add_to_cart stripped
    assert cleaned[4] == {"role": "user", "parts": [{"text": "make it spicy"}]}
    assert len(cleaned) == 5
