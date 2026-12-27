"""Per-user authentication, token hashing, ContextVar isolation, and masked profile reads."""

from __future__ import annotations

import asyncio
import hashlib
import secrets
import time
from contextvars import ContextVar
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Annotated, Any
from uuid import UUID

import bcrypt
import jwt
from fastapi import Depends, Header, HTTPException, status
from jwt import PyJWKClient

from app.config import get_settings
from app.db import get_pool, user_transaction
from app.guardrails import (
    normalize_allergens,
    normalize_city,
    normalize_diet,
    resolve_city_coords,
)

TOKEN_TTL_DAYS = 30
TOKEN_CACHE_TTL_SECONDS = 60.0
_token_cache: dict[str, tuple[float, AuthContext]] = {}


def _invalidate_user_token_cache(user_id: UUID) -> None:
    stale = [k for k, (_, ctx) in _token_cache.items() if ctx.user_id == user_id]
    for k in stale:
        _token_cache.pop(k, None)


@dataclass(frozen=True)
class AuthContext:
    user_id: UUID
    city: str
    lat: float
    lng: float
    diet: str
    allergens: tuple[str, ...]
    budget_rupees: int
    address: str
    role: str = "customer"
    email: str | None = None


# Strict per-request context isolation for MCP tools under concurrent requests
_current_auth: ContextVar[AuthContext | None] = ContextVar("twiggy_current_auth", default=None)


def set_current_auth(ctx: AuthContext | None) -> Any:
    return _current_auth.set(ctx)


def reset_current_auth(token: Any) -> None:
    _current_auth.reset(token)


def get_current_auth_context() -> AuthContext:
    ctx = _current_auth.get()
    if ctx is None:
        raise PermissionError("Unauthenticated request: missing valid Bearer token")
    return ctx


def hash_token(raw_token: str) -> str:
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def generate_token() -> tuple[str, str]:
    raw = f"twg_{secrets.token_urlsafe(32)}"
    return raw, hash_token(raw)


def hash_password(password: str) -> str:
    return bcrypt.hashpw(password.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")


def verify_password(password: str, password_hash: str) -> bool:
    return bcrypt.checkpw(password.encode("utf-8"), password_hash.encode("utf-8"))


async def create_user_with_token(
    *,
    email: str | None,
    password: str | None,
    address: str,
    city: str,
    diet: str,
    allergens: list[str],
    budget_rupees: int,
    is_eval: bool,
    lat: float | None = None,
    lng: float | None = None,
) -> tuple[UUID, str]:
    canon_city = normalize_city(city)
    canon_diet = normalize_diet(diet)
    canon_allergens = normalize_allergens(allergens)
    default_lat, default_lng = resolve_city_coords(canon_city)
    use_lat = float(lat) if lat is not None else default_lat
    use_lng = float(lng) if lng is not None else default_lng
    pw_hash = hash_password(password) if password else None

    raw_token, token_digest = generate_token()
    expires_at = datetime.now(UTC) + timedelta(days=TOKEN_TTL_DAYS)

    pool = get_pool()
    async with pool.acquire() as conn:
        user_id = await conn.fetchval(
            """
            SELECT auth_create_user_with_token(
                $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12
            )
            """,
            email.strip().lower() if email else None,
            pw_hash,
            address.strip(),
            use_lat,
            use_lng,
            canon_city,
            canon_diet,
            canon_allergens,
            int(budget_rupees),
            is_eval,
            token_digest,
            expires_at,
        )
    return user_id, raw_token


async def login_with_password(
    email: str,
    password: str,
    *,
    expected_role: str | None = None,
) -> tuple[UUID, str, dict[str, Any]]:
    pool = get_pool()
    async with pool.acquire() as conn:
        row = await conn.fetchrow("SELECT * FROM auth_lookup_login($1)", email.strip().lower())
        if row is None or not row["password_hash"]:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid email or password",
            )
        if not verify_password(password, row["password_hash"]):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid email or password",
            )
        actual_role = str(row["role"] or "customer")
        if expected_role is not None and actual_role != expected_role:
            portal = "Admin Portal" if actual_role == "admin" else "Customer Login"
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"This account belongs to the {portal}. Please sign in there.",
            )
        raw_token, token_digest = generate_token()
        expires_at = datetime.now(UTC) + timedelta(days=TOKEN_TTL_DAYS)
        await conn.execute(
            "SELECT auth_issue_token($1, $2, $3)",
            row["user_id"],
            token_digest,
            expires_at,
        )
    user_payload = {
        "user_id": str(row["user_id"]),
        "email": row["email"],
        "role": actual_role,
        "address": row["address"] or "",
        "city": row["city"],
        "diet": row["diet"],
        "allergens": list(row["allergens"] or ()),
        "budget": int(row["budget_rupees"]),
    }
    return row["user_id"], raw_token, user_payload


_jwks_clients: dict[str, PyJWKClient] = {}


def _get_jwk_client(jwks_url: str) -> PyJWKClient:
    client = _jwks_clients.get(jwks_url)
    if client is None:
        client = PyJWKClient(jwks_url, cache_keys=True, lifespan=300)
        _jwks_clients[jwks_url] = client
    return client


async def verify_neon_auth_jwt(neon_token: str) -> dict[str, Any]:
    """Verify a Neon Managed Better Auth EdDSA (Ed25519) JWT via JWKS."""
    settings = get_settings()
    if not settings.neon_auth_jwks_url or not settings.neon_auth_issuer:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Neon Auth is not configured on the backend.",
        )

    def _decode() -> dict[str, Any]:
        jwk_client = _get_jwk_client(settings.neon_auth_jwks_url)
        signing_key = jwk_client.get_signing_key_from_jwt(neon_token)
        return jwt.decode(
            neon_token,
            signing_key.key,
            algorithms=["EdDSA"],
            issuer=settings.neon_auth_issuer,
            audience=settings.neon_auth_issuer,
            leeway=60,
            options={"require": ["exp", "sub", "email"]},
        )

    try:
        claims = await asyncio.to_thread(_decode)
    except jwt.PyJWTError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=f"Invalid Neon Auth token: {exc}",
        ) from exc

    email = str(claims.get("email") or "").strip().lower()
    if not email or "@" not in email:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Neon Auth token did not contain a valid email.",
        )
    return claims


async def login_or_create_oauth_customer(
    *,
    email: str,
    address: str = "",
    city: str = "Bengaluru",
    diet: str = "veg",
    allergens: list[str] | None = None,
    budget_rupees: int = 500,
) -> tuple[UUID, str, dict[str, Any]]:
    """Link or create a customer account from a verified OAuth email (never grants admin)."""
    clean_email = email.strip().lower()
    pool = get_pool()
    async with pool.acquire() as conn:
        row = await conn.fetchrow("SELECT * FROM auth_lookup_login($1)", clean_email)
        if row is not None:
            actual_role = str(row["role"] or "customer")
            if actual_role != "customer":
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="This email belongs to an Admin account. Sign in via the Admin Portal.",
                )
            raw_token, token_digest = generate_token()
            expires_at = datetime.now(UTC) + timedelta(days=TOKEN_TTL_DAYS)
            await conn.execute(
                "SELECT auth_issue_token($1, $2, $3)",
                row["user_id"],
                token_digest,
                expires_at,
            )
            user_payload = {
                "user_id": str(row["user_id"]),
                "email": row["email"],
                "role": "customer",
                "address": row["address"] or "",
                "city": row["city"],
                "diet": row["diet"],
                "allergens": list(row["allergens"] or ()),
                "budget": int(row["budget_rupees"]),
            }
            return row["user_id"], raw_token, user_payload

    canon_city = normalize_city(city)
    canon_diet = normalize_diet(diet)
    canon_allergens = normalize_allergens(allergens or [])
    use_address = address.strip() or f"Central {canon_city}"
    user_id, raw_token = await create_user_with_token(
        email=clean_email,
        password=None,
        address=use_address,
        city=canon_city,
        diet=canon_diet,
        allergens=canon_allergens,
        budget_rupees=int(budget_rupees),
        is_eval=False,
    )
    return (
        user_id,
        raw_token,
        {
            "user_id": str(user_id),
            "email": clean_email,
            "role": "customer",
            "address": use_address,
            "city": canon_city,
            "diet": canon_diet,
            "allergens": canon_allergens,
            "budget": int(budget_rupees),
        },
    )


async def revoke_bearer_token(raw_token: str) -> None:
    if not raw_token or not raw_token.strip():
        return
    token_digest = hash_token(raw_token.strip())
    _token_cache.pop(token_digest, None)
    pool = get_pool()
    async with pool.acquire() as conn:
        await conn.execute("SELECT auth_revoke_token($1)", token_digest)


async def resolve_bearer_token(raw_token: str) -> AuthContext | None:
    if not raw_token or not raw_token.strip():
        return None
    token_digest = hash_token(raw_token.strip())
    now_mono = time.monotonic()
    cached = _token_cache.get(token_digest)
    if cached is not None and cached[0] > now_mono:
        return cached[1]
    pool = get_pool()
    async with pool.acquire() as conn:
        row = await conn.fetchrow("SELECT * FROM auth_resolve_token($1)", token_digest)
    if row is None:
        _token_cache.pop(token_digest, None)
        return None
    ctx = AuthContext(
        user_id=row["user_id"],
        city=row["city"],
        lat=float(row["lat"]),
        lng=float(row["lng"]),
        diet=row["diet"],
        allergens=tuple(row["allergens"] or ()),
        budget_rupees=int(row["budget_rupees"]),
        address=row["address"] or "",
        role=str(row["role"] or "customer"),
        email=row["email"],
    )
    if len(_token_cache) > 512:
        _token_cache.clear()
    _token_cache[token_digest] = (now_mono + TOKEN_CACHE_TTL_SECONDS, ctx)
    return ctx


def extract_bearer_token(authorization: str | None) -> str | None:
    if not authorization:
        return None
    parts = authorization.strip().split(" ", 1)
    if len(parts) != 2 or parts[0].lower() != "bearer":
        return None
    return parts[1].strip() or None


async def get_current_user(
    authorization: Annotated[str | None, Header()] = None,
) -> AuthContext:
    token = extract_bearer_token(authorization)
    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing Authorization: Bearer <token> header",
        )
    ctx = await resolve_bearer_token(token)
    if ctx is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired Bearer token",
        )
    return ctx


CurrentUser = Annotated[AuthContext, Depends(get_current_user)]


async def require_admin(user: CurrentUser) -> AuthContext:
    if user.role != "admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Admin privileges required.",
        )
    return user


AdminUser = Annotated[AuthContext, Depends(require_admin)]


async def get_masked_agent_profile(user_id: UUID) -> dict[str, Any]:
    """Read strictly non-PII fields through the security_invoker view under RLS."""
    async with user_transaction(user_id) as conn:
        row = await conn.fetchrow(
            """
            SELECT id, city, lat, lng, diet, allergens, budget_rupees
            FROM v_agent_user_profile
            WHERE id = $1
            """,
            user_id,
        )
    if row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Profile not found")
    return {
        "user_id": str(row["id"]),
        "city": row["city"],
        "lat": float(row["lat"]),
        "lng": float(row["lng"]),
        "diet": row["diet"],
        "allergens": list(row["allergens"] or ()),
        "budget": int(row["budget_rupees"]),
    }


async def update_user_profile(
    user_id: UUID,
    *,
    address: str | None = None,
    city: str | None = None,
    diet: str | None = None,
    allergens: list[str] | None = None,
    budget_rupees: int | None = None,
) -> dict[str, Any]:
    async with user_transaction(user_id) as conn:
        current = await conn.fetchrow(
            """
            SELECT address, city, lat, lng, diet, allergens, budget_rupees
            FROM users
            WHERE id = $1
            """,
            user_id,
        )
        if current is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Profile not found")

        new_city = normalize_city(city) if city is not None else current["city"]
        new_lat, new_lng = (
            resolve_city_coords(new_city)
            if city is not None
            else (float(current["lat"]), float(current["lng"]))
        )
        new_diet = normalize_diet(diet) if diet is not None else current["diet"]
        new_allergens = (
            normalize_allergens(allergens)
            if allergens is not None
            else list(current["allergens"] or ())
        )
        new_address = address.strip() if address is not None else current["address"]
        new_budget = (
            int(budget_rupees) if budget_rupees is not None else int(current["budget_rupees"])
        )

        row = await conn.fetchrow(
            """
            UPDATE users
            SET address = $2,
                city = $3,
                lat = $4,
                lng = $5,
                diet = $6,
                allergens = $7,
                budget_rupees = $8
            WHERE id = $1
            RETURNING id, email, role, address, city, lat, lng, diet, allergens, budget_rupees
            """,
            user_id,
            new_address,
            new_city,
            new_lat,
            new_lng,
            new_diet,
            new_allergens,
            new_budget,
        )
    _invalidate_user_token_cache(user_id)
    return {
        "user_id": str(row["id"]),
        "email": row["email"],
        "role": str(row["role"] or "customer"),
        "address": row["address"],
        "city": row["city"],
        "diet": row["diet"],
        "allergens": list(row["allergens"] or ()),
        "budget": int(row["budget_rupees"]),
    }
