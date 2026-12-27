from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from uuid import UUID

import asyncpg

from app.config import get_settings, normalize_asyncpg_dsn

_pool: asyncpg.Pool | None = None


async def init_db_pool(dsn: str | None = None) -> asyncpg.Pool:
    global _pool
    if _pool is not None:
        return _pool
    target_dsn = normalize_asyncpg_dsn(dsn) if dsn else get_settings().active_app_db_url
    if not target_dsn:
        raise RuntimeError("DATABASE_APP_URL or DATABASE_ADMIN_URL must be configured")
    _pool = await asyncpg.create_pool(
        dsn=target_dsn,
        min_size=2,
        max_size=10,
        command_timeout=30,
        statement_cache_size=0,
        max_inactive_connection_lifetime=300,
    )
    return _pool


async def close_db_pool() -> None:
    global _pool
    if _pool is not None:
        await _pool.close()
        _pool = None


def get_pool() -> asyncpg.Pool:
    if _pool is None:
        raise RuntimeError("Database pool is not initialized")
    return _pool


@asynccontextmanager
async def user_transaction(user_id: UUID | str) -> AsyncIterator[asyncpg.Connection]:
    """Open a transaction with transaction-local RLS context (PgBouncer-safe)."""
    pool = get_pool()
    async with pool.acquire() as conn, conn.transaction():
        await conn.execute(
            "SELECT set_config('app.current_user_id', $1, true)",
            str(user_id),
        )
        yield conn
