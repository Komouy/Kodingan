"""Shared retry behavior for transient Gemini and network failures."""
import logging
import time
from collections.abc import Callable
from typing import TypeVar

import httpx
from google.genai.errors import APIError, ServerError

logger = logging.getLogger(__name__)
T = TypeVar("T")


def run(feature: str, fn: Callable[[], T], *, retries: int = 2) -> T:
    if retries < 0:
        raise ValueError("retries must not be negative")

    last_error: Exception | None = None
    for attempt in range(retries + 1):
        try:
            return fn()
        except Exception as exc:
            if isinstance(exc, ValueError):
                raise
            retryable = isinstance(
                exc,
                (ServerError, httpx.TimeoutException, httpx.NetworkError),
            ) or isinstance(exc, APIError) and exc.code == 429
            if not retryable:
                raise RuntimeError(f"{feature} generation failed") from exc

            last_error = exc
            if attempt >= retries:
                break
            logger.warning(
                "%s failed with a transient %s; retrying (%d/%d)",
                feature,
                type(exc).__name__,
                attempt + 1,
                retries,
            )
            time.sleep(min(0.25 * (2 ** attempt), 1.0))

    if last_error is None:
        raise RuntimeError(f"{feature} generation failed without an error")
    raise RuntimeError(
        f"{feature} generation failed after {retries + 1} attempts"
    ) from last_error
