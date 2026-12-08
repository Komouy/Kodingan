"""Hybrid AI proxy endpoints with optional token check and per-client rate limiting."""
from collections import defaultdict, deque
from collections.abc import Iterator
import hmac
import json
from threading import Lock
import time

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel, Field

from app.api.schemas import NonBlankText
from app.core.config import get_settings
from app.core.gemini import generate_json, generate_text, generate_text_stream

router = APIRouter(prefix="/api/v1/ai", tags=["ai-proxy"])


class SlidingWindowRateLimiter:
    """Thread-safe in-memory sliding-window rate limiter keyed by client IP."""

    def __init__(self) -> None:
        self._buckets: dict[str, deque[float]] = defaultdict(deque)
        self._lock = Lock()

    def check(self, key: str, limit: int, window_seconds: int) -> tuple[bool, int]:
        now = time.monotonic()
        cutoff = now - window_seconds
        with self._lock:
            stale_keys = [
                bucket_key
                for bucket_key, entries in self._buckets.items()
                if not entries or entries[-1] <= cutoff
            ]
            for bucket_key in stale_keys:
                del self._buckets[bucket_key]

            bucket = self._buckets[key]
            while bucket and bucket[0] <= cutoff:
                bucket.popleft()
            if len(bucket) >= limit:
                retry_after = max(1, int(bucket[0] + window_seconds - now) + 1)
                return False, retry_after
            bucket.append(now)
            return True, 0

    def reset(self) -> None:
        with self._lock:
            self._buckets.clear()


rate_limiter = SlidingWindowRateLimiter()


class ProxyGenerateRequest(BaseModel):
    system_prompt: NonBlankText = Field(max_length=20_000)
    user_content: NonBlankText = Field(max_length=120_000)
    json_mode: bool = False
    max_output_tokens: int | None = Field(default=None, gt=0)


class ProxyStreamRequest(BaseModel):
    system_prompt: NonBlankText = Field(max_length=20_000)
    user_content: NonBlankText = Field(max_length=120_000)
    max_output_tokens: int | None = Field(default=None, gt=0)


def _extract_client_ip(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for", "")
    if forwarded:
        first_hop = forwarded.split(",")[0].strip()
        if first_hop:
            return first_hop
    if request.client and request.client.host:
        return request.client.host
    return "unknown"


def _extract_proxy_token(request: Request) -> str:
    direct = request.headers.get("x-proxy-token", "").strip()
    if direct:
        return direct
    auth = request.headers.get("authorization", "").strip()
    if auth.lower().startswith("bearer "):
        return auth[7:].strip()
    return ""


def _verify_proxy_token(request: Request) -> JSONResponse | None:
    cfg = get_settings()
    if cfg.proxy_access_token:
        provided = _extract_proxy_token(request)
        if not provided or not hmac.compare_digest(provided, cfg.proxy_access_token):
            return JSONResponse(
                status_code=401,
                content={
                    "success": False,
                    "error": {
                        "code": "UNAUTHORIZED",
                        "message": "Token akses server Kodingin tidak valid.",
                    },
                },
            )
    return None


def _enforce_rate_limit(request: Request) -> JSONResponse | None:
    cfg = get_settings()
    client_ip = _extract_client_ip(request)
    allowed, retry_after = rate_limiter.check(
        client_ip,
        cfg.proxy_rate_limit_requests,
        cfg.proxy_rate_limit_window_seconds,
    )
    if not allowed:
        return JSONResponse(
            status_code=429,
            headers={"Retry-After": str(retry_after)},
            content={
                "success": False,
                "error": {
                    "code": "RATE_LIMIT_EXCEEDED",
                    "message": (
                        "Batas kuota server bawaan Kodingin tercapai. "
                        "Coba lagi nanti atau masukkan API key Gemini pribadimu."
                    ),
                },
            },
        )
    return None


def _enforce_input_bounds(system_prompt: str, user_content: str, requested_tokens: int | None) -> int:
    cfg = get_settings()
    if len(system_prompt) + len(user_content) > cfg.proxy_max_input_chars:
        raise HTTPException(
            status_code=422,
            detail="Total panjang prompt melebihi batas server bawaan Kodingin.",
        )
    if requested_tokens is None:
        return cfg.proxy_max_output_tokens
    return min(requested_tokens, cfg.proxy_max_output_tokens)


@router.post("/generate")
def proxy_generate(payload: ProxyGenerateRequest, request: Request):
    unauthorized = _verify_proxy_token(request)
    if unauthorized is not None:
        return unauthorized

    max_tokens = _enforce_input_bounds(
        payload.system_prompt,
        payload.user_content,
        payload.max_output_tokens,
    )
    limited = _enforce_rate_limit(request)
    if limited is not None:
        return limited

    if payload.json_mode:
        result = generate_json(
            payload.system_prompt,
            payload.user_content,
            max_output_tokens=max_tokens,
        )
        return {"success": True, "data": {"json": result}}

    text = generate_text(
        payload.system_prompt,
        payload.user_content,
        max_output_tokens=max_tokens,
    )
    return {"success": True, "data": {"text": text}}


@router.post("/stream")
def proxy_stream(payload: ProxyStreamRequest, request: Request):
    unauthorized = _verify_proxy_token(request)
    if unauthorized is not None:
        return unauthorized

    max_tokens = _enforce_input_bounds(
        payload.system_prompt,
        payload.user_content,
        payload.max_output_tokens,
    )
    limited = _enforce_rate_limit(request)
    if limited is not None:
        return limited

    def event_stream() -> Iterator[str]:
        try:
            for chunk in generate_text_stream(
                payload.system_prompt,
                payload.user_content,
                max_output_tokens=max_tokens,
            ):
                yield f"data: {json.dumps({'text': chunk})}\n\n"
            yield "data: [DONE]\n\n"
        except ValueError as exc:
            yield f"data: {json.dumps({'error': str(exc)})}\n\n"
        except Exception:
            yield f"data: {json.dumps({'error': 'Server Kodingin gagal meneruskan jawaban Gemini.'})}\n\n"

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
        },
    )
