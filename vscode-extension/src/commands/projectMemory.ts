import * as vscode from "vscode";
import { HomeViewProvider } from "../providers/homeView";
import {
  createProjectMemoryDraft,
  deleteProjectMemory,
} from "../services/projectMemory";

export async function createProjectMemory(
  homeView: HomeViewProvider
): Promise<void> {
  try {
    const draft = await createProjectMemoryDraft();
    if (draft) homeView.showProjectMemoryDraft(draft);
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Terjadi kesalahan yang tidak diketahui.";
    void vscode.window.showErrorMessage(
      `Gagal menyiapkan file proyek: ${message}`
    );
  }
}

export async function clearProjectMemory(
  homeView: HomeViewProvider
): Promise<void> {
  const confirmation = await vscode.window.showWarningMessage(
    "Hapus ringkasan konteks proyek dari workspace ini?",
    { modal: true },
    "Hapus ringkasan"
  );
  if (confirmation !== "Hapus ringkasan") return;

  try {
    await deleteProjectMemory();
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Terjadi kesalahan yang tidak diketahui.";
    void vscode.window.showErrorMessage(
      `Gagal menghapus ringkasan proyek: ${message}`
    );
    return;
  }
  homeView.refresh();
  void vscode.window.showInformationMessage(
    "Ringkasan konteks proyek telah dihapus dari workspace ini."
  );
}
