import pytest
from google.genai.errors import ServerError

from app.core import orchestrator
from app.core.orchestrator import run


def test_run_returns_function_result():
    assert run("test", lambda: "ok") == "ok"


def test_run_does_not_retry_invalid_response():
    calls = 0

    def fail_with_invalid_response():
        nonlocal calls
        calls += 1
        raise ValueError("invalid JSON")

    with pytest.raises(ValueError, match="invalid JSON"):
        run("test", fail_with_invalid_response)

    assert calls == 1


def test_run_does_not_retry_non_transient_errors():
    calls = 0

    def fail_with_configuration_error():
        nonlocal calls
        calls += 1
        raise RuntimeError("configuration error")

    with pytest.raises(RuntimeError, match="test generation failed"):
        run("test", fail_with_configuration_error)

    assert calls == 1


def test_run_retries_transient_server_errors(monkeypatch):
    calls = 0
    monkeypatch.setattr(orchestrator.time, "sleep", lambda _: None)

    def fail_once():
        nonlocal calls
        calls += 1
        if calls == 1:
            raise ServerError(503, {})
        return "ok"

    assert run("test", fail_once) == "ok"
    assert calls == 2
