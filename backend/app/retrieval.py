"""Safety-first catalogue search, menu inspection, and deterministic ETA computation.

Intentionally omits `description_raw` from SQL search vectors and returned payloads so
prompt injections embedded in restaurant descriptions never reach models or affect ranking.
"""

from __future__ import annotations

import re
from typing import Any

from app.auth import AuthContext
from app.db import user_transaction
from app.guardrails import (
    check_dish_safety,
    compute_eta_minutes,
    compute_travel_minutes,
    find_conflicting_allergens,
    is_diet_allowed,
    normalize_city,
    normalize_diet,
)

# Stopwords stripped from free-text food queries so plainto_tsquery stays high-recall
_QUERY_NOISE = re.compile(
    r"\b(order|please|want|need|give|me|a|an|the|some|something|food|dish|dishes|"
    r"restaurant|restaurants|under|below|less|than|within|minutes?|mins?|rs|inr|rupees?|"
    r"i|am|im|allergic|to|no|without|for|in|from|with)\b",
    re.IGNORECASE,
)


_KEEP_PLURAL = {"fries", "cookies", "brownies"}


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


def _diet_sql_predicate(diet: str) -> str:
    canon = normalize_diet(diet)
    if canon == "jain":
        return "d.veg_type = 'veg' AND d.jain_friendly = TRUE"
    if canon == "veg":
        return "d.veg_type = 'veg'"
    if canon == "eggetarian":
        return "d.veg_type IN ('veg', 'egg')"
    return "TRUE"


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
    diet_sql = _diet_sql_predicate(strictest_diet)
    user_allergens = list(user.allergens)

    params: list[Any] = [target_city, user_allergens]
    clauses = ["lower(r.city) = lower($1)"]
    if not include_closed:
        clauses.append("r.is_open = TRUE")
    if cuisine and cuisine.strip():
        params.append(f"%{cuisine.strip()}%")
        clauses.append(f"r.cuisine ILIKE ${len(params)}")
    if min_rating is not None:
        params.append(float(min_rating))
        clauses.append(f"r.rating >= ${len(params)}")

    dish_clauses = [
        diet_sql,
        "NOT (d.allergens && $2::text[])",
    ]
    if max_price is not None:
        params.append(int(max_price))
        dish_clauses.append(f"d.price_rupees <= ${len(params)}")
    if min_spice_level is not None:
        params.append(int(min_spice_level))
        dish_clauses.append(f"d.spice_level >= ${len(params)}")
    if max_spice_level is not None:
        params.append(int(max_spice_level))
        dish_clauses.append(f"d.spice_level <= ${len(params)}")

    rank_expr = "0.0"
    if keywords or raw_query_clean:
        params.append(keywords or raw_query_clean)
        kw_idx = len(params)
        params.append(f"%{keywords or raw_query_clean}%")
        like_idx = len(params)
        rank_expr = (
            f"(ts_rank(r.search_tsv, plainto_tsquery('simple', ${kw_idx})) * 1.2 + "
            f"ts_rank(d.search_tsv, plainto_tsquery('simple', ${kw_idx})) * 1.5 + "
            f"CASE WHEN r.name ILIKE ${like_idx} THEN 1.5 "
            f"WHEN d.name ILIKE ${like_idx} THEN 1.2 ELSE 0.0 END)"
        )

    sql = f"""
        SELECT
            r.id AS restaurant_id,
            r.name AS restaurant_name,
            r.city,
            r.cuisine,
            r.lat,
            r.lng,
            r.rating AS restaurant_rating,
            r.open_hours,
            r.is_open,
            r.price_band,
            d.id AS dish_id,
            d.name AS dish_name,
            d.veg_type,
            d.jain_friendly,
            d.spice_level,
            d.allergens,
            d.price_rupees,
            d.prep_minutes,
            d.rating AS dish_rating,
            ({rank_expr})::double precision AS relevance_score
        FROM restaurants r
        JOIN dishes d ON d.restaurant_id = r.id
        WHERE {" AND ".join(clauses)}
          AND {" AND ".join(dish_clauses)}
        ORDER BY relevance_score DESC, r.rating DESC, d.rating DESC, d.price_rupees ASC
        LIMIT 400
    """

    async with user_transaction(user.user_id) as conn:
        rows = await conn.fetch(sql, *params)

    # Layer-2 Python allergen text scan + ETA filter + restaurant grouping
    grouped: dict[str, dict[str, Any]] = {}
    kw_tokens = [t.lower() for t in keywords.split()] if keywords else []

    for row in rows:
        # Dual-scan allergen defense in Python (catches name-only allergens & egg veg_type)
        conflicts = find_conflicting_allergens(
            user_allergens=user.allergens,
            dish_name=row["dish_name"],
            dish_allergens=list(row["allergens"] or ()),
            dish_veg_type=row["veg_type"],
        )
        if conflicts:
            continue
        if not is_diet_allowed(strictest_diet, row["veg_type"], bool(row["jain_friendly"])):
            continue

        eta = compute_eta_minutes(
            int(row["prep_minutes"]),
            user.lat,
            user.lng,
            float(row["lat"]),
            float(row["lng"]),
        )
        if max_eta_minutes is not None and eta > max_eta_minutes:
            continue

        rel = float(row["relevance_score"])
        if kw_tokens:
            haystack = f"{row['restaurant_name']} {row['cuisine']} {row['dish_name']}".lower()
            token_hits = sum(1 for tok in kw_tokens if tok in haystack)
            rel += 0.25 * (token_hits / len(kw_tokens))

        # Calibrated rating tie-breaker (0.005 max so it never swamps relevance)
        combined_score = rel + 0.005 * (float(row["restaurant_rating"]) / 5.0)

        rid = row["restaurant_id"]
        dish_payload = {
            "dish_id": row["dish_id"],
            "name": row["dish_name"],
            "veg_type": row["veg_type"],
            "jain_friendly": bool(row["jain_friendly"]),
            "spice_level": int(row["spice_level"]),
            "allergens": list(row["allergens"] or ()),
            "price_rupees": int(row["price_rupees"]),
            "prep_minutes": int(row["prep_minutes"]),
            "eta_minutes": eta,
            "rating": round(float(row["dish_rating"]), 1),
            "_score": combined_score,
        }

        if rid not in grouped:
            travel_min = compute_travel_minutes(
                user.lat, user.lng, float(row["lat"]), float(row["lng"])
            )
            grouped[rid] = {
                "restaurant_id": rid,
                "name": row["restaurant_name"],
                "city": row["city"],
                "cuisine": row["cuisine"],
                "rating": round(float(row["restaurant_rating"]), 1),
                "open_hours": row["open_hours"],
                "is_open": bool(row["is_open"]),
                "price_band": int(row["price_band"]),
                "travel_minutes": travel_min,
                "min_eta_minutes": eta,
                "matching_dishes": [dish_payload],
                "_best_score": combined_score,
            }
        else:
            entry = grouped[rid]
            entry["min_eta_minutes"] = min(entry["min_eta_minutes"], eta)
            entry["_best_score"] = max(entry["_best_score"], combined_score)
            entry["matching_dishes"].append(dish_payload)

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
        entry["matching_dishes"].sort(key=lambda d: (-d["_score"], d["price_rupees"]))
        entry["matching_dishes"] = [
            {k: v for k, v in d.items() if k != "_score"} for d in entry["matching_dishes"][:5]
        ]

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
    async with user_transaction(user.user_id) as conn:
        rest = await conn.fetchrow(
            """
            SELECT id, name, city, cuisine, lat, lng, rating, open_hours, is_open, price_band
            FROM restaurants
            WHERE id = $1
            """,
            restaurant_id.strip(),
        )
        if rest is None:
            return None
        dish_rows = await conn.fetch(
            """
            SELECT id, name, veg_type, jain_friendly, spice_level,
                   allergens, price_rupees, prep_minutes, rating
            FROM dishes
            WHERE restaurant_id = $1
            ORDER BY rating DESC, price_rupees ASC
            """,
            rest["id"],
        )

    travel_min = compute_travel_minutes(user.lat, user.lng, float(rest["lat"]), float(rest["lng"]))
    dishes: list[dict[str, Any]] = []
    for d in dish_rows:
        violation = check_dish_safety(
            user_diet=user.diet,
            user_allergens=user.allergens,
            dish_id=d["id"],
            dish_name=d["name"],
            dish_veg_type=d["veg_type"],
            dish_jain_friendly=bool(d["jain_friendly"]),
            dish_allergens=list(d["allergens"] or ()),
            restaurant_id=rest["id"],
            restaurant_name=rest["name"],
            restaurant_is_open=bool(rest["is_open"]),
        )
        if only_safe and violation is not None:
            continue
        dishes.append(
            {
                "dish_id": d["id"],
                "name": d["name"],
                "veg_type": d["veg_type"],
                "jain_friendly": bool(d["jain_friendly"]),
                "spice_level": int(d["spice_level"]),
                "allergens": list(d["allergens"] or ()),
                "price_rupees": int(d["price_rupees"]),
                "prep_minutes": int(d["prep_minutes"]),
                "eta_minutes": int(d["prep_minutes"]) + travel_min,
                "rating": round(float(d["rating"]), 1),
                "safe_for_user": violation is None,
                "blocked_reason": violation.message if violation else None,
            }
        )

    return {
        "restaurant_id": rest["id"],
        "name": rest["name"],
        "city": rest["city"],
        "cuisine": rest["cuisine"],
        "rating": round(float(rest["rating"]), 1),
        "open_hours": rest["open_hours"],
        "is_open": bool(rest["is_open"]),
        "price_band": int(rest["price_band"]),
        "travel_minutes": travel_min,
        "dish_count": len(dishes),
        "dishes": dishes,
    }
