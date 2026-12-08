import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.exception_handlers import http_exception_handler
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.api import ai_proxy, analyze, exercises, explain, learning, mentor
from app.core.config import get_settings
from app.database.db import init_db

settings = get_settings()
logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(_: FastAPI):
    init_db()
    yield


app = FastAPI(
    title="Kodingin API",
    description="Backend for Kodingin — an AI-powered interactive programming learning assistant.",
    version="0.1.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.allowed_origins_list,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(explain.router)
app.include_router(analyze.router)
app.include_router(exercises.router)
app.include_router(mentor.router)
app.include_router(learning.router)
app.include_router(ai_proxy.router)


@app.get("/api/v1/health")
def health() -> dict[str, object]:
    return {"success": True, "data": {"status": "ok"}}


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(
    request: Request, exc: RequestValidationError
) -> JSONResponse:
    errors = exc.errors()
    logger.info(
        "Request validation failed for %s (%d field errors)",
        request.url.path,
        len(errors),
    )
    return JSONResponse(
        status_code=422,
        content={
            "success": False,
            "error": {
                "code": "VALIDATION_ERROR",
                "message": "Permintaan berisi kolom yang tidak valid atau terlalu panjang.",
                "details": [
                    {
                        "location": error["loc"],
                        "message": error["msg"],
                        "type": error["type"],
                    }
                    for error in errors
                ],
            },
        },
    )


@app.exception_handler(HTTPException)
async def http_exception_response_handler(
    request: Request, exc: HTTPException
) -> JSONResponse:
    if exc.status_code == 404:
        return JSONResponse(
            status_code=exc.status_code,
            headers=exc.headers,
            content={
                "success": False,
                "error": {
                    "code": "NOT_FOUND",
                    "message": str(exc.detail),
                },
            },
        )
    return await http_exception_handler(request, exc)


@app.exception_handler(ValueError)
async def ai_value_exception_handler(
    request: Request, exc: ValueError
) -> JSONResponse:
    logger.warning("AI response validation failed for %s", request.url.path)
    return JSONResponse(
        status_code=502,
        content={
            "success": False,
            "error": {
                "code": "AI_RESPONSE_ERROR",
                "message": "Respons AI tidak sesuai format yang diharapkan.",
            },
        },
    )


@app.exception_handler(RuntimeError)
async def ai_runtime_exception_handler(
    request: Request, exc: RuntimeError
) -> JSONResponse:
    cause = exc.__cause__
    logger.error(
        "AI request failed for %s (%s)",
        request.url.path,
        type(cause).__name__ if cause else type(exc).__name__,
    )
    return JSONResponse(
        status_code=503,
        content={
            "success": False,
            "error": {
                "code": "AI_SERVICE_ERROR",
                "message": "Layanan AI gagal memproses permintaan setelah beberapa percobaan.",
            },
        },
    )
