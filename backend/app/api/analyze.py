from fastapi import APIRouter

from app.api.schemas import CodeRequest
from app.services.code_service import analyze_code

router = APIRouter(prefix="/api/v1/code", tags=["analyze"])


@router.post("/analyze")
def analyze(request: CodeRequest):
    file_name = request.context.file_name if request.context else None
    data = analyze_code(request.code, request.language, file_name)
    return {"success": True, "data": data}
