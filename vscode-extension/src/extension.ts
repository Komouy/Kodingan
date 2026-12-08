import * as vscode from "vscode";
import { explainSelectedCode } from "./commands/explain";
import { analyzeMyLogic } from "./commands/analyze";
import { createPracticeExercise } from "./commands/exercise";
import {
  askAboutCurrentSelection,
  askMentor,
  askMentorAboutCode,
  initializeMentorView,
} from "./commands/mentor";
import { HomeViewProvider } from "./providers/homeView";
import {
  openGeminiApiKeyGuide,
  removeGeminiApiKey,
  setGeminiApiKey,
  setupGeminiApiKeyWithRedirect,
} from "./commands/apiKey";
import { configureApiKeyStorage } from "./services/apiKey";
import { configureProjectMemoryStorage } from "./services/projectMemory";
import {
  clearProjectMemory,
  createProjectMemory,
} from "./commands/projectMemory";
import { ErrorCodeActionProvider } from "./providers/errorCodeAction";

export function activate(context: vscode.ExtensionContext): void {
  configureApiKeyStorage(context.secrets);
  configureProjectMemoryStorage(context.workspaceState);
  context.subscriptions.push(initializeMentorView(context.workspaceState));

  const homeView = new HomeViewProvider(
    context.extensionUri,
    context.workspaceState
  );
  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(
      HomeViewProvider.viewType,
      homeView
    )
  );

  context.subscriptions.push(
    vscode.commands.registerCommand("codementor.explainSelectedCode", explainSelectedCode),
    vscode.commands.registerCommand("codementor.analyzeMyLogic", analyzeMyLogic),
    vscode.commands.registerCommand("codementor.createPracticeExercise", createPracticeExercise),
    vscode.commands.registerCommand("codementor.askMentor", askMentor),
    vscode.commands.registerCommand("codementor.askAboutCode", askMentorAboutCode),
    vscode.commands.registerCommand(
      "codementor.askAboutSelection",
      askAboutCurrentSelection
    ),
    vscode.commands.registerCommand("codementor.setGeminiApiKey", () =>
      setGeminiApiKey()
    ),
    vscode.commands.registerCommand(
      "codementor.setupGeminiApiKeyWithRedirect",
      () => setupGeminiApiKeyWithRedirect()
    ),
    vscode.commands.registerCommand("codementor.openGeminiApiKeyGuide", () => {
      openGeminiApiKeyGuide();
    }),
    vscode.commands.registerCommand("codementor.removeGeminiApiKey", () =>
      removeGeminiApiKey()
    ),
    vscode.commands.registerCommand("codementor.createProjectMemory", () =>
      createProjectMemory(homeView)
    ),
    vscode.commands.registerCommand("codementor.clearProjectMemory", () =>
      clearProjectMemory(homeView)
    ),
    vscode.languages.registerCodeActionsProvider(
      { scheme: "file", language: "*" },
      new ErrorCodeActionProvider(),
      { providedCodeActionKinds: [vscode.CodeActionKind.QuickFix] }
    )
  );
}

export function deactivate(): void {
  // Nothing to clean up yet — the backend process is managed separately.
}
