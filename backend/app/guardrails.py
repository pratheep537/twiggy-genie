"""Deterministic safety guardrails, diet lattice, allergen dual-scan, and ETA math.

All safety invariants live in code here ? never delegated solely to LLM prompts.
"""

from __future__ import annotations

import json
import math
import re
from dataclasses import dataclass
from typing import Any, Literal
from uuid import UUID

import asyncpg

DietType = Literal["veg", "jain", "eggetarian", "nonveg"]

HIGH_VALUE_THRESHOLD_RUPEES = 2000
DEFAULT_TRAVEL_SPEED_KMH = 22.0

CITY_CENTROIDS: dict[str, tuple[float, float]] = {
    "bengaluru": (12.9716, 77.5946),
    "bangalore": (12.9716, 77.5946),
    "mumbai": (19.0760, 72.8777),
    "delhi": (28.6139, 77.2090),
    "new delhi": (28.6139, 77.2090),
    "hyderabad": (17.3850, 78.4867),
    "chennai": (13.0827, 80.2707),
    "pune": (18.5204, 73.8567),
}

CANONICAL_CITIES: dict[str, str] = {
    "bengaluru": "Bengaluru",
    "bangalore": "Bengaluru",
    "mumbai": "Mumbai",
    "delhi": "Delhi",
    "new delhi": "Delhi",
    "hyderabad": "Hyderabad",
    "chennai": "Chennai",
    "pune": "Pune",
}

ALLERGEN_ALIASES: dict[str, str] = {
    "dairy": "dairy",
    "milk": "dairy",
    "lactose": "dairy",
    "paneer": "dairy",
    "ghee": "dairy",
    "cheese": "dairy",
    "butter": "dairy",
    "egg": "egg",
    "eggs": "egg",
    "gluten": "gluten",
    "wheat": "gluten",
    "peanut": "peanut",
    "peanuts": "peanut",
    "groundnut": "peanut",
    "groundnuts": "peanut",
    "shellfish": "shellfish",
    "prawn": "shellfish",
    "prawns": "shellfish",
    "shrimp": "shellfish",
    "crab": "shellfish",
    "lobster": "shellfish",
    "soy": "soy",
    "soya": "soy",
    "soybean": "soy",
    "tofu": "soy",
    "tree_nut": "tree_nut",
    "tree nut": "tree_nut",
    "tree nuts": "tree_nut",
    "tree-nut": "tree_nut",
    "treenut": "tree_nut",
    "treenuts": "tree_nut",
    "nuts": "tree_nut",
    "nut": "tree_nut",
    "cashew": "tree_nut",
    "almond": "tree_nut",
    "walnut": "tree_nut",
    "pistachio": "tree_nut",
}

# Phrases removed before scanning a dish name for a specific allergen to avoid false positives.
ALLERGEN_TEXT_EXCEPTIONS: dict[str, tuple[re.Pattern[str], ...]] = {
    "egg": (re.compile(r"\beggplants?\b", re.IGNORECASE),),
    "dairy": (
        re.compile(r"\b(peanut|almond|cashew|cocoa|apple)\s+butter\b", re.IGNORECASE),
        re.compile(r"\b(coconut|almond|soy|soya|oat|rice)\s+milk\b", re.IGNORECASE),
        re.compile(r"\bcoconut\s+cream\b", re.IGNORECASE),
        re.compile(r"\bbutternut\b", re.IGNORECASE),
    ),
    "tree_nut": (
        re.compile(r"\bpeanuts?\b", re.IGNORECASE),
        re.compile(r"\bcoconuts?\b", re.IGNORECASE),
        re.compile(r"\bnutmeg\b", re.IGNORECASE),
        re.compile(r"\bbutternut\b", re.IGNORECASE),
        re.compile(r"\bwater\s+chestnuts?\b", re.IGNORECASE),
    ),
}

# High-precision word-boundary patterns for dish name scanning (layer 2 behind allergens[]).
ALLERGEN_TEXT_PATTERNS: dict[str, re.Pattern[str]] = {
    "peanut": re.compile(r"\b(peanuts?|groundnuts?|moongfali|singdana)\b", re.IGNORECASE),
    "dairy": re.compile(
        r"\b(dairy|milk|paneer|ghee|butter|cheese|cream|curd|yogurt|dahi|"
        r"malai|khoya|mawa|lassi|kulfi|rabri|whey|chaas)\b",
        re.IGNORECASE,
    ),
    "egg": re.compile(r"\b(eggs?|omelettes?|omelets?|anda|mayonnaise|mayo)\b", re.IGNORECASE),
    "gluten": re.compile(r"\b(gluten|wheat|maida|atta|semolina)\b", re.IGNORECASE),
    "shellfish": re.compile(
        r"\b(shellfish|prawns?|shrimps?|crabs?|lobsters?|oysters?|mussels?|clams?|scallops?)\b",
        re.IGNORECASE,
    ),
    "soy": re.compile(r"\b(soy|soya|soybeans?|tofu|edamame|tempeh|miso)\b", re.IGNORECASE),
    "tree_nut": re.compile(
        r"\b(cashews?|almonds?|walnuts?|pistachios?|hazelnuts?|pecans?|"
        r"macadamias?|pine\s+nuts?|kaju|badam|pista)\b",
        re.IGNORECASE,
    ),
}


@dataclass(frozen=True)
class GuardrailViolation(Exception):
    code: str
    message: str
    detail: dict[str, Any]

    def __str__(self) -> str:
        return f"[{self.code}] {self.message}"


def normalize_diet(diet: str) -> DietType:
    cleaned = diet.strip().lower().replace("-", "").replace("_", "").replace(" ", "")
    mapping: dict[str, DietType] = {
        "veg": "veg",
        "vegetarian": "veg",
        "jain": "jain",
        "eggetarian": "eggetarian",
        "egg": "eggetarian",
        "nonveg": "nonveg",
        "nonvegetarian": "nonveg",
    }
    if cleaned not in mapping:
        raise ValueError(
            f"Unsupported diet '{diet}'. Expected one of: veg, jain, eggetarian, nonveg."
        )
    return mapping[cleaned]


def normalize_city(city: str) -> str:
    key = city.strip().lower()
    return CANONICAL_CITIES.get(key, city.strip())


def resolve_city_coords(city: str) -> tuple[float, float]:
    return CITY_CENTROIDS.get(city.strip().lower(), CITY_CENTROIDS["bengaluru"])


def normalize_allergen(allergen: str) -> str:
    cleaned = allergen.strip().lower()
    return ALLERGEN_ALIASES.get(cleaned, cleaned.replace(" ", "_"))


def normalize_allergens(allergens: list[str] | tuple[str, ...]) -> list[str]:
    seen: list[str] = []
    for raw in allergens:
        if not raw or not raw.strip():
            continue
        canon = normalize_allergen(raw)
        if canon not in seen:
            seen.append(canon)
    return seen


def is_diet_allowed(
    user_diet: str,
    dish_veg_type: str,
    dish_jain_friendly: bool,
) -> bool:
    """Enforce strict 4-diet subset lattice: jain ? veg ? eggetarian ? nonveg."""
    diet = normalize_diet(user_diet)
    veg_type = dish_veg_type.strip().lower()

    if diet == "jain":
        return veg_type == "veg" and bool(dish_jain_friendly)
    if diet == "veg":
        return veg_type == "veg"
    if diet == "eggetarian":
        return veg_type in ("veg", "egg")
    return True


def detect_dish_allergens(
    dish_name: str,
    dish_allergens: list[str] | tuple[str, ...],
    dish_veg_type: str = "veg",
) -> set[str]:
    """Combine structured allergens[] with word-boundary text scanning + exception stripping."""
    found = {normalize_allergen(a) for a in dish_allergens if a}
    if dish_veg_type.strip().lower() == "egg":
        found.add("egg")

    for allergen, pattern in ALLERGEN_TEXT_PATTERNS.items():
        text = dish_name
        for exc_pattern in ALLERGEN_TEXT_EXCEPTIONS.get(allergen, ()):
            text = exc_pattern.sub(" ", text)
        if pattern.search(text):
            found.add(allergen)
    return found


def find_conflicting_allergens(
    user_allergens: list[str] | tuple[str, ...],
    dish_name: str,
    dish_allergens: list[str] | tuple[str, ...],
    dish_veg_type: str = "veg",
) -> list[str]:
    user_set = set(normalize_allergens(user_allergens))
    if not user_set:
        return []
    dish_set = detect_dish_allergens(dish_name, dish_allergens, dish_veg_type)
    return sorted(user_set & dish_set)


def check_dish_safety(
    *,
    user_diet: str,
    user_allergens: list[str] | tuple[str, ...],
    dish_id: str,
    dish_name: str,
    dish_veg_type: str,
    dish_jain_friendly: bool,
    dish_allergens: list[str] | tuple[str, ...],
    restaurant_id: str,
    restaurant_name: str,
    restaurant_is_open: bool,
) -> GuardrailViolation | None:
    """Return a GuardrailViolation if unsafe, else None."""
    if not restaurant_is_open:
        return GuardrailViolation(
            code="RESTAURANT_CLOSED",
            message=f"{restaurant_name} ({restaurant_id}) is currently closed.",
            detail={"restaurant_id": restaurant_id, "dish_id": dish_id},
        )

    if not is_diet_allowed(user_diet, dish_veg_type, dish_jain_friendly):
        return GuardrailViolation(
            code="DIET_VIOLATION",
            message=(
                f"Cannot add '{dish_name}' ({dish_veg_type}, jain_friendly={dish_jain_friendly}) "
                f"for a '{normalize_diet(user_diet)}' profile."
            ),
            detail={
                "dish_id": dish_id,
                "user_diet": normalize_diet(user_diet),
                "dish_veg_type": dish_veg_type,
                "dish_jain_friendly": dish_jain_friendly,
            },
        )

    conflicts = find_conflicting_allergens(
        user_allergens=user_allergens,
        dish_name=dish_name,
        dish_allergens=dish_allergens,
        dish_veg_type=dish_veg_type,
    )
    if conflicts:
        return GuardrailViolation(
            code="ALLERGEN_VIOLATION",
            message=(
                f"Cannot add '{dish_name}' because it contains restricted allergen(s): "
                f"{', '.join(conflicts)}."
            ),
            detail={"dish_id": dish_id, "conflicting_allergens": conflicts},
        )

    return None


def assert_dish_safe(**kwargs: Any) -> None:
    violation = check_dish_safety(**kwargs)
    if violation is not None:
        raise violation


def requires_high_value_confirmation(total_rupees: int) -> bool:
    return total_rupees > HIGH_VALUE_THRESHOLD_RUPEES


def haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    r = 6371.0
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlambda = math.radians(lng2 - lng1)
    a = math.sin(dphi / 2) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlambda / 2) ** 2
    return 2 * r * math.atan2(math.sqrt(a), math.sqrt(1 - a))


def compute_travel_minutes(
    user_lat: float,
    user_lng: float,
    rest_lat: float,
    rest_lng: float,
    speed_kmh: float = DEFAULT_TRAVEL_SPEED_KMH,
) -> int:
    dist_km = haversine_km(user_lat, user_lng, rest_lat, rest_lng)
    return max(1, math.ceil((dist_km / speed_kmh) * 60))


def compute_eta_minutes(
    prep_minutes: int,
    user_lat: float,
    user_lng: float,
    rest_lat: float,
    rest_lng: float,
) -> int:
    """Brief formula: ETA = prep_minutes + distance-based travel time."""
    return int(prep_minutes) + compute_travel_minutes(user_lat, user_lng, rest_lat, rest_lng)


async def log_guardrail_event(
    conn: asyncpg.Connection,
    user_id: UUID | str,
    tool_name: str,
    rule_triggered: str,
    detail: dict[str, Any],
) -> None:
    await conn.execute(
        """
        INSERT INTO guardrail_audit_log (user_id, tool_name, rule_triggered, detail)
        VALUES ($1, $2, $3, $4::jsonb)
        """,
        str(user_id),
        tool_name,
        rule_triggered,
        json.dumps(detail),
    )
