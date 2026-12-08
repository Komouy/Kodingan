from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException
from pydantic import AfterValidator, BaseModel, Field, StringConstraints

from app.api.schemas import Language, Topic, reject_blank, settings
from app.database.models import Exercise
from sqlalchemy.orm import Session

from app.database.db import get_db
from app.services.exercise_service import evaluate_submission, generate_exercise

router = APIRouter(prefix="/api/v1/exercises", tags=["exercises"])


class GenerateRequest(BaseModel):
    topic_or_code: Topic
    language: Language


class EvaluateRequest(BaseModel):
    exercise_id: int = Field(gt=0)
    exercise_prompt: Annotated[
        str,
        StringConstraints(min_length=1, max_length=8_000),
        AfterValidator(reject_blank),
    ]
    answer: Annotated[
        str,
        StringConstraints(min_length=1, max_length=settings.max_code_chars),
        AfterValidator(reject_blank),
    ]
    language: Language


@router.post("/generate")
def generate(request: GenerateRequest, db: Session = Depends(get_db)):
    data = generate_exercise(db, request.topic_or_code, request.language)
    return {"success": True, "data": data}


@router.post("/evaluate")
def evaluate(request: EvaluateRequest, db: Session = Depends(get_db)):
    if db.get(Exercise, request.exercise_id) is None:
        raise HTTPException(status_code=404, detail="Latihan tidak ditemukan.")

    data = evaluate_submission(
        db, request.exercise_id, request.exercise_prompt, request.answer, request.language
    )
    return {"success": True, "data": data}
