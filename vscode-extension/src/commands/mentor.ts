import * as vscode from "vscode";
import { MentorViewProvider } from "../providers/mentorView";
import { maxCodeChars } from "../services/api";

let mentorView: MentorViewProvider | undefined;

export function initializeMentorView(
  storage: vscode.Memento
): vscode.Disposable {
  mentorView = new MentorViewProvider(storage);
  return vscode.window.registerWebviewViewProvider(
    MentorViewProvider.viewType,
    mentorView
  );
}

export async function askMentor(): Promise<void> {
  try {
    await getMentorView().show();
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Terjadi kesalahan yang tidak diketahui.";
    void vscode.window.showErrorMessage(
      `Tidak dapat membuka Tanya Mentor: ${message}`
    );
  }
}

export async function askMentorAboutCode(
  code: unknown,
  language: unknown,
  initialQuestion?: unknown
): Promise<void> {
  if (typeof code !== "string" || !code.trim()) {
    vscode.window.showWarningMessage("Tidak ada potongan kode untuk ditanyakan.");
    return;
  }
  if (code.length > maxCodeChars) {
    vscode.window.showWarningMessage(
      "Potongan kode terlalu panjang untuk dikirim ke Mentor."
    );
    return;
  }
  if (language !== undefined && typeof language !== "string") {
    vscode.window.showErrorMessage("Bahasa kode tidak valid.");
    return;
  }
  if (
    initialQuestion !== undefined &&
    typeof initialQuestion !== "string"
  ) {
    vscode.window.showErrorMessage("Pertanyaan tentang kode tidak valid.");
    return;
  }

  try {
    await getMentorView().askAboutCode(
      code,
      language ?? "",
      initialQuestion ?? ""
    );
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Terjadi kesalahan yang tidak diketahui.";
    void vscode.window.showErrorMessage(
      `Tidak dapat membuka Tanya Mentor: ${message}`
    );
  }
}

export async function askAboutCurrentSelection(): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  const code = editor?.document.getText(editor.selection);
  if (!editor || !code?.trim()) {
    void vscode.window.showWarningMessage(
      "Pilih potongan kode terlebih dahulu untuk bertanya ke Kodingin."
    );
    return;
  }

  await askMentorAboutCode(code, editor.document.languageId);
}

function getMentorView(): MentorViewProvider {
  if (!mentorView) {
    throw new Error("Tampilan Tanya Mentor belum diinisialisasi.");
  }
  return mentorView;
}
