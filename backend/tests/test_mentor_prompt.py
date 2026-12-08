from app.prompts.mentor import build_user_content
from app.api.mentor import ChatRequest


def test_mentor_prompt_requires_indonesian_response():
    content = build_user_content([], "Hai")
    assert "Pengguna: Hai" in content
    assert "sepenuhnya dalam bahasa Indonesia" in content
    assert "Jangan membalas dalam bahasa Inggris" in content


def test_mentor_prompt_includes_code_context_without_replacing_question():
    content = build_user_content(
        [],
        "Kenapa fungsi ini mengembalikan None?",
        "def answer():\n    pass",
        "python",
    )
    assert "Konteks kode yang ditanyakan" in content
    assert "```python\ndef answer():\n    pass\n```" in content
    assert "Pengguna: Kenapa fungsi ini mengembalikan None?" in content


def test_chat_request_accepts_bounded_code_context():
    request = ChatRequest(
        session_id="test",
        message="Jelaskan kode ini",
        context_code="print('hai')",
        context_language="python",
    )
    assert request.context_code == "print('hai')"
