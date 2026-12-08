"""
Services backing Create Practice Exercise, including the DB writes
for exercise history and submissions (Phase 4 territory, wired now).
"""
from sqlalchemy.orm import Session

from app.api.schemas import ExerciseEvaluationResponse, ExerciseResponse
from app.core.gemini import generate_json
from app.database.models import Exercise, ExerciseSubmission
from app.prompts import exercise


def generate_exercise(db: Session, topic_or_code: str, language: str) -> dict:
    content = exercise.build_generate_content(topic_or_code, language)
    result = ExerciseResponse.model_validate(
        generate_json(exercise.GENERATE_SYSTEM_PROMPT, content)
    )

    record = Exercise(
        topic=result.topic,
        difficulty=result.difficulty,
        prompt=result.prompt,
        starter_code=result.starter_code,
    )
    db.add(record)
    db.commit()
    db.refresh(record)

    data = result.model_dump()
    data["exercise_id"] = record.id
    return data


def evaluate_submission(
    db: Session, exercise_id: int, exercise_prompt: str, answer: str, language: str
) -> dict:
    content = exercise.build_evaluate_content(exercise_prompt, answer, language)
    result = ExerciseEvaluationResponse.model_validate(
        generate_json(exercise.EVALUATE_SYSTEM_PROMPT, content)
    )

    submission = ExerciseSubmission(
        exercise_id=exercise_id,
        answer=answer,
        correct=result.correct,
        feedback=result.feedback,
    )
    db.add(submission)
    db.commit()

    return result.model_dump()
