"""
Application configuration, loaded from environment variables (.env).
"""
from functools import lru_cache
from pathlib import Path
from urllib.parse import urlsplit

from pydantic import Field, ValidationInfo, field_validator

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=Path(__file__).resolve().parents[2] / ".env",
        env_file_encoding="utf-8",
    )

    gemini_api_key: str = ""
    gemini_model: str = "gemini-3.5-flash-lite"
    database_url: str = "sqlite:///./codementor.db"
    allowed_origins: str = "*"
    max_code_chars: int = Field(default=20_000, gt=0)
    max_message_chars: int = Field(default=4_000, gt=0)
    max_topic_chars: int = Field(default=4_000, gt=0)
    mentor_history_limit: int = Field(default=20, gt=0)
    proxy_rate_limit_requests: int = Field(default=30, gt=0)
    proxy_rate_limit_window_seconds: int = Field(default=3600, gt=0)
    proxy_max_input_chars: int = Field(default=60_000, gt=0)
    proxy_max_output_tokens: int = Field(default=4_096, gt=0)
    proxy_access_token: str = ""

    @field_validator("gemini_api_key", "gemini_model", "database_url", "proxy_access_token")
    @classmethod
    def strip_string_settings(cls, value: str, info: ValidationInfo) -> str:
        normalized = value.strip()
        if info.field_name not in {"gemini_api_key", "proxy_access_token"} and not normalized:
            raise ValueError(f"{info.field_name} must not be empty")
        return normalized

    @field_validator("allowed_origins")
    @classmethod
    def validate_allowed_origins(cls, value: str) -> str:
        raw_origins = value.split(",")
        origins = [origin.strip() for origin in raw_origins]
        if not value.strip() or any(not origin for origin in origins):
            raise ValueError("allowed_origins must contain valid origins")
        if "*" in origins:
            if len(origins) != 1:
                raise ValueError("wildcard origin cannot be combined with other origins")
            return "*"

        normalized_origins: list[str] = []
        for origin in origins:
            parsed = urlsplit(origin)
            if (
                parsed.scheme not in {"http", "https"}
                or not parsed.netloc
                or parsed.username is not None
                or parsed.password is not None
                or parsed.path not in {"", "/"}
                or parsed.query
                or parsed.fragment
            ):
                raise ValueError(
                    "each allowed origin must be an http or https origin"
                )
            try:
                parsed.port
            except ValueError as exc:
                raise ValueError("allowed origin contains an invalid port") from exc
            normalized_origins.append(origin.rstrip("/"))

        return ",".join(dict.fromkeys(normalized_origins))

    @property
    def allowed_origins_list(self) -> list[str]:
        if self.allowed_origins.strip() == "*":
            return ["*"]
        return [
            origin.strip()
            for origin in self.allowed_origins.split(",")
            if origin.strip()
        ]


@lru_cache
def get_settings() -> Settings:
    return Settings()
