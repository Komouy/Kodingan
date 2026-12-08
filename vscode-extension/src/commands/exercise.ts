import * as vscode from "vscode";
import { api } from "../services/api";
import { ensureAiConfigured } from "../services/apiKey";
import { getSelectedCode } from "../services/editor";
import { handleMissingGeminiKeyError } from "./apiKey";
import { codeBlock, list, paragraph, section, showResult } from "../providers/resultPanel";

export async function createPracticeExercise(): Promise<void> {
  const selected = getSelectedCode();
  if (!selected) return;

  let exercise;
  try {
    await ensureAiConfigured();
    exercise = await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: "Kodingin: sedang membuat latihan..." },
      () => api.generateExercise(selected.code, selected.language)
    );
  } catch (err) {
    if (await handleMissingGeminiKeyError(err)) return;
    vscode.window.showErrorMessage(`Kodingin: ${(err as Error).message}`);
    return;
  }

  const baseHtml =
    section("Topik", paragraph(`${exercise.topic} (${exercise.difficulty})`)) +
    section("Latihan", paragraph(exercise.prompt)) +
    (exercise.starter_code ? section("Kode awal", codeBlock(exercise.starter_code, selected.language)) : "") +
    section("Petunjuk", list(exercise.hints));

  showResult("Latihan", baseHtml);

  const wantsToAnswer = await vscode.window.showInformationMessage(
    "Mau mengirim jawaban untuk latihan ini?",
    "Kirim jawaban",
    "Nanti"
  );
  if (wantsToAnswer !== "Kirim jawaban") return;

  const answer = await vscode.window.showInputBox({
    title: "Kodingin: jawabanmu",
    prompt: "Tempel solusi kamu (kode atau penjelasan)",
    ignoreFocusOut: true,
  });
  if (!answer) return;

  try {
    const evaluation = await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: "Kodingin: sedang menilai jawaban..." },
      () => api.evaluateExercise(exercise.exercise_id, exercise.prompt, answer, selected.language)
    );

    const evalHtml =
      baseHtml +
      section("Jawabanmu", codeBlock(answer, selected.language)) +
      section("Penilaian", paragraph(evaluation.score)) +
      section("Masukan", paragraph(evaluation.feedback)) +
      (evaluation.improved_solution
        ? section("Contoh solusi", codeBlock(evaluation.improved_solution, selected.language))
        : "");

    showResult("Latihan", evalHtml);
  } catch (err) {
    if (await handleMissingGeminiKeyError(err)) return;
    vscode.window.showErrorMessage(`Kodingin: ${(err as Error).message}`);
  }
}
