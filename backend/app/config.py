from functools import lru_cache
from urllib.parse import parse_qsl, urlencode, urlparse, urlunparse

from pydantic_settings import BaseSettings, SettingsConfigDict


def normalize_asyncpg_dsn(dsn: str) -> str:
    """Strip libpq-only query params like channel_binding that asyncpg rejects."""
    if not dsn:
        return dsn
    parsed = urlparse(dsn)
    params = [(k, v) for k, v in parse_qsl(parsed.query) if k != "channel_binding"]
    return urlunparse(parsed._replace(query=urlencode(params)))


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    database_admin_url: str = ""
    database_app_url: str = ""

    llm_provider: str = "gemini"
    llm_model: str = "gemini-3.8-flash"
    llm_api_key: str = ""

    app_env: str = "development"
    mcp_loopback_url: str = "http://127.0.0.1:8000/mcp"
    allowed_hosts: str = ""
    cors_origins: str = "*"

    neon_auth_base_url: str = ""
    neon_auth_jwks_url: str = ""

    @property
    def neon_auth_issuer(self) -> str:
        if not self.neon_auth_base_url:
            return ""
        parsed = urlparse(self.neon_auth_base_url)
        if not parsed.scheme or not parsed.netloc:
            return ""
        return f"{parsed.scheme}://{parsed.netloc}"

    @property
    def admin_asyncpg_url(self) -> str:
        return normalize_asyncpg_dsn(self.database_admin_url)

    @property
    def active_app_db_url(self) -> str:
        raw = self.database_app_url or self.database_admin_url
        return normalize_asyncpg_dsn(raw)

    @property
    def allowed_host_list(self) -> list[str]:
        base = ["127.0.0.1:*", "localhost:*", "[::1]:*"]
        extra = [h.strip() for h in self.allowed_hosts.split(",") if h.strip()]
        return base + extra


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
