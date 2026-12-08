import * as vscode from "vscode";
import { randomBytes } from "crypto";
import {
  ConnectionStatus,
  getConnectionStatus,
  onDidChangeConnectionStatus,
} from "../services/apiKey";
import {
  getProjectMemory,
  ProjectMemory,
  ProjectMemoryDraft,
  saveProjectMemory,
} from "../services/projectMemory";
import { maxCodeChars } from "../services/api";

const commands = new Set([
  "codementor.explainSelectedCode",
  "codementor.analyzeMyLogic",
  "codementor.createPracticeExercise",
  "codementor.askMentor",
  "codementor.setGeminiApiKey",
  "codementor.setupGeminiApiKeyWithRedirect",
  "codementor.openGeminiApiKeyGuide",
  "codementor.removeGeminiApiKey",
  "codementor.createProjectMemory",
  "codementor.clearProjectMemory",
]);

export class HomeViewProvider implements vscode.WebviewViewProvider {
  public static readonly viewType = "codementor.home";
  private readonly extensionUri: vscode.Uri;
  private readonly workspaceState: vscode.Memento;
  private currentView: vscode.WebviewView | undefined;
  private editorListeners: vscode.Disposable[] = [];
  private lastSelectionSignature: string | undefined;
  private projectMemoryDraft: ProjectMemoryDraft | undefined;

  public constructor(
    extensionUri: vscode.Uri,
    workspaceState: vscode.Memento
  ) {
    this.extensionUri = extensionUri;
    this.workspaceState = workspaceState;
  }

  public resolveWebviewView(view: vscode.WebviewView): void {
    this.currentView = view;
    this.lastSelectionSignature = undefined;
    view.webview.options = { enableScripts: true };
    this.update();

    view.webview.onDidReceiveMessage(async (message: unknown) => {
      if (typeof message !== "object" || message === null || !("type" in message)) {
        return;
      }

      if (message.type === "saveProjectMemory" && "summary" in message) {
        await this.saveDraft(message.summary);
        return;
      }

      if (message.type === "discardProjectMemoryDraft") {
        this.projectMemoryDraft = undefined;
        this.update();
        return;
      }

      if (
        message.type === "command" &&
        "command" in message &&
        typeof message.command === "string" &&
        commands.has(message.command)
      ) {
        try {
          await vscode.commands.executeCommand(message.command);
        } catch (error) {
          const detail =
            error instanceof Error
              ? error.message
              : "Terjadi kesalahan yang tidak diketahui.";
          void vscode.window.showErrorMessage(
            `Perintah Kodingin gagal dijalankan: ${detail}`
          );
        }
      }
    });

    const refresh = () => {
      void this.update();
    };
    this.editorListeners = [
      vscode.window.onDidChangeActiveTextEditor(refresh),
      vscode.window.onDidChangeTextEditorSelection(refresh),
      onDidChangeConnectionStatus(() => {
        this.refresh();
      }),
      vscode.workspace.onDidChangeConfiguration((event) => {
        if (event.affectsConfiguration("codementor")) {
          this.refresh();
        }
      }),
    ];
    view.onDidDispose(() => {
      this.editorListeners.forEach((listener) => listener.dispose());
      this.editorListeners = [];
      this.currentView = undefined;
      this.lastSelectionSignature = undefined;
    });
  }

  public showProjectMemoryDraft(draft: ProjectMemoryDraft): void {
    this.projectMemoryDraft = draft;
    this.update();
    this.currentView?.show(true);
  }

  public refresh(): void {
    this.lastSelectionSignature = undefined;
    this.update();
  }

  private async saveDraft(value: unknown): Promise<void> {
    if (typeof value !== "string" || !value.trim()) {
      void vscode.window.showWarningMessage(
        "Ringkasan proyek tidak boleh kosong."
      );
      return;
    }
    if (value.length > 12_000) {
      void vscode.window.showWarningMessage(
        "Ringkasan proyek terlalu panjang. Batasnya 12.000 karakter."
      );
      return;
    }

    const existing = getProjectMemory();
    const files =
      this.projectMemoryDraft?.files ?? existing?.files ?? [];
    try {
      await saveProjectMemory({
        summary: value.trim(),
        files,
        updatedAt: new Date().toISOString(),
      });
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Terjadi kesalahan yang tidak diketahui.";
      void vscode.window.showErrorMessage(
        `Gagal menyimpan ringkasan proyek: ${message}`
      );
      return;
    }
    this.projectMemoryDraft = undefined;
    this.refresh();
    void vscode.window.showInformationMessage(
      "Ringkasan proyek disimpan di workspace ini."
    );
  }

  private async update(): Promise<void> {
    if (!this.currentView) return;
    const selection = getSelectionState();
    const memory = getProjectMemory();
    const connection = await getConnectionStatus();
    if (!this.currentView) return;

    const signature = JSON.stringify({
      selection,
      memory,
      draft: this.projectMemoryDraft,
      connection,
    });
    if (signature === this.lastSelectionSignature) return;

    this.lastSelectionSignature = signature;
    this.currentView.webview.html = this.render(
      this.currentView.webview,
      selection,
      memory,
      this.projectMemoryDraft,
      connection
    );
  }

  private render(
    webview: vscode.Webview,
    selection: ReturnType<typeof getSelectionState>,
    memory: ProjectMemory | undefined,
    draft: ProjectMemoryDraft | undefined,
    connection: ConnectionStatus
  ): string {
    const nonce = getNonce();
    const csp = webview.cspSource;
    const logo = webview.asWebviewUri(
      vscode.Uri.joinPath(
        this.extensionUri,
        "resources",
        "codementor-icon.png"
      )
    );
    const selectionStatus = selection.ready
      ? `<span class="status ready">Kode siap</span><span class="selection-detail">${escapeHtml(
          selection.language
        )} — ${selection.lines} baris dipilih</span>`
      : `<span class="status waiting">Menunggu pilihan kode</span><span class="selection-detail">${escapeHtml(
          selection.message
        )}</span>`;
    const disabled = selection.ready ? "" : "disabled";
    const displayedMemory = draft ?? memory;
    const memoryFiles = displayedMemory?.files.length
      ? `<ul class="memory-files">${displayedMemory.files
          .map((file) => `<li>${escapeHtml(file)}</li>`)
          .join("")}</ul>`
      : "";
    const memoryEditor = displayedMemory
      ? `<textarea id="projectSummary" maxlength="12000" aria-label="Ringkasan proyek">${escapeHtml(
          displayedMemory.summary
        )}</textarea>`
      : "";
    
      // Adaptive AI Connection card - show at top when unconfigured
      const showConnectionAtTop = connection.mode === "unconfigured";
    const connectionControls =
      connection.mode === "byok"
        ? `<p class="memory-status">Aktif · API key Gemini pribadi</p>
           <p class="memory-note">Permintaan dikirim langsung ke Google Gemini menggunakan key milikmu yang tersimpan aman di VS Code SecretStorage.</p>
             <button class="card-btn" data-command="codementor.setGeminiApiKey">
               <span class="card-btn-title">Ganti API key Gemini</span>
               <span class="card-btn-note">Perbarui key pribadi yang tersimpan</span>
           </button>
             <button class="card-btn card-btn-secondary" data-command="codementor.removeGeminiApiKey">Hapus API key pribadi</button>`
        : connection.mode === "proxy"
          ? `<p class="memory-status">Aktif · Server bawaan Kodingin</p>
             <p class="memory-note">Menggunakan server backend Kodingin dengan kuota bersama. Kamu tetap bisa memasukkan API key Gemini pribadimu kapan saja.</p>
               <button class="card-btn" data-command="codementor.setGeminiApiKey">
                 <span class="card-btn-title">Gunakan API key Gemini pribadi</span>
                 <span class="card-btn-note">Opsional · memakai kuota Google AI Studio milikmu sendiri</span>
             </button>`
          : `<p class="memory-status" style="color: var(--cm-muted);">Belum terhubung · Perlu API key</p>
             <p class="memory-note">Ikuti alur cepat gratis (tanpa kartu kredit):</p>
             <ol class="memory-files">
               <li>Buka <strong>Google AI Studio</strong> &amp; login Google</li>
               <li>Klik <strong>Create API key</strong></li>
               <li>Salin key (diawali <code>AQ.</code>)</li>
               <li>Tempel di kotak input VS Code</li>
             </ol>
               <button class="card-btn card-btn-primary" data-command="codementor.setupGeminiApiKeyWithRedirect">
                 <span class="card-btn-title">Buka Google AI Studio &amp; Atur Key</span>
                 <span class="card-btn-note">Otomatis arahkan ke browser + siapkan input key</span>
             </button>
               <button class="card-btn" data-command="codementor.setGeminiApiKey">
                 <span class="card-btn-title">Sudah punya key? Masukkan</span>
                 <span class="card-btn-note">Key disimpan aman di VS Code SecretStorage</span>
             </button>
               <button class="card-btn card-btn-secondary" data-command="codementor.openGeminiApiKeyGuide">Lihat panduan lengkap</button>`;
    const memoryControls = draft
      ? `<p class="memory-status">Pratinjau — belum disimpan</p>
         <p class="memory-note">Tinjau dan ubah ringkasan sebelum menyimpannya.</p>
         ${memoryEditor}${memoryFiles}
           <button class="card-btn card-btn-primary" data-save-memory>Simpan ringkasan</button>
           <button class="card-btn card-btn-secondary" data-discard-memory>Buang pratinjau</button>`
      : memory
        ? `<p class="memory-status">Tersimpan lokal di workspace ini</p>
           <p class="memory-note">Sumber ringkasan:</p>${memoryFiles}
           <p class="memory-note">Ringkasan ini akan dikirim ke Gemini bersama permintaan fitur agar jawabannya memahami proyek.</p>
           <details class="memory-details">
             <summary>Lihat atau edit ringkasan</summary>
             ${memoryEditor}
               <button class="card-btn" data-save-memory>Simpan perubahan</button>
           </details>
           <p class="memory-note">Terakhir diperbarui: ${escapeHtml(
             new Date(memory.updatedAt).toLocaleString()
           )}</p>
             <button class="card-btn" data-command="codementor.createProjectMemory">Perbarui dari pilihan file</button>
             <button class="card-btn card-btn-secondary" data-command="codementor.clearProjectMemory">Hapus ringkasan</button>`
        : `<p class="memory-note">Pilih file tertentu untuk membuat konteks. File sumber hanya dikirim saat membuat atau memperbarui ringkasan.</p>
             <button class="card-btn" data-command="codementor.createProjectMemory">Pilih file & buat ringkasan</button>`;

    return /* html */ `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="UTF-8" />
  <meta
    http-equiv="Content-Security-Policy"
    content="default-src 'none'; img-src ${csp}; style-src ${csp} 'unsafe-inline'; script-src 'nonce-${nonce}';"
  />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <style>
    :root {
      --cm-lime: #84cc16;
      --cm-lime-strong: #4d7c0f;
      --cm-button-bg: #a3e635;
      --cm-button-fg: #1a2e05;
      --cm-text: var(--vscode-foreground);
      --cm-muted: var(--vscode-descriptionForeground);
      --cm-line: var(--vscode-widget-border, var(--vscode-panel-border));
      --cm-surface: var(--vscode-editor-background);
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 18px 14px 24px;
      color: var(--cm-text);
      background: var(--vscode-sideBar-background);
      font-family: var(--vscode-font-family);
      font-size: var(--vscode-font-size);
      line-height: 1.5;
    }
    .masthead {
      border-bottom: 1px solid var(--cm-line);
      padding: 0 2px 15px;
      margin-bottom: 16px;
      display: flex;
      align-items: center;
      gap: 10px;
    }
    .logo { width: 38px; height: 38px; border-radius: 4px; flex: 0 0 auto; }
    .brand { min-width: 0; }
    .eyebrow {
      color: var(--cm-lime);
      font-size: 10px;
      font-weight: 700;
      letter-spacing: 0.13em;
      text-transform: uppercase;
    }
    h1 {
      margin: 2px 0 0;
      font-family: Georgia, "Times New Roman", serif;
      font-size: 21px;
      font-weight: 500;
      letter-spacing: -0.035em;
    }
    .intro {
      margin: 0 0 16px;
      color: var(--cm-muted);
      font-size: 12px;
      line-height: 1.55;
    }
    .section-label {
      margin: 16px 2px 8px;
      color: var(--cm-muted);
      font-size: 10px;
      font-weight: 700;
      letter-spacing: 0.12em;
      text-transform: uppercase;
    }
      .selection-strip {
        display: flex;
        align-items: center;
        gap: 10px;
      margin: 8px 0 12px;
      padding: 10px 11px;
      border: 1px solid var(--cm-line);
      border-left: 3px solid var(--cm-lime-strong);
        border-radius: 6px;
      background: var(--cm-surface);
    }
      .selection-strip .status {
        display: inline-flex;
        align-items: center;
        padding: 2px 7px;
        border-radius: 2px;
      font-size: 11px;
        font-weight: 650;
    }
      .selection-strip .status.waiting { color: var(--cm-muted); background: var(--vscode-input-background); }
      .selection-strip .status.ready { color: var(--cm-lime); background: var(--vscode-input-background); }
      .selection-strip .selection-detail { margin-top: 0; color: var(--cm-muted); font-size: 12px; }
    .status {
      display: inline-block;
      margin-top: 9px;
      padding: 2px 7px;
      border-radius: 2px;
      font-size: 10px;
      font-weight: 650;
    }
    .status.waiting { color: var(--cm-muted); background: var(--vscode-input-background); }
    .status.ready { color: var(--cm-lime); background: var(--vscode-input-background); }
    .selection-detail { display: block; margin-top: 6px; color: var(--cm-muted); font-size: 11px; }
      .card-btn {
      width: 100%;
      display: block;
      margin: 7px 0;
      padding: 10px 11px;
      text-align: left;
      color: var(--cm-text);
      background: var(--cm-surface);
      border: 1px solid var(--cm-line);
        border-radius: 6px;
      cursor: pointer;
      font: inherit;
        transition: border-color 120ms ease, background 120ms ease, transform 120ms ease;
    }
      .card-btn:hover {
      border-color: var(--cm-lime);
        background: color-mix(in srgb, var(--cm-lime) 8%, var(--cm-surface));
      transform: translateX(2px);
    }
      .card-btn:focus-visible {
        outline: 1px solid var(--cm-lime);
        outline-offset: 2px;
      }
      .card-btn:active:not(:disabled) {
        transform: scale(0.98);
      }
      .card-btn:disabled {
      opacity: 0.5;
      cursor: not-allowed;
      transform: none;
    }
      .card-btn-primary {
        border-color: var(--cm-lime);
        background: var(--cm-button-bg);
        color: var(--cm-button-fg);
      }
      .card-btn-primary:hover {
        filter: brightness(1.06);
        border-color: var(--cm-lime);
        background: var(--cm-button-bg);
        color: var(--cm-button-fg);
      }
      .card-btn-secondary {
        background: transparent;
        border-color: transparent;
        color: var(--cm-lime);
        padding: 5px 2px;
      }
      .card-btn-secondary:hover {
        background: color-mix(in srgb, var(--cm-lime) 10%, transparent);
        border-color: transparent;
      }
      .card-btn-title { display: block; font-size: 12px; font-weight: 650; }
      .card-btn-note {
      display: block;
      margin-top: 2px;
      color: var(--cm-muted);
      font-size: 11px;
    }
      .card-btn-primary .card-btn-note { color: var(--cm-button-fg); opacity: 0.8; }
      .card-btn-secondary .card-btn-title { color: var(--cm-lime); }
    .footnote {
      margin: 13px 2px 0;
      padding-top: 11px;
      border-top: 1px solid var(--cm-line);
      color: var(--cm-muted);
        font-size: 12px;
        line-height: 1.55;
    }
    .memory-card {
      margin: 8px 0 12px;
      padding: 10px 11px;
      border: 1px solid var(--cm-line);
      border-left: 3px solid var(--cm-lime-strong);
        border-radius: 6px;
      background: var(--cm-surface);
    }
      .memory-status { margin: 5px 0; color: var(--cm-lime); font-size: 12px; font-weight: 650; }
      .memory-note { margin: 5px 0; color: var(--cm-muted); font-size: 12px; line-height: 1.55; }
      .memory-files { margin: 5px 0 8px; padding-left: 18px; color: var(--cm-muted); font-size: 12px; overflow-wrap: anywhere; }
      .memory-details { margin: 9px 0; color: var(--cm-text); font-size: 12px; }
    .memory-details summary { cursor: pointer; }
    #projectSummary {
      width: 100%;
      min-height: 190px;
      margin-top: 8px;
      padding: 8px;
      resize: vertical;
      color: var(--cm-text);
      background: var(--vscode-input-background);
      color: var(--vscode-input-foreground);
      border: 1px solid var(--vscode-input-border, var(--cm-line));
      border-radius: 3px;
        font: 12px/1.5 var(--vscode-font-family);
    }
    #projectSummary:focus { outline: 1px solid var(--cm-lime); }
    .text-action {
      padding: 5px 2px;
      color: var(--cm-lime);
      background: transparent;
      border: 0;
      cursor: pointer;
        font: 12px var(--vscode-font-family);
    }
    button:focus-visible {
      outline: 1px solid var(--cm-lime);
      outline-offset: 2px;
    }
      @media (prefers-reduced-motion: reduce) {
        .card-btn, .action { transition: none; }
      }
  </style>
</head>
<body>
  <header class="masthead">
    <img class="logo" src="${logo}" alt="Logo Kodingin" />
    <div class="brand">
      <div class="eyebrow">Pahami Kodenya, Kuasai Logikanya.</div>
      <h1>Kodingin</h1>
    </div>
  </header>

  <p class="intro">Asisten belajar programming berbasis AI yang membantumu memahami konsep, logika, dan struktur kode melalui pembelajaran interaktif.</p>

    ${showConnectionAtTop ? `
    <div class="section-label">Koneksi AI</div>
    <div class="memory-card">${connectionControls}</div>
    ` : ''}

    <div class="section-label">Konteks Kode</div>
    <div class="selection-strip">${selectionStatus}</div>

  <div class="section-label">Apa yang ingin kamu lakukan?</div>
    <button class="card-btn" data-command="codementor.explainSelectedCode" ${disabled}>
      <span class="card-btn-title">Memahami kode</span>
      <span class="card-btn-note">Ringkasan, konsep penting, dan alur kerja</span>
  </button>
    <button class="card-btn" data-command="codementor.analyzeMyLogic" ${disabled}>
      <span class="card-btn-title">Memeriksa logika</span>
      <span class="card-btn-note">Kemungkinan bug, kasus khusus, dan saran</span>
  </button>
    <button class="card-btn" data-command="codementor.createPracticeExercise" ${disabled}>
      <span class="card-btn-title">Berlatih konsep ini</span>
      <span class="card-btn-note">Latihan berdasarkan kode yang dipilih</span>
  </button>

  <div class="section-label">Belum punya kode untuk dipilih?</div>
    <button class="card-btn card-btn-primary" data-command="codementor.askMentor">
      <span class="card-btn-title">Tanya Mentor</span>
      <span class="card-btn-note">Diskusikan konsep, error, atau rancangan</span>
  </button>

    ${!showConnectionAtTop ? `
    <div class="section-label">Koneksi AI</div>
    <div class="memory-card">${connectionControls}</div>
    ` : ''}

    <div class="section-label">Konteks Proyek</div>
    <div class="memory-card">${memoryControls}</div>

  <div class="section-label">Konteks proyek</div>
  <div class="memory-card">${memoryControls}</div>

  <div class="section-label">Koneksi AI</div>
  <div class="memory-card">${connectionControls}</div>

  <p class="footnote">Setelah membaca hasilnya, coba jelaskan kembali dengan kata-katamu sendiri atau terapkan idenya di kode.</p>
  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    document.querySelectorAll("[data-command]").forEach((button) => {
      button.addEventListener("click", () => {
        vscode.postMessage({ type: "command", command: button.dataset.command });
      });
    });
    document.querySelector("[data-save-memory]")?.addEventListener("click", () => {
      const summary = document.getElementById("projectSummary");
      if (summary instanceof HTMLTextAreaElement) {
        vscode.postMessage({ type: "saveProjectMemory", summary: summary.value });
      }
    });
    document.querySelector("[data-discard-memory]")?.addEventListener("click", () => {
      vscode.postMessage({ type: "discardProjectMemoryDraft" });
    });
  </script>
</body>
</html>`;
  }
}

function getSelectionState(): {
  ready: boolean;
  language: string;
  lines: number;
  message: string;
} {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    return {
      ready: false,
      language: "",
      lines: 0,
      message: "Buka file kode, lalu blok bagian yang ingin dibahas.",
    };
  }

  const code = editor.document.getText(editor.selection);
  if (!code.trim()) {
    return {
      ready: false,
      language: "",
      lines: 0,
      message: "Blok fungsi atau beberapa baris di editor.",
    };
  }
  if (code.length > 20_000) {
    return {
      ready: false,
      language: languageLabel(editor.document.languageId),
      lines: code.split(/\r\n|\r|\n/).length,
      message: "Pilihan kode melebihi batas 20.000 karakter.",
    };
  }

  return {
    ready: true,
    language: languageLabel(editor.document.languageId),
    lines: code.split(/\r\n|\r|\n/).length,
    message: "",
  };
}

function languageLabel(languageId: string): string {
  const labels: Record<string, string> = {
    c: "C",
    cpp: "C++",
    csharp: "C#",
    go: "Go",
    java: "Java",
    javascript: "JavaScript",
    javascriptreact: "JavaScript React",
    python: "Python",
    ruby: "Ruby",
    rust: "Rust",
    typescript: "TypeScript",
    typescriptreact: "TypeScript React",
  };
  return labels[languageId] ?? languageId;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function getNonce(): string {
  return randomBytes(16).toString("base64");
}
