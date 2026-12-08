"""
Services backing Explain Selected Code and Analyze My Logic.
These are stateless — no DB writes — since there's nothing worth
persisting from a one-off explanation or analysis.
"""
from app.core.gemini import generate_json
from app.prompts import analyze, explain
from app.api.schemas import AnalyzeResponse, ExplainResponse


def explain_code(code: str, language: str, file_name: str | None = None) -> dict:
    content = explain.build_user_content(code, language, file_name)
    result = generate_json(explain.SYSTEM_PROMPT, content)
    return ExplainResponse.model_validate(result).model_dump()


def analyze_code(code: str, language: str, file_name: str | None = None) -> dict:
    content = analyze.build_user_content(code, language, file_name)
    result = generate_json(analyze.SYSTEM_PROMPT, content)
    return AnalyzeResponse.model_validate(result).model_dump()
