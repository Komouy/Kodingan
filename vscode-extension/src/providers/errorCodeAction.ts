import * as vscode from "vscode";

const askAboutCodeCommand = "codementor.askAboutCode";

export class ErrorCodeActionProvider implements vscode.CodeActionProvider {
  public provideCodeActions(
    document: vscode.TextDocument,
    _range: vscode.Range | vscode.Selection,
    context: vscode.CodeActionContext
  ): vscode.CodeAction[] {
    return context.diagnostics
      .filter(
        (diagnostic) =>
          diagnostic.severity === vscode.DiagnosticSeverity.Error
      )
      .map((diagnostic) => {
        const range = diagnostic.range.isEmpty
          ? document.lineAt(diagnostic.range.start.line).range
          : diagnostic.range;
        const code = document.getText(range);
        const lineNumber = diagnostic.range.start.line + 1;
        const question =
          `Bantu saya memahami error pada baris ${lineNumber}: ` +
          `${diagnostic.message}. Berikan petunjuk langkah demi langkah; ` +
          `jangan langsung menulis ulang atau memperbaiki kode.`;
        const action = new vscode.CodeAction(
          "Tanyakan error ini ke Kodingin",
          vscode.CodeActionKind.QuickFix
        );
        action.command = {
          command: askAboutCodeCommand,
          title: "Tanyakan error ini ke Kodingin",
          arguments: [code, document.languageId, question],
        };
        action.diagnostics = [diagnostic];
        action.isPreferred = true;
        return action;
      });
  }
}
