"""Neuro-symbolic in-memory Multi-Guest CSP Solver over the 120s catalog snapshot."""

from __future__ import annotations

import time
from typing import Any

from app.guardrails import (
    CITY_CENTROIDS,
    check_dish_safety,
    compute_travel_minutes,
    normalize_allergens,
    normalize_city,
    normalize_diet,
    requires_high_value_confirmation,
)
from app.retrieval import _get_catalog_snapshot


def _pick_budget_feasible_best_rated(
    per_guest_dishes: list[list[dict[str, Any]]],
    budget: int | None,
) -> list[dict[str, Any]] | None:
    """Pick highest average rating combo under budget via marginal-ratio downgrade."""
    chosen = [
        max(cands, key=lambda d: (d["rating"], -d["price_rupees"])) for cands in per_guest_dishes
    ]
    if budget is None:
        return chosen

    total = sum(d["price_rupees"] for d in chosen)
    if total <= budget:
        return chosen

    # Iteratively downgrade the guest with the smallest rating loss per rupee saved
    for _ in range(sum(len(c) for c in per_guest_dishes) + 5):
        if total <= budget:
            return chosen
        best_swap: tuple[float, int, dict[str, Any]] | None = None
        for g_idx, cands in enumerate(per_guest_dishes):
            cur = chosen[g_idx]
            for alt in cands:
                saved = cur["price_rupees"] - alt["price_rupees"]
                if saved <= 0:
                    continue
                rating_drop = max(0.0, cur["rating"] - alt["rating"])
                ratio = rating_drop / saved
                if best_swap is None or ratio < best_swap[0]:
                    best_swap = (ratio, g_idx, alt)
        if best_swap is None:
            return None
        _, g_idx, alt = best_swap
        total -= chosen[g_idx]["price_rupees"] - alt["price_rupees"]
        chosen[g_idx] = alt

    return chosen if sum(d["price_rupees"] for d in chosen) <= budget else None


def _pick_budget_feasible_fastest(
    per_guest_dishes: list[list[dict[str, Any]]],
    budget: int | None,
) -> list[dict[str, Any]] | None:
    """Pick lowest prep-time combo under budget (tie-break: higher rating, lower price)."""
    chosen = [
        min(cands, key=lambda d: (d["prep_minutes"], -d["rating"], d["price_rupees"]))
        for cands in per_guest_dishes
    ]
    if budget is None:
        return chosen

    total = sum(d["price_rupees"] for d in chosen)
    if total <= budget:
        return chosen

    for _ in range(sum(len(c) for c in per_guest_dishes) + 5):
        if total <= budget:
            return chosen
        best_swap: tuple[float, int, dict[str, Any]] | None = None
        for g_idx, cands in enumerate(per_guest_dishes):
            cur = chosen[g_idx]
            for alt in cands:
                saved = cur["price_rupees"] - alt["price_rupees"]
                if saved <= 0:
                    continue
                prep_penalty = max(0, alt["prep_minutes"] - cur["prep_minutes"])
                ratio = prep_penalty / saved
                if best_swap is None or ratio < best_swap[0]:
                    best_swap = (ratio, g_idx, alt)
        if best_swap is None:
            return None
        _, g_idx, alt = best_swap
        total -= chosen[g_idx]["price_rupees"] - alt["price_rupees"]
        chosen[g_idx] = alt

    return chosen if sum(d["price_rupees"] for d in chosen) <= budget else None


def _build_plan_dict(
    label: str,
    rest: dict[str, Any],
    travel_min: int,
    guests: list[dict[str, Any]],
    chosen_dishes: list[dict[str, Any]],
    elimination_stats: dict[str, int],
    city: str,
    budget: int | None,
) -> dict[str, Any]:
    total_rupees = sum(d["price_rupees"] for d in chosen_dishes)
    max_prep = max(d["prep_minutes"] for d in chosen_dishes)
    eta_minutes = travel_min + max_prep
    avg_rating = round(sum(d["rating"] for d in chosen_dishes) / len(chosen_dishes), 2)

    assignments = []
    for g, d in zip(guests, chosen_dishes, strict=True):
        assignments.append(
            {
                "guest_name": g["name"],
                "diet": g["diet"],
                "allergens": g["allergens"],
                "dish_id": d["id"],
                "dish_name": d["name"],
                "veg_type": d["veg_type"],
                "jain_friendly": bool(d["jain_friendly"]),
                "spice_level": int(d["spice_level"]),
                "price_rupees": int(d["price_rupees"]),
                "prep_minutes": int(d["prep_minutes"]),
                "rating": round(float(d["rating"]), 1),
                "safety_verified": True,
            }
        )

    feasible = elimination_stats["feasible_restaurants"]
    total_city = elimination_stats["total_in_city"]
    eliminated = total_city - feasible
    parts = []
    if elimination_stats["eliminated_closed"]:
        parts.append(f"{elimination_stats['eliminated_closed']} closed")
    if elimination_stats["eliminated_no_safe_combo"]:
        parts.append(
            f"{elimination_stats['eliminated_no_safe_combo']} unsafe for guest diets/allergens"
        )
    if elimination_stats["eliminated_over_budget"] and budget is not None:
        parts.append(f"{elimination_stats['eliminated_over_budget']} over ₹{budget}")
    if elimination_stats["eliminated_over_eta"]:
        parts.append(f"{elimination_stats['eliminated_over_eta']} over ETA limit")
    reason_suffix = f" ({eliminated} eliminated: {', '.join(parts)})" if parts else ""
    why = f"1 of {feasible} feasible kitchen(s) in {city}{reason_suffix}."

    return {
        "label": label,
        "restaurant": {
            "restaurant_id": rest["id"],
            "name": rest["name"],
            "city": rest["city"],
            "cuisine": rest["cuisine"],
            "rating": round(float(rest["rating"]), 1),
            "open_hours": rest["open_hours"],
            "is_open": bool(rest["is_open"]),
            "price_band": int(rest["price_band"]),
        },
        "eta_minutes": int(eta_minutes),
        "total_rupees": int(total_rupees),
        "avg_dish_rating": avg_rating,
        "requires_high_value_confirm": requires_high_value_confirmation(total_rupees),
        "assignments": assignments,
        "why_this_kitchen": why,
    }


def solve_group_order_from_snapshot(
    rest_map: dict[str, dict[str, Any]],
    dishes_by_rest: dict[str, list[dict[str, Any]]],
    *,
    city: str,
    guests: list[dict[str, Any]],
    user_lat: float | None = None,
    user_lng: float | None = None,
    total_budget_rupees: int | None = None,
    max_eta_minutes: int | None = None,
) -> dict[str, Any]:
    """Pure synchronous CSP solver over an already-loaded catalog snapshot (< 10 ms)."""
    t0 = time.perf_counter()
    canonical_city = normalize_city(city)
    if not (2 <= len(guests) <= 10):
        raise ValueError("Provide between 2 and 10 guests for group ordering.")

    norm_guests: list[dict[str, Any]] = []
    for idx, raw in enumerate(guests, start=1):
        name = str(raw.get("name") or f"Guest {idx}").strip()[:40] or f"Guest {idx}"
        diet = normalize_diet(str(raw.get("diet") or "veg"))
        allergens = normalize_allergens(list(raw.get("allergens") or []))
        pref = str(raw.get("preference") or "").strip().lower()
        max_spice_raw = raw.get("max_spice")
        max_spice = int(max_spice_raw) if max_spice_raw is not None else None
        norm_guests.append(
            {
                "name": name,
                "diet": diet,
                "allergens": allergens,
                "preference": pref,
                "max_spice": max_spice,
            }
        )

    centroid_lat, centroid_lng = CITY_CENTROIDS.get(canonical_city.lower(), (12.9716, 77.5946))
    origin_lat = float(user_lat) if user_lat is not None else centroid_lat
    origin_lng = float(user_lng) if user_lng is not None else centroid_lng

    stats = {
        "total_in_city": 0,
        "eliminated_closed": 0,
        "eliminated_no_safe_combo": 0,
        "eliminated_over_budget": 0,
        "eliminated_over_eta": 0,
        "feasible_restaurants": 0,
    }

    best_rated_cand: (
        tuple[tuple[float, float, int], dict[str, Any], int, list[dict[str, Any]]] | None
    ) = None
    fastest_cand: (
        tuple[tuple[int, float, int], dict[str, Any], int, list[dict[str, Any]]] | None
    ) = None
    cheapest_cand: (
        tuple[tuple[int, float, int], dict[str, Any], int, list[dict[str, Any]]] | None
    ) = None

    city_low = canonical_city.lower()
    for rid, rest in rest_map.items():
        if rest["city"].lower() != city_low:
            continue
        stats["total_in_city"] += 1
        if not rest["is_open"]:
            stats["eliminated_closed"] += 1
            continue

        rest_dishes = dishes_by_rest.get(rid) or []
        per_guest_safe: list[list[dict[str, Any]]] = []
        possible = True

        for g in norm_guests:
            safe_for_g: list[dict[str, Any]] = []
            for d in rest_dishes:
                if g["max_spice"] is not None and d["spice_level"] > g["max_spice"]:
                    continue
                if (
                    check_dish_safety(
                        user_diet=g["diet"],
                        user_allergens=g["allergens"],
                        dish_id=d["id"],
                        dish_name=d["name"],
                        dish_veg_type=d["veg_type"],
                        dish_jain_friendly=d["jain_friendly"],
                        dish_allergens=d["allergens"],
                        restaurant_id=rid,
                        restaurant_name=rest["name"],
                        restaurant_is_open=True,
                    )
                    is None
                ):
                    safe_for_g.append(d)

            if not safe_for_g:
                possible = False
                break

            if g["preference"]:
                pref_hits = [d for d in safe_for_g if g["preference"] in d["_name_low"]]
                if pref_hits:
                    safe_for_g = pref_hits

            per_guest_safe.append(safe_for_g)

        if not possible:
            stats["eliminated_no_safe_combo"] += 1
            continue

        travel_min = compute_travel_minutes(origin_lat, origin_lng, rest["lat"], rest["lng"])
        min_prep_floor = max(min(d["prep_minutes"] for d in cands) for cands in per_guest_safe)
        if max_eta_minutes is not None and (travel_min + min_prep_floor) > max_eta_minutes:
            stats["eliminated_over_eta"] += 1
            continue

        cheapest_combo = [
            min(cands, key=lambda d: (d["price_rupees"], -d["rating"])) for cands in per_guest_safe
        ]
        min_total = sum(d["price_rupees"] for d in cheapest_combo)
        if total_budget_rupees is not None and min_total > total_budget_rupees:
            stats["eliminated_over_budget"] += 1
            continue

        rated_combo = _pick_budget_feasible_best_rated(per_guest_safe, total_budget_rupees)
        fast_combo = _pick_budget_feasible_fastest(per_guest_safe, total_budget_rupees)
        if rated_combo is None or fast_combo is None:
            stats["eliminated_over_budget"] += 1
            continue

        if max_eta_minutes is not None:
            fast_eta = travel_min + max(d["prep_minutes"] for d in fast_combo)
            if fast_eta > max_eta_minutes:
                stats["eliminated_over_eta"] += 1
                continue

        stats["feasible_restaurants"] += 1

        cheap_eta = travel_min + max(d["prep_minutes"] for d in cheapest_combo)
        cheap_avg_r = sum(d["rating"] for d in cheapest_combo) / len(cheapest_combo)
        c_key = (min_total, -cheap_avg_r, cheap_eta)
        if cheapest_cand is None or c_key < cheapest_cand[0]:
            cheapest_cand = (c_key, rest, travel_min, cheapest_combo)

        rated_total = sum(d["price_rupees"] for d in rated_combo)
        rated_avg_r = sum(d["rating"] for d in rated_combo) / len(rated_combo)
        r_key = (-rated_avg_r, -rest["rating"], rated_total)
        if best_rated_cand is None or r_key < best_rated_cand[0]:
            best_rated_cand = (r_key, rest, travel_min, rated_combo)

        fast_total = sum(d["price_rupees"] for d in fast_combo)
        fast_eta = travel_min + max(d["prep_minutes"] for d in fast_combo)
        fast_avg_r = sum(d["rating"] for d in fast_combo) / len(fast_combo)
        f_key = (fast_eta, -fast_avg_r, fast_total)
        if fastest_cand is None or f_key < fastest_cand[0]:
            fastest_cand = (f_key, rest, travel_min, fast_combo)

    plans: list[dict[str, Any]] = []
    seen_sigs: set[tuple[str, tuple[str, ...]]] = set()
    for label, cand in (
        ("Best Rated", best_rated_cand),
        ("Fastest", fastest_cand),
        ("Lowest Cost", cheapest_cand),
    ):
        if cand is None:
            continue
        _, rest, travel_min, combo = cand
        sig = (rest["id"], tuple(sorted(d["id"] for d in combo)))
        if sig in seen_sigs:
            continue
        seen_sigs.add(sig)
        plans.append(
            _build_plan_dict(
                label,
                rest,
                travel_min,
                norm_guests,
                combo,
                stats,
                canonical_city,
                total_budget_rupees,
            )
        )

    solver_ms = round((time.perf_counter() - t0) * 1000.0, 2)
    for p in plans:
        p["solver_ms"] = solver_ms
        p["elimination_stats"] = stats

    return {
        "city": canonical_city,
        "guest_count": len(norm_guests),
        "total_budget_rupees": total_budget_rupees,
        "max_eta_minutes": max_eta_minutes,
        "solver_ms": solver_ms,
        "elimination_stats": stats,
        "plans": plans,
    }


async def solve_group_order(
    *,
    city: str,
    guests: list[dict[str, Any]],
    user_lat: float | None = None,
    user_lng: float | None = None,
    total_budget_rupees: int | None = None,
    max_eta_minutes: int | None = None,
) -> dict[str, Any]:
    """Load the 120s in-memory catalog snapshot and solve the multi-guest CSP."""
    rest_map, dishes_by_rest = await _get_catalog_snapshot()
    return solve_group_order_from_snapshot(
        rest_map,
        dishes_by_rest,
        city=city,
        guests=guests,
        user_lat=user_lat,
        user_lng=user_lng,
        total_budget_rupees=total_budget_rupees,
        max_eta_minutes=max_eta_minutes,
    )
