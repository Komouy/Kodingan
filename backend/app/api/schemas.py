from typing import Annotated

from pydantic import (
    AfterValidator,
    BaseModel,
    Field,
    StrictBool,
    StringConstraints,
    field_validator,
)

from app.core.config import get_settings

settings = get_settings()


def reject_blank(value: str) -> str:
    if not value.strip():
        raise ValueError("value must not be blank")
    return value


NonBlankText = Annotated[str, AfterValidator(reject_blank)]


Language = Annotated[
    str,
    StringConstraints(min_length=1, max_length=50, strip_whitespace=True),
]
Code = Annotated[
    str,
    StringConstraints(min_length=1, max_length=settings.max_code_chars),
    AfterValidator(reject_blank),
]
Message = Annotated[
    str,
    StringConstraints(min_length=1, max_length=settings.max_message_chars),
    AfterValidator(reject_blank),
]
Topic = Annotated[
    str,
    StringConstraints(min_length=1, max_length=settings.max_topic_chars),
    AfterValidator(reject_blank),
]


class CodeContext(BaseModel):
    file_name: str | None = Field(default=None, max_length=255)


class CodeRequest(BaseModel):
    code: Code
    language: Language
    context: CodeContext | None = None


class ExplanationItem(BaseModel):
    code: NonBlankText
    description: NonBlankText


class ExplainResponse(BaseModel):
    summary: NonBlankText
    concepts: list[NonBlankText]
    explanation: list[ExplanationItem]
    execution_flow: NonBlankText
    takeaway: NonBlankText


class LogicSuggestion(BaseModel):
    issue: NonBlankText
    recommendation: NonBlankText


class AnalyzeResponse(BaseModel):
    logic_flow: NonBlankText
    correctness: NonBlankText
    edge_cases: list[NonBlankText]
    efficiency: NonBlankText
    suggestions: list[LogicSuggestion]


class ExerciseResponse(BaseModel):
    topic: NonBlankText
    difficulty: NonBlankText
    prompt: NonBlankText
    starter_code: str
    hints: list[NonBlankText]

    @field_validator("difficulty")
    @classmethod
    def validate_difficulty(cls, value: str) -> str:
        normalized = value.strip().lower()
        if normalized not in {"pemula", "menengah", "lanjutan"}:
            raise ValueError("difficulty must be pemula, menengah, or lanjutan")
        return normalized


class ExerciseEvaluationResponse(BaseModel):
    correct: StrictBool
    score: NonBlankText
    feedback: NonBlankText
    improved_solution: str
