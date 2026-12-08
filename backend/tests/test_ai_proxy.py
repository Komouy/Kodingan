from fastapi.testclient import TestClient
import pytest

from app.api import ai_proxy
from app.core.config import Settings
from app.main import app


@pytest.fixture
def proxy_client(monkeypatch):
    ai_proxy.rate_limiter.reset()
    monkeypatch.setattr("app.main.init_db", lambda: None)
    with TestClient(app) as client:
        yield client
    ai_proxy.rate_limiter.reset()


def test_proxy_generate_text_and_json(proxy_client, monkeypatch):
    monkeypatch.setattr(
        "app.api.ai_proxy.get_settings",
        lambda: Settings(_env_file=None),
    )
    monkeypatch.setattr(
        "app.api.ai_proxy.generate_text",
        lambda system_prompt, user_content, max_output_tokens=None: (
            f"Jawaban: {user_content} ({max_output_tokens})"
        ),
    )
    monkeypatch.setattr(
        "app.api.ai_proxy.generate_json",
        lambda system_prompt, user_content, max_output_tokens=None: {
            "summary": "Ringkasan",
            "max_tokens": max_output_tokens,
        },
    )

    text_resp = proxy_client.post(
        "/api/v1/ai/generate",
        json={
            "system_prompt": "Bantu belajar",
            "user_content": "Apa itu array?",
            "json_mode": False,
        },
    )
    assert text_resp.status_code == 200
    assert text_resp.json() == {
        "success": True,
        "data": {"text": "Jawaban: Apa itu array? (4096)"},
    }

    json_resp = proxy_client.post(
        "/api/v1/ai/generate",
        json={
            "system_prompt": "Bantu belajar",
            "user_content": "Jelaskan kode",
            "json_mode": True,
            "max_output_tokens": 512,
        },
    )
    assert json_resp.status_code == 200
    assert json_resp.json() == {
        "success": True,
        "data": {"json": {"summary": "Ringkasan", "max_tokens": 512}},
    }


def test_proxy_stream_emits_sse_chunks_and_done(proxy_client, monkeypatch):
    monkeypatch.setattr(
        "app.api.ai_proxy.get_settings",
        lambda: Settings(_env_file=None),
    )
    monkeypatch.setattr(
        "app.api.ai_proxy.generate_text_stream",
        lambda system_prompt, user_content, max_output_tokens=None: iter(
            ["Halo ", "dunia!"]
        ),
    )

    resp = proxy_client.post(
        "/api/v1/ai/stream",
        json={"system_prompt": "Mentor", "user_content": "Hai"},
    )
    assert resp.status_code == 200
    assert "text/event-stream" in resp.headers["content-type"]
    assert 'data: {"text": "Halo "}' in resp.text
    assert 'data: {"text": "dunia!"}' in resp.text
    assert "data: [DONE]" in resp.text


def test_proxy_enforces_optional_access_token(proxy_client, monkeypatch):
    monkeypatch.setattr(
        "app.api.ai_proxy.get_settings",
        lambda: Settings(_env_file=None, proxy_access_token="rahasia-123"),
    )
    monkeypatch.setattr(
        "app.api.ai_proxy.generate_text",
        lambda *args, **kwargs: "ok",
    )

    unauthorized = proxy_client.post(
        "/api/v1/ai/generate",
        json={"system_prompt": "Mentor", "user_content": "Tes"},
    )
    assert unauthorized.status_code == 401
    assert unauthorized.json()["error"]["code"] == "UNAUTHORIZED"

    wrong = proxy_client.post(
        "/api/v1/ai/generate",
        headers={"X-Proxy-Token": "salah"},
        json={"system_prompt": "Mentor", "user_content": "Tes"},
    )
    assert wrong.status_code == 401

    authorized = proxy_client.post(
        "/api/v1/ai/generate",
        headers={"X-Proxy-Token": "rahasia-123"},
        json={"system_prompt": "Mentor", "user_content": "Tes"},
    )
    assert authorized.status_code == 200


def test_proxy_enforces_rate_limit_and_input_bounds(proxy_client, monkeypatch):
    monkeypatch.setattr(
        "app.api.ai_proxy.get_settings",
        lambda: Settings(
            _env_file=None,
            proxy_rate_limit_requests=2,
            proxy_rate_limit_window_seconds=60,
            proxy_max_input_chars=50,
        ),
    )
    monkeypatch.setattr(
        "app.api.ai_proxy.generate_text",
        lambda *args, **kwargs: "ok",
    )

    oversized = proxy_client.post(
        "/api/v1/ai/generate",
        json={"system_prompt": "a" * 30, "user_content": "b" * 30},
    )
    assert oversized.status_code == 422

    # The 422 input check ran before rate limiting, so both 2 quota slots remain.
    ok_first = proxy_client.post(
        "/api/v1/ai/generate",
        json={"system_prompt": "abc", "user_content": "def"},
    )
    assert ok_first.status_code == 200

    ok_second = proxy_client.post(
        "/api/v1/ai/generate",
        json={"system_prompt": "abc", "user_content": "def"},
    )
    assert ok_second.status_code == 200

    limited = proxy_client.post(
        "/api/v1/ai/generate",
        json={"system_prompt": "abc", "user_content": "def"},
    )
    assert limited.status_code == 429
    assert int(limited.headers["retry-after"]) >= 1
    assert limited.json()["error"]["code"] == "RATE_LIMIT_EXCEEDED"
