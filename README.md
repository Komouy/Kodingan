# Kodingin

An AI-powered programming learning assistant that helps you understand
concepts, logic, and code structure through interactive learning.
**Understand the Code, Master the Logic.**

The VS Code extension connects directly to Gemini using each user's own API
key; no hosted Kodingin server or separately running Python backend is required.

Four features:

- **Explain Selected Code** — breaks down what a snippet does, line by line.
- **Analyze My Logic** — reviews the reasoning, edge cases, and efficiency of your approach.
- **Create Practice Exercise** — generates a practice problem on the same concept you're working with.
- **Ask Mentor** — a free-form chat for discussing concepts, errors, and architecture.

The `backend/` directory remains as an optional standalone FastAPI
implementation for development. The packaged extension does not depend on it.

## Project structure

```
CodeMentor/
├── backend/            Optional standalone FastAPI service
└── vscode-extension/   Self-contained VS Code client; stores its Gemini key securely
```

## Using the extension

Install the VSIX or run it with F5. Click the Kodingin Activity Bar icon,
select **Atur API key Gemini**, and enter your own key from
<https://aistudio.google.com/apikey>. Kodingin sends requests directly to
Gemini; no separate server is needed.

For broader project-aware answers, use **Pilih file & buat ringkasan** in the
Kodingin panel. Only files you explicitly select are sent to Gemini after
confirmation. Review or edit the generated summary before saving; the saved
summary is kept in the current VS Code workspace and included in later feature
requests. You can update or delete it from the same panel.

## Running the optional backend

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate        # .venv\Scripts\activate on Windows
pip install -r requirements.txt

# Create backend/.env from backend/.env.example and set GEMINI_API_KEY.

uvicorn app.main:app --reload
```

Check it's up: `curl http://127.0.0.1:8000/api/v1/health` should return
`{"success":true,"data":{"status":"ok"}}`.

A `codementor.db` SQLite file is created automatically on first run —
it stores chat history, generated exercises, and submitted answers.
Your source code is never stored; only the snippet sent for one-off
explain/analyze calls passes through memory.

To run backend tests, install `pip install -r requirements-dev.txt` and run
`python -m pytest -q` from `backend/`. The development requirements include
the runtime requirements. This backend is optional and is not used by the
packaged VS Code extension.

## Running the extension (development)

```bash
cd vscode-extension
npm install
npm run compile        # or: npm run watch
```

Then open the `vscode-extension` folder in VS Code and press `F5` to
launch an Extension Development Host. In that window:

1. Click the **Kodingin** icon in the Activity Bar to open its guided home panel.
2. Open a code file and select a function or a few lines. The panel shows when
   the selection is ready.
3. Choose **Memahami kode**, **Memeriksa logika**, or **Berlatih konsep ini**.
4. Choose **Tanya Mentor** to discuss a concept or error without selecting code.

**Memahami kode** ends with a short multiple-choice comprehension check when no
clear bug is detected. For code with an apparent bug, Kodingin gives a hint
instead of a quiz or a direct fix.

The standalone backend is not used by the packaged extension.

## Optional standalone backend API

| Method | Endpoint                      | Purpose                  |
|--------|--------------------------------|---------------------------|
| POST   | `/api/v1/code/explain`        | Explain a code snippet    |
| POST   | `/api/v1/code/analyze`        | Analyze logic/approach    |
| POST   | `/api/v1/exercises/generate`  | Generate a practice exercise |
| POST   | `/api/v1/exercises/evaluate`  | Evaluate a submitted answer |
| POST   | `/api/v1/mentor/chat`         | Ask Mentor chat turn      |
| GET    | `/api/v1/health`              | Health check              |
| GET    | `/api/v1/learning/history`    | View chat and exercise history |
| GET    | `/api/v1/learning/progress`   | View local learning progress |

All responses follow `{"success": bool, "data": {...}}`.

This API reference applies only when running the optional backend. The VS Code
extension sends requests directly to Gemini and does not call these endpoints.
