import * as vscode from "vscode";
import { maxCodeChars } from "../services/api";

export function renderCodePanel(code: string, language = ""): string {
  const rawLanguage = language.trim();
  const label = rawLanguage || "Kode";
  return `<section class="code-panel">
    <header class="code-toolbar">
      <span class="code-language">${escapeHtml(label)}</span>
      <div class="code-actions">
        <button class="code-action" data-code-action="copyCode" data-code="${escapeHtml(code)}" aria-label="Salin kode" title="Salin kode">
          <svg class="icon-default" aria-hidden="true" viewBox="0 0 16 16"><rect x="5" y="2" width="9" height="11" rx="1" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M3 5H2.5a1 1 0 0 0-1 1v7a1 1 0 0 0 1 1h7a1 1 0 0 0 1-1v-.5" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>
          <svg class="icon-copied" aria-hidden="true" viewBox="0 0 16 16"><path d="M3 8.5l3 3 7-7" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>
        </button>
        <button class="code-action" data-code-action="askAboutCode" data-code="${escapeHtml(code)}" data-language="${escapeHtml(rawLanguage)}" aria-label="Tanya tentang kode ini" title="Tanya tentang kode ini">
          <svg aria-hidden="true" viewBox="0 0 16 16"><path d="M2 3.5A1.5 1.5 0 0 1 3.5 2h9A1.5 1.5 0 0 1 14 3.5v6a1.5 1.5 0 0 1-1.5 1.5H7l-3.5 3V11H3.5A1.5 1.5 0 0 1 2 9.5z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="M5 5.5h6M5 8h4" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/></svg>
        </button>
      </div>
    </header>
    <pre><code>${escapeHtml(code)}</code></pre>
  </section>`;
}

export const codePanelStyles = `
  :root {
    --cm-lime: #84cc16;
    --cm-lime-strong: #4d7c0f;
    --cm-button-bg: #a3e635;
    --cm-button-fg: #1a2e05;
    --cm-text: var(--vscode-foreground);
    --cm-muted: var(--vscode-descriptionForeground);
    --cm-line: var(--vscode-widget-border, var(--vscode-panel-border));
  }
  .code-panel {
    margin: 0.75rem 0;
    overflow: hidden;
    border: 1px solid var(--cm-line);
    border-radius: 4px;
    background: var(--vscode-textCodeBlock-background);
  }
  .code-toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 8px;
    border-bottom: 1px solid var(--cm-line);
    background: var(--vscode-sideBar-background);
  }
  .code-language {
    color: var(--cm-muted);
    font: 11px var(--vscode-font-family);
  }
  .code-actions { display: flex; flex-wrap: wrap; gap: 5px; }
  .code-action {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 28px;
    height: 26px;
    padding: 4px;
    color: var(--cm-text);
    background: transparent;
    border: 1px solid var(--cm-line);
    border-radius: 3px;
    cursor: pointer;
    transition: transform 100ms ease, color 120ms ease, border-color 120ms ease, background 120ms ease;
  }
  .code-action svg {
    width: 16px;
    height: 16px;
    flex: 0 0 auto;
  }
  .code-action .icon-copied { display: none; }
  .code-action.is-copied .icon-default { display: none; }
  .code-action.is-copied .icon-copied { display: inline-flex; }
  .code-action.is-copied {
    color: var(--cm-lime);
    border-color: var(--cm-lime);
  }
  .code-action:hover {
    color: var(--cm-button-fg);
    background: var(--cm-button-bg);
    border-color: var(--cm-button-bg);
  }
  .code-action:active {
    transform: scale(0.95);
  }
  @media (prefers-reduced-motion: reduce) {
    .code-action { transition: none; }
  }
  .code-panel pre {
    max-height: 480px;
    overflow: auto;
    margin: 0;
    padding: 12px;
    white-space: pre;
  }
  .code-panel code {
    color: var(--vscode-editor-foreground);
    background: transparent;
    font: 12px/1.55 var(--vscode-editor-font-family);
    white-space: pre;
  }
  .code-action:focus-visible {
    outline: 1px solid var(--cm-lime);
    outline-offset: 2px;
  }
`;

export const codePanelScript = `
  document.addEventListener("click", (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const button = target.closest("[data-code-action]");
    if (!button) return;

    vscode.postMessage({
      type: button.dataset.codeAction,
      code: button.dataset.code,
      language: button.dataset.language || ""
    });

    if (button.dataset.codeAction === "copyCode") {
      button.classList.add("is-copied");
      setTimeout(() => button.classList.remove("is-copied"), 1800);
    }
  });
`;

export function registerCodePanelActions(
  webview: vscode.Webview
): vscode.Disposable {
  return webview.onDidReceiveMessage(async (message: unknown) => {
    if (
      typeof message !== "object" ||
      message === null ||
      !("type" in message) ||
      !("code" in message) ||
      typeof message.code !== "string"
    ) {
      return;
    }

    if (message.type === "copyCode") {
      await vscode.env.clipboard.writeText(message.code);
      vscode.window.setStatusBarMessage("Kodingin: Kode disalin ke clipboard.", 3000);
      return;
    }

    if (message.type === "askAboutCode") {
      if (message.code.length > maxCodeChars) {
        void vscode.window.showWarningMessage(
          "Potongan kode terlalu panjang untuk dikirim ke Mentor."
        );
        return;
      }
      const language =
        "language" in message && typeof message.language === "string"
          ? message.language
          : "";
      await vscode.commands.executeCommand(
        "codementor.askAboutCode",
        message.code,
        language
      );
    }
  });
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
