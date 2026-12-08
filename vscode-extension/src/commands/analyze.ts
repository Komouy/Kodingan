import * as vscode from "vscode";
import { api } from "../services/api";
import { getSelectedCode } from "../services/editor";
import { escapeHtml, list, paragraph, section, showResult } from "../providers/resultPanel";

export async function analyzeMyLogic(): Promise<void> {
  const selected = getSelectedCode();
  if (!selected) return;

  await vscode.window.withProgress(
    { location: vscode.ProgressLocation.Notification, title: "Kodingin: sedang menganalisis logika..." },
    async () => {
      try {
        const result = await api.analyzeCode(selected.code, selected.language, selected.fileName);

        const suggestionsHtml = result.suggestions
          .map((s) => `<div class="suggestion"><strong>${escapeHtml(s.issue)}</strong>${paragraph(s.recommendation)}</div>`)
          .join("");

        const html =
          section("Alur logika", paragraph(result.logic_flow)) +
          section("Ketepatan", paragraph(result.correctness)) +
          section("Kasus khusus", list(result.edge_cases)) +
          section("Efisiensi", paragraph(result.efficiency)) +
          section("Saran", suggestionsHtml || paragraph("Tidak ada saran."));

        showResult("Analisis Logika", html);
      } catch (err) {
        vscode.window.showErrorMessage(`Kodingin: ${(err as Error).message}`);
      }
    }
  );
}
