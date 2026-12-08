from fastapi import APIRouter, Depends, Query
from sqlalchemy import func
from sqlalchemy.orm import Session, selectinload

from app.database.db import get_db
from app.database.models import ChatMessage, Exercise, ExerciseSubmission

router = APIRouter(prefix="/api/v1/learning", tags=["learning"])


@router.get("/history")
def history(
    session_id: str | None = Query(default=None, min_length=1, max_length=100),
    limit: int = Query(default=50, ge=1, le=200),
    db: Session = Depends(get_db),
):
    chat_query = db.query(ChatMessage)
    exercise_query = db.query(Exercise)

    if session_id:
        chat_query = chat_query.filter(ChatMessage.session_id == session_id)

    exercises = (
        exercise_query.options(selectinload(Exercise.submissions))
        .order_by(Exercise.created_at.desc(), Exercise.id.desc())
        .limit(limit)
        .all()
    )

    chats = (
        chat_query.order_by(ChatMessage.created_at.desc(), ChatMessage.id.desc())
        .limit(limit)
        .all()
    )
    return {
        "success": True,
        "data": {
            "chat_messages": [
                {
                    "id": row.id,
                    "session_id": row.session_id,
                    "role": row.role,
                    "content": row.content,
                    "created_at": row.created_at.isoformat(),
                }
                for row in chats
            ],
            "exercises": [
                {
                    "id": row.id,
                    "topic": row.topic,
                    "difficulty": row.difficulty,
                    "prompt": row.prompt,
                    "starter_code": row.starter_code,
                    "created_at": row.created_at.isoformat(),
                    "submissions": [
                        {
                            "id": submission.id,
                            "answer": submission.answer,
                            "correct": submission.correct,
                            "feedback": submission.feedback,
                            "created_at": submission.created_at.isoformat(),
                        }
                        for submission in row.submissions
                    ],
                }
                for row in exercises
            ],
        },
    }


@router.get("/progress")
def progress(db: Session = Depends(get_db)):
    exercise_count = db.query(func.count(Exercise.id)).scalar() or 0
    submission_count = db.query(func.count(ExerciseSubmission.id)).scalar() or 0
    correct_count = (
        db.query(func.count(ExerciseSubmission.id))
        .filter(ExerciseSubmission.correct.is_(True))
        .scalar()
        or 0
    )
    session_count = (
        db.query(func.count(func.distinct(ChatMessage.session_id))).scalar() or 0
    )
    return {
        "success": True,
        "data": {
            "exercises_generated": exercise_count,
            "submissions": submission_count,
            "correct_submissions": correct_count,
            "accuracy": round(correct_count / submission_count, 4)
            if submission_count
            else 0,
            "mentor_sessions": session_count,
        },
    }
