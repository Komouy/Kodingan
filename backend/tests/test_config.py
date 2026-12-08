import pytest
from pydantic import ValidationError

from app.core.config import Settings


def test_settings_normalize_and_split_allowed_origins():
    settings = Settings(
        _env_file=None,
        allowed_origins=" https://example.com/,http://localhost:3000 ",
    )

    assert settings.allowed_origins_list == [
        "https://example.com",
        "http://localhost:3000",
    ]


@pytest.mark.parametrize(
    "allowed_origins",
    [
        "",
        "https://example.com,",
        "*,https://example.com",
        "ftp://example.com",
        "https://example.com/path",
        "https://example.com:invalid",
    ],
)
def test_settings_reject_invalid_allowed_origins(allowed_origins):
    with pytest.raises(ValidationError):
        Settings(_env_file=None, allowed_origins=allowed_origins)


@pytest.mark.parametrize(
    "field",
    [
        "max_code_chars",
        "max_message_chars",
        "max_topic_chars",
        "mentor_history_limit",
    ],
)
def test_settings_reject_non_positive_limits(field):
    with pytest.raises(ValidationError):
        Settings(_env_file=None, **{field: 0})


@pytest.mark.parametrize("field", ["gemini_model", "database_url"])
def test_settings_reject_blank_required_strings(field):
    with pytest.raises(ValidationError):
        Settings(_env_file=None, **{field: "  "})
