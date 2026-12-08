"""
Service backing Ask Mentor: loads recent history for a session,
sends it to Gemini, and persists both sides of the exchange.
"""
from sqlalchemy.orm import Session

from app.core.gemini import generate_text
from app.database.models import ChatMessage
from app.prompts import mentor
from app.core.config import get_settings

settings = get_settings()


def chat(
    db: Session,
    session_id: str,
    message: str,
    context_code: str | None = None,
    context_language: str | None = None,
) -> str:
    history_rows = (
        db.query(ChatMessage)
        .filter(ChatMessage.session_id == session_id)
        .order_by(ChatMessage.created_at.desc())
        .limit(settings.mentor_history_limit)
        .all()
    )
    history = [
        {"role": row.role, "content": row.content}
        for row in reversed(history_rows)
    ]

    content = mentor.build_user_content(
        history, message, context_code, context_language
    )
    reply = generate_text(mentor.SYSTEM_PROMPT, content)

    db.add(ChatMessage(session_id=session_id, role="user", content=message))
    db.add(ChatMessage(session_id=session_id, role="assistant", content=reply))
    db.commit()

    return reply
