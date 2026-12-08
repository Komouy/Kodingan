import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database.db import get_db
from app.database.models import Base
from app.main import app


@pytest.fixture
def client(monkeypatch):
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=engine)
    test_sessions = sessionmaker(bind=engine, autoflush=False, autocommit=False)

    def override_get_db():
        db = test_sessions()
        try:
            yield db
        finally:
            db.close()

    monkeypatch.setattr("app.main.init_db", lambda: None)
    app.dependency_overrides[get_db] = override_get_db
    with TestClient(app) as test_client:
        yield test_client
    app.dependency_overrides.clear()
    engine.dispose()


def test_health(client):
    response = client.get("/api/v1/health")
    assert response.status_code == 200
    assert response.json() == {"success": True, "data": {"status": "ok"}}


def test_explain_rejects_empty_code(client):
    response = client.post(
        "/api/v1/code/explain",
        json={"code": "", "language": "python"},
    )
    assert response.status_code == 422
    body = response.json()
    assert body["success"] is False
    assert body["error"]["code"] == "VALIDATION_ERROR"


def test_explain_rejects_whitespace_only_code(client):
    response = client.post(
        "/api/v1/code/explain",
        json={"code": " \n\t ", "language": "python"},
    )
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "VALIDATION_ERROR"


def test_explain_rejects_malformed_ai_response(client, monkeypatch):
    monkeypatch.setattr(
        "app.services.code_service.generate_json",
        lambda *_: {"summary": "Ringkasan tanpa kolom lainnya"},
    )
    response = client.post(
        "/api/v1/code/explain",
        json={"code": "print('hello')", "language": "python"},
    )
    assert response.status_code == 502
    assert response.json()["error"]["code"] == "AI_RESPONSE_ERROR"


def test_explain_rejects_oversized_code(client):
    response = client.post(
        "/api/v1/code/explain",
        json={"code": "x" * 20_001, "language": "python"},
    )
    assert response.status_code == 422
    assert "x" * 100 not in response.text


def test_explain_rejects_blank_language(client):
    response = client.post(
        "/api/v1/code/explain",
        json={"code": "print('hello')", "language": " "},
    )
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "VALIDATION_ERROR"


def test_learning_progress_shape(client):
    response = client.get("/api/v1/learning/progress")
    assert response.status_code == 200
    data = response.json()["data"]
    assert set(data) == {
        "exercises_generated",
        "submissions",
        "correct_submissions",
        "accuracy",
        "mentor_sessions",
    }


def test_learning_history_is_empty_for_new_database(client):
    response = client.get("/api/v1/learning/history")
    assert response.status_code == 200
    assert response.json()["data"] == {"chat_messages": [], "exercises": []}


def test_evaluate_returns_not_found_for_unknown_exercise(client):
    response = client.post(
        "/api/v1/exercises/evaluate",
        json={
            "exercise_id": 1,
            "exercise_prompt": "Latihan",
            "answer": "Jawaban",
            "language": "python",
        },
    )
    assert response.status_code == 404
    assert response.json() == {
        "success": False,
        "error": {
            "code": "NOT_FOUND",
            "message": "Latihan tidak ditemukan.",
        },
    }


def test_mentor_rejects_oversized_context_without_echoing_code(client):
    response = client.post(
        "/api/v1/mentor/chat",
        json={
            "session_id": "test",
            "message": "Jelaskan",
            "context_code": "sensitive_value " * 2_000,
            "context_language": "python",
        },
    )
    assert response.status_code == 422
    assert "sensitive_value" not in response.text


def test_mentor_rejects_whitespace_only_message(client):
    response = client.post(
        "/api/v1/mentor/chat",
        json={"session_id": "test", "message": " \n\t "},
    )
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "VALIDATION_ERROR"


def test_exercise_rejects_whitespace_only_topic(client):
    response = client.post(
        "/api/v1/exercises/generate",
        json={"topic_or_code": " \n\t ", "language": "python"},
    )
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "VALIDATION_ERROR"


def test_evaluate_rejects_whitespace_only_answer(client):
    response = client.post(
        "/api/v1/exercises/evaluate",
        json={
            "exercise_id": 1,
            "exercise_prompt": "Latihan",
            "answer": " \n\t ",
            "language": "python",
        },
    )
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "VALIDATION_ERROR"


def test_exercise_does_not_persist_malformed_ai_response(client, monkeypatch):
    monkeypatch.setattr(
        "app.services.exercise_service.generate_json",
        lambda *_: {"topic": "tanpa data latihan"},
    )
    response = client.post(
        "/api/v1/exercises/generate",
        json={"topic_or_code": "loop", "language": "python"},
    )
    assert response.status_code == 502
    assert response.json()["error"]["code"] == "AI_RESPONSE_ERROR"
    assert client.get("/api/v1/learning/history").json()["data"]["exercises"] == []


def test_evaluate_rejects_non_boolean_ai_score(client, monkeypatch):
    monkeypatch.setattr(
        "app.services.exercise_service.generate_json",
        lambda *_: {
            "topic": "loop",
            "difficulty": "Pemula",
            "prompt": "Buat perulangan",
            "starter_code": "",
            "hints": ["Mulai dari satu iterasi"],
        },
    )
    generated = client.post(
        "/api/v1/exercises/generate",
        json={"topic_or_code": "loop", "language": "python"},
    )
    assert generated.status_code == 200
    exercise_id = generated.json()["data"]["exercise_id"]

    monkeypatch.setattr(
        "app.services.exercise_service.generate_json",
        lambda *_: {
            "correct": "false",
            "score": "Perlu diperbaiki",
            "feedback": "Periksa kondisi perulangan",
            "improved_solution": "",
        },
    )
    response = client.post(
        "/api/v1/exercises/evaluate",
        json={
            "exercise_id": exercise_id,
            "exercise_prompt": "Buat perulangan",
            "answer": "for item in items: pass",
            "language": "python",
        },
    )
    assert response.status_code == 502
    assert response.json()["error"]["code"] == "AI_RESPONSE_ERROR"
