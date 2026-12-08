"""Gemini client wrapper for structured and plain-text responses."""
from collections.abc import Iterator
import json
from typing import Any

from google import genai

from app.core.config import get_settings

settings = get_settings()
_client: genai.Client | None = None


def get_client() -> genai.Client:
    global _client
    if _client is None:
        if not settings.gemini_api_key:
            raise RuntimeError(
                "GEMINI_API_KEY belum diatur. Salin .env.example menjadi .env lalu isi key."
            )
        _client = genai.Client(api_key=settings.gemini_api_key)
    return _client


def _build_config(
    system_prompt: str,
    *,
    json_mode: bool = False,
    max_output_tokens: int | None = None,
) -> dict[str, Any]:
    config: dict[str, Any] = {"system_instruction": system_prompt}
    if json_mode:
        config["response_mime_type"] = "application/json"
    if max_output_tokens is not None:
        config["max_output_tokens"] = max_output_tokens
    return config


def generate_json(
    system_prompt: str,
    user_content: str,
    *,
    max_output_tokens: int | None = None,
) -> dict[str, Any]:
    """
    Sends a prompt to Gemini and parses the response as JSON.

    Raise ValueError when Gemini does not return a JSON object.
    """
    from app.core.orchestrator import run

    def request() -> dict[str, Any]:
        client = get_client()
        response = client.models.generate_content(
            model=settings.gemini_model,
            contents=user_content,
            config=_build_config(
                system_prompt,
                json_mode=True,
                max_output_tokens=max_output_tokens,
            ),
        )
        text = response.text or ""
        try:
            result = json.loads(text)
        except json.JSONDecodeError as exc:
            raise ValueError("Respons AI bukan JSON yang valid.") from exc
        if not isinstance(result, dict):
            raise ValueError("Respons AI harus berupa objek JSON.")
        return result

    return run("Gemini JSON", request)


def generate_text(
    system_prompt: str,
    user_content: str,
    *,
    max_output_tokens: int | None = None,
) -> str:
    """Plain-text generation, used for the free-form Ask Mentor chat."""
    from app.core.orchestrator import run

    def request() -> str:
        client = get_client()
        response = client.models.generate_content(
            model=settings.gemini_model,
            contents=user_content,
            config=_build_config(
                system_prompt,
                max_output_tokens=max_output_tokens,
            ),
        )
        text = response.text or ""
        if not text.strip():
            raise ValueError("Gemini mengembalikan jawaban kosong.")
        return text

    return run("Gemini text", request)


def generate_text_stream(
    system_prompt: str,
    user_content: str,
    *,
    max_output_tokens: int | None = None,
) -> Iterator[str]:
    """Streams plain-text chunks from Gemini for interactive Mentor replies."""
    client = get_client()
    stream = client.models.generate_content_stream(
        model=settings.gemini_model,
        contents=user_content,
        config=_build_config(
            system_prompt,
            max_output_tokens=max_output_tokens,
        ),
    )
    emitted = False
    for chunk in stream:
        text = getattr(chunk, "text", None) or ""
        if text:
            emitted = True
            yield text
    if not emitted:
        raise ValueError("Gemini mengembalikan jawaban kosong.")
