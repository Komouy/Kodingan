import * as vscode from "vscode";
import { maxCodeChars } from "./api";

export interface SelectedCode {
  code: string;
  language: string;
  fileName: string;
}

/**
 * Reads the active editor's current selection. Returns undefined
 * (and shows a message) if there's no editor or nothing selected,
 * so every command can bail out the same way.
 */
export function getSelectedCode(): SelectedCode | undefined {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    vscode.window.showWarningMessage("Kodingin: buka file kode terlebih dahulu.");
    return undefined;
  }

  const code = editor.document.getText(editor.selection);
  if (!code.trim()) {
    vscode.window.showWarningMessage("Kodingin: pilih potongan kode terlebih dahulu.");
    return undefined;
  }
  if (code.length > maxCodeChars) {
    vscode.window.showWarningMessage(
      `Kodingin: batas kode yang dapat dikirim adalah ${maxCodeChars.toLocaleString()} karakter.`
    );
    return undefined;
  }

  return {
    code,
    language: editor.document.languageId,
    fileName: editor.document.fileName.split(/[\\/]/).pop() ?? editor.document.fileName,
  };
}
