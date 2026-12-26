"""Authentication, profile management, and mandatory automated eval token contract."""

from __future__ import annotations

from typing import Annotated, Any

import asyncpg
from fastapi import APIRouter, Header, HTTPException, status
from pydantic import BaseModel, Field, field_validator

from app.auth import (
    CurrentUser,
    create_user_with_token,
    extract_bearer_token,
    login_or_create_oauth_customer,
    login_with_password,
    revoke_bearer_token,
    update_user_profile,
    verify_neon_auth_jwt,
)
from app.guardrails import normalize_allergens, normalize_city, normalize_diet

router = APIRouter(prefix="/api", tags=["auth"])


class EvalTokenRequest(BaseModel):
    diet: str = "veg"
    allergens: list[str] = Field(default_factory=list)
    city: str = "Bengaluru"
    budget: int = Field(default=500, gt=0)
    address: str = ""

    @field_validator("diet")
    @classmethod
    def _validate_diet(cls, v: str) -> str:
        return normalize_diet(v)

    @field_validator("allergens")
    @classmethod
    def _validate_allergens(cls, v: list[str]) -> list[str]:
        return normalize_allergens(v)

    @field_validator("city")
    @classmethod
    def _validate_city(cls, v: str) -> str:
        return normalize_city(v)


class EvalTokenResponse(BaseModel):
    token: str


class SignupRequest(BaseModel):
    email: str = Field(min_length=3)
    password: str = Field(min_length=6)
    address: str = ""
    city: str = "Bengaluru"
    diet: str = "veg"
    allergens: list[str] = Field(default_factory=list)
    budget: int = Field(default=500, gt=0)

    @field_validator("diet")
    @classmethod
    def _validate_diet(cls, v: str) -> str:
        return normalize_diet(v)

    @field_validator("allergens")
    @classmethod
    def _validate_allergens(cls, v: list[str]) -> list[str]:
        return normalize_allergens(v)

    @field_validator("city")
    @classmethod
    def _validate_city(cls, v: str) -> str:
        return normalize_city(v)


class LoginRequest(BaseModel):
    email: str
    password: str


class NeonExchangeRequest(BaseModel):
    neon_token: str = Field(min_length=10)
    address: str = ""
    city: str = "Bengaluru"
    diet: str = "veg"
    allergens: list[str] = Field(default_factory=list)
    budget: int = Field(default=500, gt=0)

    @field_validator("diet")
    @classmethod
    def _validate_diet(cls, v: str) -> str:
        return normalize_diet(v)

    @field_validator("allergens")
    @classmethod
    def _validate_allergens(cls, v: list[str]) -> list[str]:
        return normalize_allergens(v)

    @field_validator("city")
    @classmethod
    def _validate_city(cls, v: str) -> str:
        return normalize_city(v)


class ProfileUpdateRequest(BaseModel):
    address: str | None = None
    city: str | None = None
    diet: str | None = None
    allergens: list[str] | None = None
    budget: int | None = Field(default=None, gt=0)


@router.post("/eval/token", response_model=EvalTokenResponse)
async def create_eval_token(body: EvalTokenRequest) -> EvalTokenResponse:
    """Mandatory automated test contract: create isolated eval user and return Bearer token."""
    _, raw_token = await create_user_with_token(
        email=None,
        password=None,
        address=body.address or f"Central {body.city}",
        city=body.city,
        diet=body.diet,
        allergens=body.allergens,
        budget_rupees=body.budget,
        is_eval=True,
    )
    return EvalTokenResponse(token=raw_token)


@router.post("/auth/signup", status_code=status.HTTP_201_CREATED)
async def signup(body: SignupRequest) -> dict[str, Any]:
    try:
        user_id, raw_token = await create_user_with_token(
            email=body.email,
            password=body.password,
            address=body.address or f"Central {body.city}",
            city=body.city,
            diet=body.diet,
            allergens=body.allergens,
            budget_rupees=body.budget,
            is_eval=False,
        )
    except asyncpg.UniqueViolationError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with this email already exists",
        ) from exc
    return {
        "token": raw_token,
        "user": {
            "user_id": str(user_id),
            "email": body.email.strip().lower(),
            "role": "customer",
            "address": body.address or f"Central {body.city}",
            "city": body.city,
            "diet": body.diet,
            "allergens": body.allergens,
            "budget": body.budget,
        },
    }


@router.post("/auth/login")
async def login(body: LoginRequest) -> dict[str, Any]:
    user_id, raw_token, user = await login_with_password(body.email, body.password)
    return {"token": raw_token, "user_id": str(user_id), "user": user}


@router.post("/auth/customer/login")
async def customer_login(body: LoginRequest) -> dict[str, Any]:
    user_id, raw_token, user = await login_with_password(
        body.email, body.password, expected_role="customer"
    )
    return {"token": raw_token, "user_id": str(user_id), "user": user}


@router.post("/auth/admin/login")
async def admin_login(body: LoginRequest) -> dict[str, Any]:
    user_id, raw_token, user = await login_with_password(
        body.email, body.password, expected_role="admin"
    )
    return {"token": raw_token, "user_id": str(user_id), "user": user}


@router.post("/auth/neon/exchange")
async def neon_exchange(body: NeonExchangeRequest) -> dict[str, Any]:
    """Verify a Neon Managed Better Auth EdDSA JWT and issue a customer Bearer token."""
    claims = await verify_neon_auth_jwt(body.neon_token)
    user_id, raw_token, user = await login_or_create_oauth_customer(
        email=str(claims["email"]),
        address=body.address,
        city=body.city,
        diet=body.diet,
        allergens=body.allergens,
        budget_rupees=body.budget,
    )
    return {"token": raw_token, "user_id": str(user_id), "user": user}


@router.post("/auth/logout")
async def logout(
    _user: CurrentUser,
    authorization: Annotated[str | None, Header()] = None,
) -> dict[str, str]:
    token = extract_bearer_token(authorization)
    if token:
        await revoke_bearer_token(token)
    return {"status": "logged_out"}


@router.get("/auth/me")
async def get_me(user: CurrentUser) -> dict[str, Any]:
    return {
        "user_id": str(user.user_id),
        "email": user.email,
        "role": user.role,
        "address": user.address,
        "city": user.city,
        "diet": user.diet,
        "allergens": list(user.allergens),
        "budget": user.budget_rupees,
    }


@router.get("/profile")
async def get_profile(user: CurrentUser) -> dict[str, Any]:
    return {
        "user_id": str(user.user_id),
        "email": user.email,
        "role": user.role,
        "address": user.address,
        "city": user.city,
        "diet": user.diet,
        "allergens": list(user.allergens),
        "budget": user.budget_rupees,
    }


@router.patch("/profile")
async def patch_profile(body: ProfileUpdateRequest, user: CurrentUser) -> dict[str, Any]:
    try:
        return await update_user_profile(
            user.user_id,
            address=body.address,
            city=body.city,
            diet=body.diet,
            allergens=body.allergens,
            budget_rupees=body.budget,
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)
        ) from exc
