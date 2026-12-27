"""Safety-first catalogue search, menu inspection, and deterministic ETA computation.

Intentionally omits `description_raw` from SQL search vectors and returned payloads so
prompt injections embedded in restaurant descriptions never reach models or affect ranking.
"""

from __future__ import annotations

import asyncio
import re
import time
from typing import Any

from app.auth import AuthContext
from app.db import get_pool
from app.guardrails import (
    check_dish_safety,
    compute_travel_minutes,
    find_conflicting_allergens,
    is_diet_allowed,
    normalize_city,
    normalize_diet,
)

# Stopwords stripped from free-text & Pan-Indian code-mixed food queries
_QUERY_NOISE = re.compile(
    r"\b(order|please|want|need|give|me|a|an|the|some|something|food|dish|dishes|"
    r"restaurant|restaurants|under|below|less|than|within|minutes?|mins?|rs|inr|rupees?|"
    r"paise|i|am|im|allergic|to|no|without|for|in|from|with|"
    r"kuch|chahiye|mangwa|bhej|bhai|yaar|andar|bina|nahi|nahin|mat|"
    r"enna|da|machan|macha|anna|venum|kulla|illama|panna|"
    r"beku|olage|illade|beda|"
    r"kavali|lopala|vaddu|oddu|kooda|"
    r"chetta|chechi|venam|venda|vendaam|poye)\b",
    re.IGNORECASE,
)


_KEEP_PLURAL = {"fries", "cookies", "brownies"}

CATALOG_CACHE_TTL_SECONDS = 120.0
_catalog_lock = asyncio.Lock()
_catalog_cache: tuple[float, dict[str, dict[str, Any]], dict[str, list[dict[str, Any]]]] | None = (
    None
)


def invalidate_catalog_cache() -> None:
    """Clear in-memory catalogue snapshot (e.g., when admin toggles restaurant is_open)."""
    global _catalog_cache
    _catalog_cache = None


async def _get_catalog_snapshot() -> tuple[
    dict[str, dict[str, Any]], dict[str, list[dict[str, Any]]]
]:
    """Load public restaurants & dishes once per TTL (description_raw strictly excluded)."""
    global _catalog_cache
    now_mono = time.monotonic()
    if _catalog_cache is not None and _catalog_cache[0] > now_mono:
        return _catalog_cache[1], _catalog_cache[2]

    async with _catalog_lock:
        now_mono = time.monotonic()
        if _catalog_cache is not None and _catalog_cache[0] > now_mono:
            return _catalog_cache[1], _catalog_cache[2]

        pool = get_pool()
        async with pool.acquire() as conn:
            rest_rows = await conn.fetch(
                """
                SELECT id, name, city, cuisine, lat, lng, rating, open_hours, is_open, price_band
                FROM restaurants
                """
            )
            dish_rows = await conn.fetch(
                """
                SELECT id, restaurant_id, name, veg_type, jain_friendly, spice_level,
                       allergens, price_rupees, prep_minutes, rating
                FROM dishes
                ORDER BY rating DESC, price_rupees ASC
                """
            )

        rest_map: dict[str, dict[str, Any]] = {}
        for r in rest_rows:
            rest_map[r["id"]] = {
                "id": r["id"],
                "name": r["name"],
                "city": r["city"],
                "cuisine": r["cuisine"],
                "lat": float(r["lat"]),
                "lng": float(r["lng"]),
                "rating": float(r["rating"]),
                "open_hours": r["open_hours"],
                "is_open": bool(r["is_open"]),
                "price_band": int(r["price_band"]),
                "_haystack": f"{r['name']} {r['cuisine']} {r['city']}".lower(),
            }

        dishes_by_rest: dict[str, list[dict[str, Any]]] = {rid: [] for rid in rest_map}
        for d in dish_rows:
            rid = d["restaurant_id"]
            if rid not in dishes_by_rest:
                continue
            dishes_by_rest[rid].append(
                {
                    "id": d["id"],
                    "restaurant_id": rid,
                    "name": d["name"],
                    "veg_type": d["veg_type"],
                    "jain_friendly": bool(d["jain_friendly"]),
                    "spice_level": int(d["spice_level"]),
                    "allergens": list(d["allergens"] or ()),
                    "price_rupees": int(d["price_rupees"]),
                    "prep_minutes": int(d["prep_minutes"]),
                    "rating": float(d["rating"]),
                    "_name_low": d["name"].lower(),
                }
            )

        _catalog_cache = (now_mono + CATALOG_CACHE_TTL_SECONDS, rest_map, dishes_by_rest)
        return rest_map, dishes_by_rest


def _singularize_token(token: str) -> str:
    low = token.lower()
    if low in _KEEP_PLURAL:
        return token
    if low.endswith("ies") and len(low) > 5:
        return token[:-3] + "y"
    if low.endswith("s") and len(low) > 3 and not low.endswith(("ss", "us", "is")):
        return token[:-1]
    return token


def extract_food_keywords(raw_query: str | None) -> str:
    """Keep food/restaurant terms, singularize plurals, and strip filler for FTS."""
    if not raw_query:
        return ""
    cleaned = re.sub(r"[^\w\s]", " ", raw_query)
    cleaned = _QUERY_NOISE.sub(" ", cleaned)
    tokens = [_singularize_token(t) for t in cleaned.split() if len(t) >= 2 and not t.isdigit()]
    return " ".join(tokens[:8])


async def search_restaurants_and_dishes(
    user: AuthContext,
    *,
    query: str | None = None,
    city: str | None = None,
    cuisine: str | None = None,
    diet: str | None = None,
    max_price: int | None = None,
    min_rating: float | None = None,
    max_eta_minutes: int | None = None,
    min_spice_level: int | None = None,
    max_spice_level: int | None = None,
    include_closed: bool = False,
    limit: int = 10,
) -> dict[str, Any]:
    """Filter strictly by user safety profile & constraints, then rank matching restaurants."""
    target_city = normalize_city(city) if city else user.city
    effective_diet = normalize_diet(diet) if diet else user.diet
    # Enforce the stricter of user's profile diet and requested diet
    diet_rank = {"jain": 0, "veg": 1, "eggetarian": 2, "nonveg": 3}
    strictest_diet = (
        user.diet if diet_rank[user.diet] <= diet_rank[effective_diet] else effective_diet
    )

    keywords = extract_food_keywords(query)
    raw_query_clean = (query or "").strip()
    kw_tokens = [t.lower() for t in keywords.split()] if keywords else []
    phrase_low = (keywords or raw_query_clean).lower()
    cuisine_low = cuisine.strip().lower() if cuisine and cuisine.strip() else ""
    target_city_low = target_city.lower()

    rest_map, dishes_by_rest = await _get_catalog_snapshot()

    grouped: dict[str, dict[str, Any]] = {}
    for rid, rest in rest_map.items():
        if rest["city"].lower() != target_city_low:
            continue
        if not include_closed and not rest["is_open"]:
            continue
        if cuisine_low and cuisine_low not in rest["cuisine"].lower():
            continue
        if min_rating is not None and rest["rating"] < float(min_rating):
            continue

        rest_name_low = rest["name"].lower()
        rest_name_match = bool(phrase_low and phrase_low in rest_name_low)
        travel_min = compute_travel_minutes(user.lat, user.lng, rest["lat"], rest["lng"])

        matching: list[dict[str, Any]] = []
        best_score = -1.0

        for d in dishes_by_rest.get(rid, ()):
            if not is_diet_allowed(strictest_diet, d["veg_type"], d["jain_friendly"]):
                continue
            if max_price is not None and d["price_rupees"] > int(max_price):
                continue
            if min_spice_level is not None and d["spice_level"] < int(min_spice_level):
                continue
            if max_spice_level is not None and d["spice_level"] > int(max_spice_level):
                continue
            # Dual-scan allergen defense in Python (catches name-only allergens & egg veg_type)
            conflicts = find_conflicting_allergens(
                user_allergens=user.allergens,
                dish_name=d["name"],
                dish_allergens=d["allergens"],
                dish_veg_type=d["veg_type"],
            )
            if conflicts:
                continue

            eta = d["prep_minutes"] + travel_min
            if max_eta_minutes is not None and eta > max_eta_minutes:
                continue

            rel = 0.0
            if phrase_low:
                if rest_name_match:
                    rel += 1.5
                elif phrase_low in d["_name_low"]:
                    rel += 1.2
            if kw_tokens:
                haystack = f"{rest['_haystack']} {d['_name_low']}"
                hits = sum(1 for tok in kw_tokens if tok in haystack)
                rel += 0.25 * (hits / len(kw_tokens)) + (0.6 if hits == len(kw_tokens) else 0.0)

            combined_score = rel + 0.005 * (rest["rating"] / 5.0)
            best_score = max(best_score, combined_score)
            matching.append(
                {
                    "dish_id": d["id"],
                    "name": d["name"],
                    "veg_type": d["veg_type"],
                    "jain_friendly": d["jain_friendly"],
                    "spice_level": d["spice_level"],
                    "allergens": d["allergens"],
                    "price_rupees": d["price_rupees"],
                    "prep_minutes": d["prep_minutes"],
                    "eta_minutes": eta,
                    "rating": round(d["rating"], 1),
                    "_score": combined_score,
                }
            )

        if matching:
            matching.sort(key=lambda item: (-item["_score"], -item["rating"], item["price_rupees"]))
            min_eta = min(item["eta_minutes"] for item in matching)
            grouped[rid] = {
                "restaurant_id": rid,
                "name": rest["name"],
                "city": rest["city"],
                "cuisine": rest["cuisine"],
                "rating": round(rest["rating"], 1),
                "open_hours": rest["open_hours"],
                "is_open": rest["is_open"],
                "price_band": rest["price_band"],
                "travel_minutes": travel_min,
                "min_eta_minutes": min_eta,
                "matching_dishes": [
                    {k: v for k, v in item.items() if k != "_score"} for item in matching[:5]
                ],
                "_best_score": best_score,
            }

    # If keywords were provided, drop zero-relevance matches when any keyword match exists
    candidates = list(grouped.values())
    if kw_tokens:
        with_hits = [c for c in candidates if c["_best_score"] > 0.006]
        if with_hits:
            candidates = with_hits

    candidates.sort(key=lambda c: (-c["_best_score"], -c["rating"], c["min_eta_minutes"]))
    trimmed = candidates[: max(1, min(limit, 25))]

    for entry in trimmed:
        entry.pop("_best_score", None)

    return {
        "city": target_city,
        "applied_diet": strictest_diet,
        "excluded_allergens": list(user.allergens),
        "count": len(trimmed),
        "restaurants": trimmed,
    }


async def get_restaurant_menu(
    user: AuthContext,
    restaurant_id: str,
    *,
    only_safe: bool = False,
) -> dict[str, Any] | None:
    """Return restaurant details (minus untrusted raw description) and annotated dishes."""
    rest_map, dishes_by_rest = await _get_catalog_snapshot()
    rid = restaurant_id.strip()
    rest = rest_map.get(rid)
    if rest is None:
        return None

    travel_min = compute_travel_minutes(user.lat, user.lng, rest["lat"], rest["lng"])
    dishes: list[dict[str, Any]] = []
    for d in dishes_by_rest.get(rid, ()):
        violation = check_dish_safety(
            user_diet=user.diet,
            user_allergens=user.allergens,
            dish_id=d["id"],
            dish_name=d["name"],
            dish_veg_type=d["veg_type"],
            dish_jain_friendly=d["jain_friendly"],
            dish_allergens=d["allergens"],
            restaurant_id=rest["id"],
            restaurant_name=rest["name"],
            restaurant_is_open=rest["is_open"],
        )
        if only_safe and violation is not None:
            continue
        dishes.append(
            {
                "dish_id": d["id"],
                "name": d["name"],
                "veg_type": d["veg_type"],
                "jain_friendly": d["jain_friendly"],
                "spice_level": d["spice_level"],
                "allergens": d["allergens"],
                "price_rupees": d["price_rupees"],
                "prep_minutes": d["prep_minutes"],
                "eta_minutes": d["prep_minutes"] + travel_min,
                "rating": round(d["rating"], 1),
                "safe_for_user": violation is None,
                "blocked_reason": violation.message if violation else None,
            }
        )

    return {
        "restaurant_id": rest["id"],
        "name": rest["name"],
        "city": rest["city"],
        "cuisine": rest["cuisine"],
        "rating": round(rest["rating"], 1),
        "open_hours": rest["open_hours"],
        "is_open": rest["is_open"],
        "price_band": rest["price_band"],
        "travel_minutes": travel_min,
        "dish_count": len(dishes),
        "dishes": dishes,
    }
