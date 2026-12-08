import * as vscode from "vscode";
import { api, isComprehensionQuiz } from "../services/api";
import { ensureAiConfigured } from "../services/apiKey";
import { getSelectedCode } from "../services/editor";
import { handleMissingGeminiKeyError } from "./apiKey";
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

  try {
    await ensureAiConfigured();
  } catch (err) {
    if (await handleMissingGeminiKeyError(err)) return;
    vscode.window.showErrorMessage(`Kodingin: ${(err as Error).message}`);
    return;
  }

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

        const hasQuiz = !result.has_error && isComprehensionQuiz(result.quiz);

        const html =
          section("Ringkasan", paragraph(result.summary)) +
          section("Konsep", list(result.concepts)) +
          section("Penjelasan per bagian", explanationHtml || paragraph("Tidak perlu uraian lebih lanjut.")) +
          section("Alur eksekusi", paragraph(result.execution_flow)) +
          section("Inti yang perlu diingat", paragraph(result.takeaway)) +
          (hasQuiz
            ? `<p class="quiz-available-note"><a href="#quiz-pemahaman">Quiz Pemahaman tersedia di bawah ↓</a></p>`
            : "") +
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
            : hasQuiz && result.quiz
              ? renderComprehensionQuiz(result.quiz)
              : section(
                  "Quiz Pemahaman",
                  paragraph(
                    "Kuis belum tersedia untuk jawaban ini. Coba jalankan Memahami kode sekali lagi."
                  )
                ));

        showResult("Jelaskan Kode yang Dipilih", html);
      } catch (err) {
        if (await handleMissingGeminiKeyError(err)) return;
        vscode.window.showErrorMessage(`Kodingin: ${(err as Error).message}`);
      }
    }
  );
}
