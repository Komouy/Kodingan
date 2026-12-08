import * as vscode from "vscode";
import {
  deleteGeminiApiKey,
  saveGeminiApiKey,
} from "../services/apiKey";
import { validateGeminiApiKey } from "../services/gemini";

const googleAiStudioApiKeys = vscode.Uri.parse(
  "https://aistudio.google.com/apikey"
);

export async function setGeminiApiKey(): Promise<void> {
  const key = await promptForGeminiApiKey();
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
        void vscode.window.showErrorMessage(
          `API key belum dapat diverifikasi: ${detail}`
        );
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

      void vscode.window.showInformationMessage(
        "API key Gemini valid dan tersimpan dengan aman di VS Code."
      );
    }
  );
}

function promptForGeminiApiKey(): Promise<string | undefined> {
  return new Promise((resolve) => {
    const input = vscode.window.createInputBox();
    let settled = false;

    input.title = "Atur API key Gemini";
    input.prompt =
      "Tempel API key dari Google AI Studio. Klik ikon tautan untuk membuka halaman API key.";
    input.placeholder = "API key Gemini";
    input.password = true;
    input.ignoreFocusOut = true;
    input.buttons = [
      {
        iconPath: new vscode.ThemeIcon("link-external"),
        tooltip: "Buka Google AI Studio untuk membuat API key",
      },
    ];

    input.onDidTriggerButton(() => {
      void vscode.env.openExternal(googleAiStudioApiKeys).then(
        (opened) => {
          if (!opened) {
            void vscode.window.showErrorMessage(
              "Google AI Studio tidak dapat dibuka oleh VS Code."
            );
          }
        },
        (error: unknown) => {
          const message =
            error instanceof Error
              ? error.message
              : "Terjadi kesalahan yang tidak diketahui.";
          void vscode.window.showErrorMessage(
            `Gagal membuka Google AI Studio: ${message}`
          );
        }
      );
    });

    input.onDidAccept(() => {
      const value = input.value.trim();
      if (value.length < 20) {
        input.validationMessage = "API key tampak terlalu pendek.";
        return;
      }

      settled = true;
      resolve(value);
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

export async function removeGeminiApiKey(): Promise<void> {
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
  void vscode.window.showInformationMessage("API key Gemini telah dihapus.");
}
