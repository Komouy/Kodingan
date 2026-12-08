import { randomBytes } from "crypto";
import * as vscode from "vscode";
import {
  deleteGeminiApiKey,
  MissingGeminiKeyError,
  saveGeminiApiKey,
} from "../services/apiKey";
import { validateGeminiApiKey } from "../services/gemini";

const googleAiStudioUrl = "https://aistudio.google.com/apikey";

let guidePanel: vscode.WebviewPanel | undefined;
let activeKeySetup: Promise<void> | undefined;

export function validateGeminiApiKeyFormat(rawValue: string): string | undefined {
  const value = rawValue.trim();
  if (!value) {
    return "API key tidak boleh kosong.";
  }
  if (/\s/.test(value)) {
    return "API key tidak boleh mengandung spasi. Pastikan hanya menyalin teks key-nya saja.";
  }
  if (!/^[\x21-\x7E]+$/.test(value)) {
    return "API key mengandung karakter tidak valid. Pastikan hanya menyalin teks key yang benar.";
  }
  if (value.length < 20) {
    return "API key tampak terlalu pendek. Pastikan seluruh key sudah tersalin (diawali 'AQ.').";
  }
  if (!value.startsWith("AQ.") && !value.startsWith("AIza")) {
    return "Format API key Gemini harus diawali 'AQ.' (atau 'AIza'). Klik ikon tautan di kanan atas untuk membuat key baru.";
  }
  return undefined;
}

export async function openGoogleAiStudio(): Promise<boolean> {
  try {
    const opened = await vscode.env.openExternal(
      vscode.Uri.parse(googleAiStudioUrl)
    );
    if (!opened) {
      void vscode.window.showErrorMessage(
        "Google AI Studio tidak dapat dibuka oleh VS Code. Buka manual: https://aistudio.google.com/apikey"
      );
    }
    return opened;
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Terjadi kesalahan yang tidak diketahui.";
    void vscode.window.showErrorMessage(
      `Gagal membuka Google AI Studio: ${message}`
    );
    return false;
  }
}

export async function setupGeminiApiKeyWithRedirect(
  onSaved?: () => void
): Promise<void> {
  if (activeKeySetup) {
    return activeKeySetup;
  }
  await openGoogleAiStudio();
  return setGeminiApiKey(onSaved);
}

export async function setGeminiApiKey(onSaved?: () => void): Promise<void> {
  if (activeKeySetup) {
    return activeKeySetup;
  }
  activeKeySetup = runSetGeminiApiKey(onSaved).finally(() => {
    activeKeySetup = undefined;
  });
  return activeKeySetup;
}

async function runSetGeminiApiKey(onSaved?: () => void): Promise<void> {
  const key = await promptForGeminiApiKey(onSaved);
  if (!key) return;

  await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: "Memeriksa API key Gemini...",
    },
    async () => {
      try {
        await validateGeminiApiKey(key.trim());
      } catch (error) {
        const detail =
          error instanceof Error
            ? error.message
            : "Terjadi kesalahan yang tidak diketahui.";
        const action = await vscode.window.showErrorMessage(
          `API key belum dapat diverifikasi: ${detail}`,
          "Buka Panduan",
          "Coba Lagi"
        );
        if (action === "Buka Panduan") {
          openGeminiApiKeyGuide(onSaved);
        } else if (action === "Coba Lagi") {
          void setGeminiApiKey(onSaved);
        }
        return;
      }

      try {
        await saveGeminiApiKey(key.trim());
      } catch (error) {
        const detail =
          error instanceof Error
            ? error.message
            : "Terjadi kesalahan yang tidak diketahui.";
        void vscode.window.showErrorMessage(
          `API key valid, tetapi gagal disimpan di VS Code: ${detail}`
        );
        return;
      }

      onSaved?.();
      void vscode.window.showInformationMessage(
        "API key Gemini valid dan tersimpan aman di VS Code. Kodingin siap digunakan!"
      );
    }
  );
}

function promptForGeminiApiKey(
  onSaved?: () => void
): Promise<string | undefined> {
  return new Promise((resolve) => {
    const input = vscode.window.createInputBox();
    let settled = false;

    input.title = "Atur API Key Gemini (Gratis)";
    input.prompt =
      "Tempel API key dari Google AI Studio (diawali 'AQ.'). Belum punya? Klik ikon tautan (🔗) atau buku (📖) di kanan atas.";
    input.placeholder = "AQ....";
    input.password = true;
    input.ignoreFocusOut = true;
    input.buttons = [
      {
        iconPath: new vscode.ThemeIcon("link-external"),
        tooltip: "Buka Google AI Studio untuk membuat API key gratis",
      },
      {
        iconPath: new vscode.ThemeIcon("book"),
        tooltip: "Lihat panduan langkah demi langkah",
      },
    ];

    input.onDidTriggerButton((button) => {
      if (button.tooltip?.includes("panduan")) {
        settled = true;
        resolve(undefined);
        input.hide();
        openGeminiApiKeyGuide(onSaved);
        return;
      }
      void openGoogleAiStudio();
    });

    input.onDidChangeValue((rawValue) => {
      if (!rawValue.trim()) {
        input.validationMessage = undefined;
        return;
      }
      input.validationMessage = validateGeminiApiKeyFormat(rawValue);
    });

    input.onDidAccept(() => {
      const validationError = validateGeminiApiKeyFormat(input.value);
      if (validationError) {
        input.validationMessage = validationError;
        return;
      }

      settled = true;
      resolve(input.value.trim());
      input.hide();
    });

    input.onDidHide(() => {
      if (!settled) {
        settled = true;
        resolve(undefined);
      }
      input.dispose();
    });

    input.show();
  });
}

export async function removeGeminiApiKey(onRemoved?: () => void): Promise<void> {
  const confirmation = await vscode.window.showWarningMessage(
    "Hapus API key Gemini yang tersimpan di VS Code?",
    { modal: true },
    "Hapus API key"
  );
  if (confirmation !== "Hapus API key") return;

  try {
    await deleteGeminiApiKey();
  } catch (error) {
    const detail =
      error instanceof Error
        ? error.message
        : "Terjadi kesalahan yang tidak diketahui.";
    void vscode.window.showErrorMessage(
      `Gagal menghapus API key Gemini: ${detail}`
    );
    return;
  }
  onRemoved?.();
  void vscode.window.showInformationMessage("API key Gemini telah dihapus.");
}

export async function handleMissingGeminiKeyError(
  error: unknown,
  onSaved?: () => void
): Promise<boolean> {
  if (!(error instanceof MissingGeminiKeyError)) {
    return false;
  }

  const choice = await vscode.window.showWarningMessage(
    "API key Gemini belum diatur. Buat key gratis di Google AI Studio untuk mulai menggunakan Kodingin.",
    "Buka Google AI Studio & Atur Key",
    "Lihat Panduan",
    "Masukkan Key"
  );

  if (choice === "Buka Google AI Studio & Atur Key") {
    void setupGeminiApiKeyWithRedirect(onSaved);
  } else if (choice === "Lihat Panduan") {
    openGeminiApiKeyGuide(onSaved);
  } else if (choice === "Masukkan Key") {
    void setGeminiApiKey(onSaved);
  }
  return true;
}

export function openGeminiApiKeyGuide(onSaved?: () => void): void {
  if (guidePanel) {
    guidePanel.reveal(vscode.ViewColumn.Beside);
    return;
  }

  guidePanel = vscode.window.createWebviewPanel(
    "codementor.apiKeyGuide",
    "Panduan API Key Gemini — Kodingin",
    vscode.ViewColumn.Beside,
    { enableScripts: true }
  );

  guidePanel.webview.html = renderApiKeyGuideHtml();
  guidePanel.webview.onDidReceiveMessage((message: unknown) => {
    if (typeof message !== "object" || message === null || !("action" in message)) {
      return;
    }
    if (message.action === "openAndSet") {
      void setupGeminiApiKeyWithRedirect(onSaved);
    } else if (message.action === "setKey") {
      void setGeminiApiKey(onSaved);
    }
  });
  guidePanel.onDidDispose(() => {
    guidePanel = undefined;
  });
}

function renderApiKeyGuideHtml(): string {
  const nonce = randomBytes(16).toString("base64");
  return /* html */ `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="UTF-8" />
  <meta
    http-equiv="Content-Security-Policy"
    content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';"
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
      --cm-surface: var(--vscode-sideBar-background, var(--vscode-editor-background));
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 24px 20px 36px;
      max-width: 720px;
      color: var(--cm-text);
      background: var(--vscode-editor-background);
      font-family: var(--vscode-font-family);
      font-size: var(--vscode-font-size);
      line-height: 1.6;
    }
    .eyebrow {
      color: var(--cm-lime);
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.12em;
      text-transform: uppercase;
    }
    h1 {
      margin: 6px 0 8px;
      font-family: Georgia, "Times New Roman", serif;
      font-size: 24px;
      font-weight: 500;
      letter-spacing: -0.02em;
    }
    .subtitle {
      margin: 0 0 20px;
      color: var(--cm-muted);
    }
    .cta-row {
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
      margin: 0 0 24px;
    }
    .btn {
      padding: 9px 14px;
      border-radius: 6px;
      font: inherit;
      font-weight: 600;
      cursor: pointer;
      border: 1px solid var(--cm-line);
    }
    .btn-primary {
      background: var(--cm-button-bg);
      color: var(--cm-button-fg);
      border-color: transparent;
    }
    .btn-primary:hover { filter: brightness(1.06); }
    .btn-secondary {
      background: var(--cm-surface);
      color: var(--cm-text);
    }
    .btn-secondary:hover { border-color: var(--cm-lime); }
    .steps {
      display: flex;
      flex-direction: column;
      gap: 12px;
      margin-bottom: 22px;
    }
    .step {
      padding: 13px 15px;
      background: var(--cm-surface);
      border: 1px solid var(--cm-line);
      border-left: 3px solid var(--cm-lime);
      border-radius: 6px;
    }
    .step-title {
      display: flex;
      align-items: center;
      gap: 8px;
      font-weight: 650;
      margin-bottom: 4px;
    }
    .step-num {
      color: var(--cm-lime);
      font-family: Georgia, "Times New Roman", serif;
      font-size: 14px;
    }
    .step p {
      margin: 0;
      color: var(--cm-muted);
      font-size: 12.5px;
    }
    code {
      padding: 1px 5px;
      border-radius: 4px;
      background: var(--vscode-textCodeBlock-background);
      font-family: var(--vscode-editor-font-family);
      font-size: 12px;
    }
    .note-box {
      padding: 12px 14px;
      border: 1px solid var(--cm-line);
      border-radius: 6px;
      font-size: 12.5px;
      color: var(--cm-muted);
    }
    .note-box strong { color: var(--cm-text); }
    .note-box ul { margin: 6px 0 0; padding-left: 18px; }
  </style>
</head>
<body>
  <div class="eyebrow">Panduan Pengaturan Cepat</div>
  <h1>Cara Mendapatkan API Key Gemini Gratis</h1>
  <p class="subtitle">API key ini gratis tanpa kartu kredit dari Google AI Studio dan hanya disimpan lokal di penyimpanan rahasia (SecretStorage) VS Code milikmu.</p>

  <div class="cta-row">
    <button id="openAndSet" class="btn btn-primary" type="button">Buka Google AI Studio &amp; Input Key</button>
    <button id="setKey" class="btn btn-secondary" type="button">Saya Sudah Punya Key — Masukkan Sekarang</button>
  </div>

  <div class="steps">
    <div class="step">
      <div class="step-title"><span class="step-num">01</span> Buka halaman Google AI Studio</div>
      <p>Klik tombol <strong>Buka Google AI Studio &amp; Input Key</strong> di atas (atau kunjungi <code>${googleAiStudioUrl}</code>), lalu masuk menggunakan akun Google milikmu.</p>
    </div>
    <div class="step">
      <div class="step-title"><span class="step-num">02</span> Buat API Key Baru</div>
      <p>Klik tombol <strong>Create API key</strong>. Kamu bisa memilih membuat key di proyek baru maupun proyek Google Cloud yang sudah ada — tidak perlu mengaktifkan billing atau kartu kredit.</p>
    </div>
    <div class="step">
      <div class="step-title"><span class="step-num">03</span> Salin Seluruh Teks Key</div>
      <p>Klik tombol salin (Copy) di sebelah key yang baru dibuat. Format key Gemini umumnya diawali dengan <code>AQ.</code> (atau <code>AIza</code>) dan tidak mengandung spasi.</p>
    </div>
    <div class="step">
      <div class="step-title"><span class="step-num">04</span> Tempel di Kolom Input VS Code</div>
      <p>Kembali ke VS Code, tempel key ke kotak input <strong>Atur API Key Gemini</strong> lalu tekan <code>Enter</code>. Kodingin akan langsung memverifikasi dan menyimpannya.</p>
    </div>
  </div>

  <div class="note-box">
    <strong>Jika muncul kendala saat verifikasi:</strong>
    <ul>
      <li><strong>Format ditolak:</strong> Pastikan tidak ada spasi di awal/akhir dan key diawali <code>AQ.</code> (atau <code>AIza</code>).</li>
      <li><strong>Error 400 / 403:</strong> Pastikan key belum dihapus atau dibatasi di Google AI Studio.</li>
      <li><strong>Error 429:</strong> Kuota gratis per menit tercapai; tunggu sebentar lalu coba lagi.</li>
    </ul>
  </div>

  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    document.getElementById('openAndSet').addEventListener('click', () => {
      vscode.postMessage({ action: 'openAndSet' });
    });
    document.getElementById('setKey').addEventListener('click', () => {
      vscode.postMessage({ action: 'setKey' });
    });
  </script>
</body>
</html>`;
}
