import * as vscode from "vscode";
import { api } from "../services/api";
import type { ComprehensionQuiz } from "../services/api";
import { getSelectedCode } from "../services/editor";
import {
  codeBlock,
  list,
  paragraph,
  renderComprehensionQuiz,
  section,
  showResult,
} from "../providers/resultPanel";

export async function explainSelectedCode(): Promise<void> {
  const selected = getSelectedCode();
  if (!selected) return;

  await vscode.window.withProgress(
    { location: vscode.ProgressLocation.Notification, title: "Kodingin: sedang menjelaskan kode..." },
    async () => {
      try {
        const result = await api.explainCode(selected.code, selected.language, selected.fileName);

        const explanationHtml = result.explanation
          .map(
            (e) =>
              `<div class="item">${codeBlock(e.code, selected.language)}${paragraph(e.description)}</div>`
          )
          .join("");

        const html =
          section("Ringkasan", paragraph(result.summary)) +
          section("Konsep", list(result.concepts)) +
          section("Penjelasan per bagian", explanationHtml || paragraph("Tidak perlu uraian lebih lanjut.")) +
          section("Alur eksekusi", paragraph(result.execution_flow)) +
          section("Inti yang perlu diingat", paragraph(result.takeaway)) +
          (result.has_error
            ? section(
                "Petunjuk untuk ditelusuri",
                paragraph(
                  typeof result.error_hint === "string" &&
                    result.error_hint.trim()
                    ? result.error_hint
                    : "Telusuri kondisi dan nilai yang mungkin membuat alur kode menyimpang. Kodingin sengaja tidak memberikan solusi langsung."
                )
              )
            : isComprehensionQuiz(result.quiz)
              ? renderComprehensionQuiz(result.quiz)
              : section(
                  "Cek pemahaman",
                  paragraph(
                    "Kuis belum tersedia untuk jawaban ini. Coba jalankan Memahami kode sekali lagi."
                  )
                ));

        showResult("Jelaskan Kode yang Dipilih", html);
      } catch (err) {
        vscode.window.showErrorMessage(`Kodingin: ${(err as Error).message}`);
      }
    }
  );
}

function isComprehensionQuiz(value: unknown): value is ComprehensionQuiz {
  if (typeof value !== "object" || value === null) return false;
  if (
    !("question" in value) ||
    !("options" in value) ||
    !("correct_index" in value) ||
    !("explanation" in value)
  ) {
    return false;
  }
  return (
    typeof value.question === "string" &&
    value.question.trim().length > 0 &&
    Array.isArray(value.options) &&
    value.options.length === 4 &&
    value.options.every(
      (option) => typeof option === "string" && option.trim().length > 0
    ) &&
    typeof value.correct_index === "number" &&
    Number.isInteger(value.correct_index) &&
    value.correct_index >= 0 &&
    value.correct_index < value.options.length &&
    typeof value.explanation === "string" &&
    value.explanation.trim().length > 0
  );
}
