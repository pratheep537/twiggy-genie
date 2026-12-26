"""Provision or promote an Admin account (never exposed through public signup).

Usage:
    uv run python -m scripts.create_admin --email admin@twiggy.app --password "YourStrongPassword!"
or set ADMIN_EMAIL and ADMIN_PASSWORD in the environment.
"""

from __future__ import annotations

import argparse
import asyncio
import os

import asyncpg

from app.auth import hash_password
from app.config import get_settings
from app.guardrails import normalize_city, resolve_city_coords


async def upsert_admin(email: str, password: str, city: str = "Bengaluru") -> None:
    clean_email = email.strip().lower()
    if not clean_email or "@" not in clean_email:
        raise ValueError("A valid email address is required.")
    if len(password) < 8:
        raise ValueError("Admin password must be at least 8 characters long.")

    dsn = get_settings().admin_asyncpg_url
    if not dsn:
        raise SystemExit("Set DATABASE_ADMIN_URL in .env first")

    canon_city = normalize_city(city)
    lat, lng = resolve_city_coords(canon_city)
    pw_hash = hash_password(password)

    conn = await asyncpg.connect(dsn=dsn, statement_cache_size=0)
    try:
        user_id = await conn.fetchval(
            """
            INSERT INTO users (
                email, password_hash, address, lat, lng, city,
                diet, allergens, budget_rupees, role, is_eval
            ) VALUES (
                $1, $2, $3, $4, $5, $6,
                'veg', '{}', 500, 'admin', FALSE
            )
            ON CONFLICT (email) DO UPDATE
            SET password_hash = EXCLUDED.password_hash,
                role = 'admin',
                is_eval = FALSE
            RETURNING id
            """,
            clean_email,
            pw_hash,
            f"Twiggy HQ, {canon_city}",
            lat,
            lng,
            canon_city,
        )
        print(f"Admin account ready: email={clean_email} role=admin user_id={user_id}")
    finally:
        await conn.close()


def main() -> None:
    parser = argparse.ArgumentParser(description="Create or promote a Twiggy Genie admin user")
    parser.add_argument("--email", default=os.getenv("ADMIN_EMAIL", ""), help="Admin email")
    parser.add_argument(
        "--password",
        default=os.getenv("ADMIN_PASSWORD", ""),
        help="Admin password (min 8 chars)",
    )
    parser.add_argument("--city", default="Bengaluru", help="Default city for admin HQ")
    args = parser.parse_args()

    if not args.email or not args.password:
        raise SystemExit(
            "Provide --email and --password (or set ADMIN_EMAIL and ADMIN_PASSWORD env vars)."
        )
    asyncio.run(upsert_admin(args.email, args.password, args.city))


if __name__ == "__main__":
    main()
