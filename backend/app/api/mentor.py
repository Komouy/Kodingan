from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field, StringConstraints
from typing import Annotated

from app.api.schemas import Language, Message, settings
from sqlalchemy.orm import Session

from app.database.db import get_db
from app.services.mentor_service import chat

router = APIRouter(prefix="/api/v1/mentor", tags=["mentor"])


class ChatRequest(BaseModel):
    session_id: Annotated[
        str, StringConstraints(min_length=1, max_length=100, strip_whitespace=True)
    ]
    message: Message
    context_code: Annotated[
        str, StringConstraints(max_length=settings.max_code_chars)
    ] | None = None
    context_language: Language | None = None


@router.post("/chat")
def mentor_chat(request: ChatRequest, db: Session = Depends(get_db)):
    reply = chat(
        db,
        request.session_id,
        request.message,
        request.context_code,
        request.context_language,
    )
    return {"success": True, "data": {"reply": reply}}
