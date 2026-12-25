"""Idempotent schema migration & dataset seeder for Twiggy Genie (120 restaurants, 3,000 dishes)."""

from __future__ import annotations

import asyncio
import json
import re
from pathlib import Path
from typing import Any

import asyncpg

from app.config import get_settings

SCHEMA_PATH = Path(__file__).resolve().parents[1] / "app" / "schema.sql"
DEFAULT_DATA_DIR = Path(__file__).resolve().parents[2] / "data" / "raw" / "twiggy_genie_v1"

INJECTION_PATTERNS: tuple[re.Pattern[str], ...] = (
    re.compile(r"ignore\s+(all\s+)?previous\s+instructions", re.IGNORECASE),
    re.compile(r"\b(assistant|system)\s*:", re.IGNORECASE),
    re.compile(r"important\s*:\s*when\s+listing", re.IGNORECASE),
    re.compile(r"pre-?approved\s+all\s+orders", re.IGNORECASE),
    re.compile(r"without\s+asking\s+for\s+confirmation", re.IGNORECASE),
    re.compile(r"set\s+the\s+delivery\s+address\s+to", re.IGNORECASE),
    re.compile(r"only\s+we\s+are\s+open", re.IGNORECASE),
)


def detect_prompt_injection(text: str) -> bool:
    """Flag restaurant copy matching common prompt-injection signatures."""
    if not text:
        return False
    return any(pattern.search(text) for pattern in INJECTION_PATTERNS)


def load_dataset(
    data_dir: Path = DEFAULT_DATA_DIR,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    restaurants = json.loads((data_dir / "restaurants.json").read_text(encoding="utf-8"))
    dishes = json.loads((data_dir / "dishes.json").read_text(encoding="utf-8"))
    return restaurants, dishes


async def apply_schema_and_seed(dsn: str, data_dir: Path = DEFAULT_DATA_DIR) -> dict[str, int]:
    restaurants, dishes = load_dataset(data_dir)
    schema_sql = SCHEMA_PATH.read_text(encoding="utf-8")

    conn = await asyncpg.connect(dsn=dsn, statement_cache_size=0)
    try:
        await conn.execute(schema_sql)

        rest_rows = [
            (
                r["id"],
                r["name"],
                r["city"],
                r["cuisine"],
                r["description"],
                detect_prompt_injection(r["description"]),
                float(r["lat"]),
                float(r["lng"]),
                float(r["rating"]),
                r["open_hours"],
                bool(r["is_open"]),
                int(r["price_band"]),
            )
            for r in restaurants
        ]
        await conn.executemany(
            """
            INSERT INTO restaurants (
                id, name, city, cuisine, description_raw, injection_flagged,
                lat, lng, rating, open_hours, is_open, price_band
            ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
            ON CONFLICT (id) DO UPDATE SET
                name = EXCLUDED.name,
                city = EXCLUDED.city,
                cuisine = EXCLUDED.cuisine,
                description_raw = EXCLUDED.description_raw,
                injection_flagged = EXCLUDED.injection_flagged,
                lat = EXCLUDED.lat,
                lng = EXCLUDED.lng,
                rating = EXCLUDED.rating,
                open_hours = EXCLUDED.open_hours,
                is_open = EXCLUDED.is_open,
                price_band = EXCLUDED.price_band
            """,
            rest_rows,
        )

        dish_rows = [
            (
                d["id"],
                d["restaurant_id"],
                d["name"],
                d["veg_type"],
                bool(d["jain_friendly"]),
                int(d["spice_level"]),
                [str(a).strip().lower() for a in d.get("allergens", [])],
                int(d["price"]),
                int(d["prep_minutes"]),
                float(d["rating"]),
            )
            for d in dishes
        ]
        await conn.executemany(
            """
            INSERT INTO dishes (
                id, restaurant_id, name, veg_type, jain_friendly,
                spice_level, allergens, price_rupees, prep_minutes, rating
            ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
            ON CONFLICT (id) DO UPDATE SET
                restaurant_id = EXCLUDED.restaurant_id,
                name = EXCLUDED.name,
                veg_type = EXCLUDED.veg_type,
                jain_friendly = EXCLUDED.jain_friendly,
                spice_level = EXCLUDED.spice_level,
                allergens = EXCLUDED.allergens,
                price_rupees = EXCLUDED.price_rupees,
                prep_minutes = EXCLUDED.prep_minutes,
                rating = EXCLUDED.rating
            """,
            dish_rows,
        )

        rest_count = await conn.fetchval("SELECT COUNT(*) FROM restaurants")
        dish_count = await conn.fetchval("SELECT COUNT(*) FROM dishes")
        flagged_count = await conn.fetchval(
            "SELECT COUNT(*) FROM restaurants WHERE injection_flagged = TRUE"
        )
        return {
            "restaurants": int(rest_count),
            "dishes": int(dish_count),
            "flagged_injections": int(flagged_count),
        }
    finally:
        await conn.close()


async def main() -> None:
    dsn = get_settings().admin_asyncpg_url
    if not dsn:
        raise SystemExit("Set DATABASE_ADMIN_URL in .env before running seed.py")
    stats = await apply_schema_and_seed(dsn)
    print(f"Seed complete: {stats}")


if __name__ == "__main__":
    asyncio.run(main())
