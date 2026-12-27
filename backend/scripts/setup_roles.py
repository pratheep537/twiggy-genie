"""Create least-privilege non-bypass-RLS role `twiggy_app` for runtime enforcement."""

from __future__ import annotations

import asyncio
import secrets
from urllib.parse import urlparse, urlunparse

import asyncpg

from app.config import get_settings


async def main() -> None:
    dsn = get_settings().admin_asyncpg_url
    if not dsn:
        raise SystemExit("Set DATABASE_ADMIN_URL in .env first")

    app_password = f"Tw9-{secrets.token_hex(12)}_Az"
    conn = await asyncpg.connect(dsn=dsn, statement_cache_size=0)
    try:
        db_name = await conn.fetchval("SELECT current_database()")
        exists = await conn.fetchval("SELECT 1 FROM pg_roles WHERE rolname = 'twiggy_app'")
        if not exists:
            await conn.execute(f"CREATE ROLE twiggy_app LOGIN PASSWORD '{app_password}'")
            print("Created role twiggy_app")
        else:
            await conn.execute(f"ALTER ROLE twiggy_app WITH LOGIN PASSWORD '{app_password}'")
            print("Updated twiggy_app password")

        bypasses = await conn.fetchval(
            "SELECT rolbypassrls FROM pg_roles WHERE rolname = 'twiggy_app'"
        )
        if bypasses:
            raise RuntimeError("twiggy_app unexpectedly has BYPASSRLS enabled!")
        print("Verified: twiggy_app has rolbypassrls = False (RLS enforced)")

        await conn.execute(f'GRANT CONNECT ON DATABASE "{db_name}" TO twiggy_app')
        await conn.execute(
            """
            GRANT USAGE ON SCHEMA public TO twiggy_app;
            GRANT SELECT ON restaurants, dishes, v_agent_user_profile TO twiggy_app;
            GRANT SELECT, INSERT, UPDATE, DELETE ON
                users, carts, cart_items, order_previews, orders, order_items, guardrail_audit_log
                TO twiggy_app;
            GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO twiggy_app;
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

        parsed = urlparse(dsn)
        host_part = parsed.hostname or ""
        if parsed.port:
            host_part = f"{host_part}:{parsed.port}"
        app_url = urlunparse(parsed._replace(netloc=f"twiggy_app:{app_password}@{host_part}"))
        print("")
        print("Paste this line into your local .env as DATABASE_APP_URL (do NOT commit):")
        print(f"DATABASE_APP_URL={app_url}")
        print("")
    finally:
        await conn.close()


if __name__ == "__main__":
    asyncio.run(main())
