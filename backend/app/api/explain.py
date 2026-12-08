from fastapi import APIRouter

from app.api.schemas import CodeRequest
from app.services.code_service import explain_code

router = APIRouter(prefix="/api/v1/code", tags=["explain"])


@router.post("/explain")
def explain(request: CodeRequest):
    file_name = request.context.file_name if request.context else None
    data = explain_code(request.code, request.language, file_name)
    return {"success": True, "data": data}
