"""Apply idempotent schema updates and refresh least-privilege role function grants."""

from __future__ import annotations

import asyncio
from pathlib import Path

import asyncpg

from app.config import get_settings

SCHEMA_PATH = Path(__file__).resolve().parents[1] / "app" / "schema.sql"


async def apply_schema() -> None:
    dsn = get_settings().admin_asyncpg_url
    if not dsn:
        raise SystemExit("Set DATABASE_ADMIN_URL in .env first")

    sql = SCHEMA_PATH.read_text(encoding="utf-8")
    conn = await asyncpg.connect(dsn=dsn, statement_cache_size=0)
    try:
        await conn.execute(sql)
        has_app_role = await conn.fetchval("SELECT 1 FROM pg_roles WHERE rolname = 'twiggy_app'")
        if has_app_role:
            await conn.execute(
                """
                GRANT EXECUTE ON FUNCTION
                    auth_create_user_with_token(
                        TEXT, TEXT, TEXT, DOUBLE PRECISION, DOUBLE PRECISION,
                        TEXT, TEXT, TEXT[], INT, BOOLEAN, TEXT, TIMESTAMPTZ
                    ),
                    auth_resolve_token(TEXT),
                    auth_lookup_login(TEXT),
                    auth_issue_token(UUID, TEXT, TIMESTAMPTZ),
                    auth_revoke_token(TEXT),
                    admin_overview(UUID),
                    admin_list_orders(UUID, INT),
                    admin_list_audit_logs(UUID, INT),
                    admin_list_restaurants(UUID, TEXT, TEXT, INT),
                    admin_set_restaurant_open(UUID, TEXT, BOOLEAN),
                    group_create_session(TEXT, UUID, TEXT, TEXT, TEXT),
                    group_get_session(TEXT),
                    group_list_items(TEXT),
                    group_add_item(TEXT, UUID, TEXT, TEXT, TEXT[], TEXT, INT),
                    group_remove_item(TEXT, BIGINT, UUID)
                    TO twiggy_app;
                """
            )
            print("Schema applied and twiggy_app grants refreshed.")
        else:
            print("Schema applied (twiggy_app role not found; run setup_roles if needed).")
    finally:
        await conn.close()


if __name__ == "__main__":
    asyncio.run(apply_schema())
