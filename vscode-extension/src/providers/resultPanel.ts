import * as vscode from "vscode";
import { randomBytes } from "crypto";
import {
  codePanelScript,
  codePanelStyles,
  registerCodePanelActions,
  renderCodePanel,
} from "./codePanel";
import {
  sentenceRevealScript,
  sentenceRevealStyles,
  splitSentences,
} from "./sentenceReveal";
import type { ComprehensionQuiz } from "../services/api";

/**
 * Shared webview for one-shot results (Explain, Analyze, Exercise).
 * Each call opens or reuses a single panel and replaces its content —
 * keeps it simple for the MVP instead of building a custom view per command.
 */
let panel: vscode.WebviewPanel | undefined;
let codeActions: vscode.Disposable | undefined;

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function showResult(title: string, bodyHtml: string): void {
  if (!panel) {
    panel = vscode.window.createWebviewPanel(
      "codementorResult",
      "Kodingin",
      vscode.ViewColumn.Beside,
      { enableScripts: true }
    );
    codeActions = registerCodePanelActions(panel.webview);
    panel.onDidDispose(() => {
      codeActions?.dispose();
      codeActions = undefined;
      panel = undefined;
    });
  }

  panel.title = title;
  panel.webview.html = wrap(title, bodyHtml);
  panel.reveal(vscode.ViewColumn.Beside, true);
}

function wrap(title: string, body: string): string {
  const nonce = randomBytes(16).toString("base64");
  return /* html */ `<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';" />
  <style>
    :root {
      --cm-lime: #84cc16;
      --cm-lime-strong: #4d7c0f;
      --cm-text: var(--vscode-foreground);
      --cm-muted: var(--vscode-descriptionForeground);
      --cm-line: var(--vscode-widget-border, var(--vscode-panel-border));
      --cm-correct: var(--vscode-testing-iconPassed, #84cc16);
      --cm-incorrect: var(--vscode-errorForeground, #f87171);
    }
    body {
      margin: 0;
      background: var(--vscode-editor-background);
      color: var(--cm-text);
      font: 14px/1.65 var(--vscode-font-family);
    }
    main { max-width: 820px; margin: 0 auto; padding: 34px 28px 56px; }
    .eyebrow {
      color: var(--cm-lime);
      font-size: 10px;
      font-weight: 700;
      letter-spacing: 0.15em;
      text-transform: uppercase;
    }
    h1 {
      margin: 7px 0 25px;
      font: 500 30px/1.2 Georgia, "Times New Roman", serif;
      letter-spacing: -0.035em;
    }
    h2 {
      margin: 0 0 8px;
      color: var(--cm-text);
      font-size: 13px;
      font-weight: 650;
    }
    main > section {
      margin: 14px 0;
      padding: 13px 15px;
      border: 1px solid var(--cm-line);
      border-left: 3px solid var(--cm-lime-strong);
      border-radius: 3px;
      background: color-mix(in srgb, var(--vscode-sideBar-background) 55%, transparent);
    }
    main > section:nth-of-type(odd) { border-left-color: var(--cm-lime); }
    p { margin: 0.35rem 0; }
    code, pre {
      background: var(--vscode-textCodeBlock-background);
      font-family: var(--vscode-editor-font-family);
      white-space: pre-wrap;
    }
    code { padding: 0.12rem 0.3rem; border-radius: 3px; }
    pre { margin: 0.6rem 0; padding: 12px; border-left: 2px solid var(--cm-lime-strong); border-radius: 2px; }
    pre code { padding: 0; }
    ul { padding-left: 1.25rem; margin: 0.4rem 0; }
    li { padding: 2px 0; }
    .item { margin: 0.75rem 0; }
    .suggestion { margin: 0.75rem 0; }
    .suggestion strong { color: var(--cm-lime); }
    .muted { color: var(--cm-muted); }
    .comprehension-quiz { border-left-color: var(--cm-lime); }
    .quiz-question { margin: 0 0 10px; font-weight: 600; font-size: 14px; line-height: 1.65; }
    .quiz-option {
      display: block;
      width: 100%;
      margin: 6px 0;
      padding: 9px 11px;
      color: var(--cm-text);
      text-align: left;
      background: var(--vscode-input-background);
      border: 1px solid var(--cm-line);
      border-radius: 6px;
      cursor: pointer;
      font: inherit;
      font-size: 14px;
      line-height: 1.65;
    }
    .quiz-option:hover:not(:disabled) { border-color: var(--cm-lime); }
    .quiz-option:focus-visible { outline: 1px solid var(--cm-lime); }
    .quiz-option:disabled { cursor: default; opacity: 0.8; }
    .quiz-option.is-correct {
      border-color: var(--cm-correct);
      background: color-mix(in srgb, var(--cm-correct) 12%, var(--vscode-input-background));
    }
    .quiz-option.is-incorrect {
      border-color: var(--cm-incorrect);
      background: color-mix(in srgb, var(--cm-incorrect) 12%, var(--vscode-input-background));
    }
    .quiz-feedback {
      margin: 10px 0 0;
      padding: 8px 10px;
      border-radius: 6px;
      font-size: 14px;
      line-height: 1.65;
    }
    .quiz-feedback.is-correct {
      color: var(--cm-correct);
      background: color-mix(in srgb, var(--cm-correct) 10%, transparent);
    }
    .quiz-feedback.is-incorrect {
      color: var(--cm-incorrect);
      background: color-mix(in srgb, var(--cm-incorrect) 10%, transparent);
    }
    .quiz-feedback[hidden] { display: none; }
    .quiz-available-note {
      margin: 10px 0 0;
      color: var(--cm-lime);
      font-size: 12px;
      font-weight: 600;
    }
    .quiz-available-note a { color: inherit; }
    ${codePanelStyles}
    ${sentenceRevealStyles}
  </style>
</head>
<body>
  <main>
    <div class="eyebrow">Kodingin / Catatan belajar</div>
    <h1>${escapeHtml(title)}</h1>
    ${body}
  </main>
  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    window.scrollTo(0, 0);
    ${codePanelScript}
    ${sentenceRevealScript}
    document.querySelectorAll(".quiz-options").forEach((group) => {
      const buttons = Array.from(group.querySelectorAll(".quiz-option"));
      buttons.forEach((button) => {
        button.addEventListener("click", () => {
          const correctIndex = Number(group.dataset.correctIndex);
          const selectedIndex = Number(button.dataset.index);
          const correctButton = buttons[correctIndex];
          const feedback = group.parentElement?.querySelector(".quiz-feedback");
          if (!(feedback instanceof HTMLElement) || !correctButton) return;

          buttons.forEach((option, index) => {
            option.disabled = true;
            if (index === correctIndex) option.classList.add("is-correct");
          });
          const isRight = selectedIndex === correctIndex;
          button.classList.add(isRight ? "is-correct" : "is-incorrect");
          feedback.textContent = isRight
            ? "✓ Tepat. " + (group.dataset.explanation || "")
            : "✕ Belum tepat. Jawaban yang benar: " +
              (correctButton.textContent || "") +
              ". " +
              (group.dataset.explanation || "");
          feedback.classList.add(isRight ? "is-correct" : "is-incorrect");
          feedback.hidden = false;
        });
      });
    });
  </script>
</body>
</html>`;
}

export function section(heading: string, html: string): string {
  return `<section><h2>${escapeHtml(heading)}</h2>${html}</section>`;
}

export function paragraph(text: string): string {
  const sentences = splitSentences(text)
    .map((sentence) => `<span class="cm-sentence">${escapeHtml(sentence)}</span>`)
    .join("");
  return `<p>${sentences}</p>`;
}

export function list(items: string[]): string {
  if (items.length === 0) {
    return `<p class="muted">Tidak ada.</p>`;
  }
  return `<ul>${items
    .map((item) => `<li>${paragraph(item).replace(/^<p>|<\/p>$/g, "")}</li>`)
    .join("")}</ul>`;
}

export function renderComprehensionQuiz(quiz: ComprehensionQuiz): string {
  const options = quiz.options
    .map(
      (option, index) =>
        `<button class="quiz-option" type="button" data-index="${index}">${escapeHtml(
          option
        )}</button>`
    )
    .join("");

  return `<section class="comprehension-quiz" id="quiz-pemahaman">
    <h2>Quiz Pemahaman</h2>
    <p class="quiz-question">${escapeHtml(quiz.question)}</p>
    <div class="quiz-options" data-correct-index="${quiz.correct_index}" data-explanation="${escapeHtml(
      quiz.explanation
    )}">${options}</div>
    <p class="quiz-feedback" aria-live="polite" hidden></p>
  </section>`;
}

export function codeBlock(text: string, language = ""): string {
  return renderCodePanel(text, language);
}
