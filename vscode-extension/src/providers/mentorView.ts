import * as vscode from "vscode";
import { randomBytes } from "crypto";
import { handleMissingGeminiKeyError } from "../commands/apiKey";
import {
  api,
  ComprehensionQuiz,
  isComprehensionQuiz,
  LearningNoteDraft,
  maxMessageChars,
  MentorTurn,
} from "../services/api";
import { ensureAiConfigured } from "../services/apiKey";
import {
  codePanelScript,
  codePanelStyles,
  registerCodePanelActions,
  renderCodePanel,
} from "./codePanel";
import { renderComprehensionQuiz } from "./resultPanel";
import {
  sentenceRevealScript,
  sentenceRevealStyles,
  splitSentences,
} from "./sentenceReveal";

interface ChatTurn {
  role: "user" | "assistant";
  content: string;
  codeContext?: string;
  codeLanguage?: string;
  attachments?: string[];
  streamed?: boolean;
  quiz?: ComprehensionQuiz;
}

interface ChatSession {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  turns: ChatTurn[];
  pinned?: boolean;
  summaryStatus?: "pending" | "processing" | "failed" | "incomplete";
}

interface LearningNote extends LearningNoteDraft {
  id: string;
  sourceSessionId: string;
  createdAt: string;
  updatedAt: string;
  pinned: boolean;
}

interface ChatHistoryState {
  sessions: ChatSession[];
  activeSessionId: string;
  notes?: LearningNote[];
}

interface ChatHistoryPick extends vscode.QuickPickItem {
  sessionId: string;
}

interface LearningNotePick extends vscode.QuickPickItem {
  noteId: string;
}

interface ChatAttachment {
  id: string;
  name: string;
  content: string;
  size: number;
  uri?: string;
}

const chatStorageKey = "codementor.chatHistory";
const chatSessionsStorageKey = "codementor.chatSessions";
const learningNotesConsentKey = "codementor.learningNotesConsent";
const pinHistoryButton: vscode.QuickInputButton = {
  iconPath: new vscode.ThemeIcon("pin"),
  tooltip: "Pin atau lepas pin percakapan",
};
const deleteHistoryButton: vscode.QuickInputButton = {
  iconPath: new vscode.ThemeIcon("trash"),
  tooltip: "Hapus percakapan",
};
const pinNoteButton: vscode.QuickInputButton = {
  iconPath: new vscode.ThemeIcon("pin"),
  tooltip: "Pin atau lepas pin catatan",
};
const editNoteButton: vscode.QuickInputButton = {
  iconPath: new vscode.ThemeIcon("edit"),
  tooltip: "Edit catatan",
};
const deleteNoteButton: vscode.QuickInputButton = {
  iconPath: new vscode.ThemeIcon("trash"),
  tooltip: "Hapus catatan",
};
const maxAttachments = 3;
const maxAttachmentBytes = 64 * 1024;
const maxStoredTurns = 200;

/**
 * Persistent local chat panel. Conversation turns stay in VS Code
 * storage and are sent directly to Gemini as recent context.
 */
export class MentorViewProvider {
  public static readonly viewType = "codementor.mentorChat";
  private view: vscode.WebviewView | undefined;
  private fallbackPanel: vscode.WebviewPanel | undefined;
  private sessions: ChatSession[];
  private notes: LearningNote[];
  private activeSessionId: string;
  private loading = false;
  private pendingSend = false;
  private processingNotes = false;
  private persistenceQueue: Promise<void> = Promise.resolve();
  private codeActions: vscode.Disposable | undefined;
  private fallbackCodeActions: vscode.Disposable | undefined;
  private readonly storage: vscode.Memento;
  private readonly attachments = new Map<string, ChatAttachment>();
  private viewReadyPromise: Promise<vscode.WebviewView> | undefined;
  private resolveViewReady: ((view: vscode.WebviewView) => void) | undefined;

  public constructor(storage: vscode.Memento) {
    this.storage = storage;
    const savedState = storage.get<unknown>(chatSessionsStorageKey);
    if (isChatHistoryState(savedState)) {
      this.sessions = savedState.sessions;
      this.notes = savedState.notes ?? [];
      this.activeSessionId = savedState.activeSessionId;
    } else {
      const savedTurns = storage.get<unknown>(chatStorageKey);
      const legacyTurns = Array.isArray(savedTurns)
        ? savedTurns.filter(isChatTurn).slice(-maxStoredTurns)
        : [];
      const migratedSession = createChatSession(legacyTurns);
      this.sessions = [migratedSession];
      this.notes = [];
      this.activeSessionId = migratedSession.id;
    }

    for (const session of this.sessions) {
      if (session.turns.length > 0) {
        session.summaryStatus =
          getSummarizableTurnCount(session.turns) > 0
            ? "pending"
            : "incomplete";
      }
    }
    const activeSession = this.getActiveSession();
    if (activeSession.turns.length > 0) {
      const newSession = createChatSession();
      this.sessions.push(newSession);
      this.activeSessionId = newSession.id;
    }
    void this.persistSessions().then((saved) => {
      if (saved) return this.processPendingLearningNotes();
    });
  }

  public async show(): Promise<void> {
    try {
      await vscode.commands.executeCommand(
        "workbench.view.extension.codementor"
      );
      if (this.view) {
        this.view.show();
        return;
      }

      const view = await this.waitForView();
      view.show();
    } catch (error) {
      this.showFallbackPanel();
      const detail =
        error instanceof Error
          ? error.message
          : "View sidebar belum tersedia.";
      void vscode.window.showWarningMessage(
        `${detail} Tanya Mentor dibuka di tab editor sementara.`
      );
    }
  }

  public resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    this.resolveViewReady?.(view);
    view.webview.options = { enableScripts: true };
    view.webview.html = this.render();
    this.codeActions = registerCodePanelActions(view.webview);
    this.registerMessageHandler(view.webview);

    view.onDidDispose(() => {
      this.codeActions?.dispose();
      this.codeActions = undefined;
      this.view = undefined;
      if (!this.fallbackPanel) this.attachments.clear();
    });
  }

  private showFallbackPanel(): void {
    if (!this.fallbackPanel) {
      const panel = vscode.window.createWebviewPanel(
        "codementor.mentorFallback",
        "Tanya Mentor",
        vscode.ViewColumn.Active,
        { enableScripts: true }
      );
      this.fallbackPanel = panel;
      panel.webview.html = this.render();
      this.fallbackCodeActions = registerCodePanelActions(panel.webview);
      this.registerMessageHandler(panel.webview);
      panel.onDidDispose(() => {
        this.fallbackCodeActions?.dispose();
        this.fallbackCodeActions = undefined;
        this.fallbackPanel = undefined;
        if (!this.view) this.attachments.clear();
      });
    } else {
      this.fallbackPanel.reveal(vscode.ViewColumn.Active);
    }
  }

  private registerMessageHandler(webview: vscode.Webview): void {
    webview.onDidReceiveMessage((message: unknown) => {
      void this.handleWebviewMessage(message, webview).catch(
        (error: unknown) => {
          const detail =
            error instanceof Error
              ? error.message
              : "Terjadi kesalahan yang tidak diketahui.";
          void vscode.window.showErrorMessage(
            `Tanya Mentor gagal memproses aksi: ${detail}`
          );
        }
      );
    });
  }

  private waitForView(): Promise<vscode.WebviewView> {
    if (this.view) return Promise.resolve(this.view);
    if (!this.viewReadyPromise) {
      this.viewReadyPromise = new Promise((resolve, reject) => {
        const timeout = setTimeout(() => {
          this.resolveViewReady = undefined;
          this.viewReadyPromise = undefined;
          reject(
            new Error(
              "View Tanya Mentor tidak berhasil dibuka. Coba pilih Tanya Mentor dari sidebar Kodingin."
            )
          );
        }, 3000);
        this.resolveViewReady = (view) => {
          clearTimeout(timeout);
          this.resolveViewReady = undefined;
          this.viewReadyPromise = undefined;
          resolve(view);
        };
      });
    }
    return this.viewReadyPromise;
  }

  private get turns(): ChatTurn[] {
    return this.getActiveSession().turns;
  }

  private getActiveSession(): ChatSession {
    const active = this.sessions.find(
      (session) => session.id === this.activeSessionId
    );
    if (!active) {
      throw new Error("Sesi chat aktif tidak ditemukan.");
    }
    return active;
  }

  private async persistSessions(): Promise<boolean> {
    const state: ChatHistoryState = {
      sessions: this.sessions.map((session) => ({
        ...session,
        ...(session.summaryStatus
          ? { summaryStatus: session.summaryStatus }
          : {}),
        turns: session.turns.map(
          ({ role, content, attachments, streamed }) => ({
            role,
            content,
            ...(attachments ? { attachments } : {}),
            ...(streamed ? { streamed: true } : {}),
          })
        ),
      })),
      activeSessionId: this.activeSessionId,
      notes: this.notes.map((note) => ({ ...note })),
    };
    const operation = this.persistenceQueue.then(() =>
      this.storage.update(chatSessionsStorageKey, state)
    );
    this.persistenceQueue = operation.then(
      () => undefined,
      () => undefined
    );
    try {
      await operation;
      return true;
    } catch (error) {
      const detail =
        error instanceof Error
          ? error.message
          : "Terjadi kesalahan yang tidak diketahui.";
      void vscode.window.showErrorMessage(
        `Gagal menyimpan riwayat sesi dan catatan: ${detail}`
      );
      return false;
    }
  }

  private async startNewChat(): Promise<void> {
    if (this.loading || this.pendingSend) {
      void vscode.window.showWarningMessage(
        "Tunggu sampai pesan yang sedang diproses selesai sebelum membuat chat baru."
      );
      return;
    }
    if (this.turns.length === 0) {
      this.attachments.clear();
      this.update();
      return;
    }

    const previousSession = this.getActiveSession();
    previousSession.summaryStatus =
      getSummarizableTurnCount(previousSession.turns) > 0
        ? "pending"
        : "incomplete";
    const session = createChatSession();
    this.sessions.push(session);
    this.activeSessionId = session.id;
    this.attachments.clear();
    const saved = await this.persistSessions();
    this.update();
    if (saved) void this.processPendingLearningNotes();
  }

  private async processPendingLearningNotes(): Promise<void> {
    if (this.processingNotes) return;
    const pending = this.sessions.filter(
      (session) => session.summaryStatus === "pending"
    );
    if (pending.length === 0) return;
    this.processingNotes = true;
    const errors: string[] = [];

    try {
      if (this.storage.get<unknown>(learningNotesConsentKey) !== true) {
        const consent = await vscode.window.showWarningMessage(
          "Kodingin akan mengirim percakapan yang sudah selesai dan konteks kode yang masih tersedia ke Google Gemini untuk membuat catatan belajar. Isi lampiran file tidak disimpan dan tidak ikut dirangkum. Setelah catatan tersimpan, percakapan sumber akan dihapus. Sesi yang belum lengkap atau gagal tetap disimpan.",
          { modal: true },
          "Izinkan & proses",
          "Nanti"
        );
        if (consent !== "Izinkan & proses") return;
        try {
          await this.storage.update(learningNotesConsentKey, true);
        } catch (error) {
          const detail =
            error instanceof Error
              ? error.message
              : "Terjadi kesalahan yang tidak diketahui.";
          void vscode.window.showErrorMessage(
            `Persetujuan catatan belajar gagal disimpan: ${detail}`
          );
          return;
        }
      }

      for (const session of pending) {
        if (!this.sessions.some((item) => item.id === session.id)) continue;
        session.summaryStatus = "processing";
        if (!(await this.persistSessions())) {
          session.summaryStatus = "pending";
          continue;
        }

        try {
          const summarizableTurnCount = getSummarizableTurnCount(
            session.turns
          );
          if (summarizableTurnCount === 0) {
            session.summaryStatus = "incomplete";
            await this.persistSessions();
            continue;
          }
          const draft: LearningNoteDraft = await api.createLearningNote(
            session.turns
              .slice(0, summarizableTurnCount)
              .map(({ role, content, codeContext, codeLanguage }) => ({
                role,
                content,
                ...(codeContext ? { codeContext } : {}),
                ...(codeLanguage ? { codeLanguage } : {}),
              }))
          );
          const now = new Date().toISOString();
          const note: LearningNote = {
            ...draft,
            id: randomBytes(12).toString("hex"),
            sourceSessionId: session.id,
            createdAt: now,
            updatedAt: now,
            pinned: session.pinned === true,
          };
          const previousSessions = this.sessions;
          const previousNotes = this.notes;
          const previousTurns = session.turns;
          const previousSummaryStatus = session.summaryStatus;
          const previousUpdatedAt = session.updatedAt;
          this.notes = [...this.notes, note];
          if (summarizableTurnCount === session.turns.length) {
            this.sessions = this.sessions.filter(
              (item) => item.id !== session.id
            );
          } else {
            session.turns = session.turns.slice(summarizableTurnCount);
            session.summaryStatus = "incomplete";
            session.updatedAt = now;
          }

          if (!(await this.persistSessions())) {
            this.sessions = previousSessions;
            this.notes = previousNotes;
            session.turns = previousTurns;
            session.summaryStatus = previousSummaryStatus;
            session.updatedAt = previousUpdatedAt;
            session.summaryStatus = "failed";
            await this.persistSessions();
            errors.push(
              `Catatan untuk "${session.title}" belum tersimpan; percakapan tetap dipertahankan.`
            );
            continue;
          }
          this.update();
        } catch (error) {
          session.summaryStatus = "failed";
          await this.persistSessions();
          const detail =
            error instanceof Error
              ? error.message
              : "Terjadi kesalahan yang tidak diketahui.";
          errors.push(`"${session.title}": ${detail}`);
        }
      }
    } catch (error) {
      const detail =
        error instanceof Error
          ? error.message
          : "Terjadi kesalahan yang tidak diketahui.";
      errors.push(detail);
    } finally {
      this.processingNotes = false;
      this.update();
    }

    if (errors.length > 0) {
      void vscode.window.showErrorMessage(
        `Sebagian catatan belajar belum berhasil dibuat. Percakapan sumber tetap tersimpan. ${errors[0]}`
      );
    }
  }

  private async showLearningNotes(initialQuery = ""): Promise<void> {
    const failedSessions = this.sessions.filter(
      (session) => session.summaryStatus === "failed"
    );
    if (failedSessions.length > 0) {
      for (const session of failedSessions) {
        session.summaryStatus = getSummarizableTurnCount(session.turns) > 0
          ? "pending"
          : "incomplete";
      }
      if (!(await this.persistSessions())) return;
    }
    if (this.sessions.some((session) => session.summaryStatus === "pending")) {
      void this.processPendingLearningNotes();
    }
    if (this.notes.length === 0) {
      const hasPending = this.sessions.some(
        (session) =>
          session.summaryStatus === "pending" ||
          session.summaryStatus === "failed"
      );
      void vscode.window.showInformationMessage(
        hasPending
          ? "Catatan belajar akan diproses. Percakapan sumber tetap tersimpan sampai catatan berhasil disimpan."
          : "Belum ada catatan belajar. Catatan dibuat saat sesi chat selesai."
      );
      return;
    }

    const quickPick = vscode.window.createQuickPick<LearningNotePick>();
    quickPick.title = "Catatan belajar";
    quickPick.placeholder = "Cari topik atau isi catatan...";
    quickPick.value = initialQuery;
    quickPick.ignoreFocusOut = true;
    quickPick.matchOnDescription = false;
    quickPick.matchOnDetail = false;
    quickPick.items = this.createLearningNoteItems(initialQuery);

    quickPick.onDidChangeValue((value) => {
      quickPick.items = this.createLearningNoteItems(value);
      quickPick.title =
        quickPick.items.length === 0 && value.trim()
          ? "Tidak ada catatan yang cocok"
          : "Catatan belajar";
    });
    quickPick.onDidAccept(() => {
      const selected = quickPick.selectedItems[0];
      quickPick.hide();
      if (selected) this.openLearningNote(selected.noteId);
    });
    quickPick.onDidTriggerItemButton(({ button, item }) => {
      const note = this.notes.find((candidate) => candidate.id === item.noteId);
      if (!note) return;
      if (button === pinNoteButton) {
        const previousPinned = note.pinned;
        const previousUpdatedAt = note.updatedAt;
        note.pinned = !note.pinned;
        note.updatedAt = new Date().toISOString();
        void this.persistSessions().then((saved) => {
          if (saved) {
            quickPick.items = this.createLearningNoteItems(quickPick.value);
          } else {
            note.pinned = previousPinned;
            note.updatedAt = previousUpdatedAt;
          }
        });
        return;
      }
      if (button === editNoteButton) {
        quickPick.hide();
        this.openLearningNote(note.id);
        return;
      }
      if (button === deleteNoteButton) {
        const searchQuery = quickPick.value;
        quickPick.hide();
        void this.deleteLearningNote(note.id)
          .then(() => this.showLearningNotes(searchQuery))
          .catch((error: unknown) => {
            const detail =
              error instanceof Error
                ? error.message
                : "Terjadi kesalahan yang tidak diketahui.";
            void vscode.window.showErrorMessage(
              `Gagal menghapus catatan belajar: ${detail}`
            );
          });
      }
    });
    quickPick.onDidHide(() => quickPick.dispose());
    quickPick.show();
  }

  private createLearningNoteItems(searchText: string): LearningNotePick[] {
    const query = searchText.trim().toLocaleLowerCase();
    return this.notes
      .filter(
        (note) =>
          !query ||
          `${note.topic}\n${note.content}`.toLocaleLowerCase().includes(query)
      )
      .sort(
        (left, right) =>
          Number(right.pinned) - Number(left.pinned) ||
          right.updatedAt.localeCompare(left.updatedAt)
      )
      .map((note) => ({
        noteId: note.id,
        label: note.topic,
        description: [
          note.pinned ? "Disematkan" : "",
          new Date(note.updatedAt).toLocaleString(),
        ]
          .filter(Boolean)
          .join(" · "),
        detail: note.content.slice(0, 300),
        buttons: [pinNoteButton, editNoteButton, deleteNoteButton],
      }));
  }

  private openLearningNote(noteId: string): void {
    const note = this.notes.find((item) => item.id === noteId);
    if (!note) return;
    const panel = vscode.window.createWebviewPanel(
      "codementor.learningNote",
      note.topic,
      vscode.ViewColumn.Active,
      { enableScripts: true }
    );
    panel.webview.html = renderLearningNoteEditor(note);
    panel.webview.onDidReceiveMessage((message: unknown) => {
      if (
        typeof message !== "object" ||
        message === null ||
        !("type" in message) ||
        typeof message.type !== "string"
      ) {
        return;
      }
      if (message.type === "cancelNote") {
        panel.dispose();
        return;
      }
      if (
        message.type !== "saveNote" ||
        !("topic" in message) ||
        typeof message.topic !== "string" ||
        !("content" in message) ||
        typeof message.content !== "string"
      ) {
        return;
      }
      const topic = message.topic.trim();
      const content = message.content.trim();
      if (!topic || topic.length > 100 || !content || content.length > 12_000) {
        void vscode.window.showWarningMessage(
          "Topik harus diisi (maksimal 100 karakter) dan isi catatan maksimal 12.000 karakter."
        );
        return;
      }

      const previousTopic = note.topic;
      const previousContent = note.content;
      const previousUpdatedAt = note.updatedAt;
      note.topic = topic;
      note.content = content;
      note.updatedAt = new Date().toISOString();
      void this.persistSessions().then((saved) => {
        if (saved) {
          panel.dispose();
          return;
        }
        note.topic = previousTopic;
        note.content = previousContent;
        note.updatedAt = previousUpdatedAt;
      });
    });
  }

  private async deleteLearningNote(noteId: string): Promise<void> {
    const note = this.notes.find((item) => item.id === noteId);
    if (!note) return;
    const confirmation = await vscode.window.showWarningMessage(
      `Hapus catatan "${note.topic}"? Tindakan ini tidak dapat dibatalkan.`,
      { modal: true },
      "Hapus"
    );
    if (confirmation !== "Hapus") return;

    const previousNotes = this.notes;
    this.notes = this.notes.filter((item) => item.id !== noteId);
    if (!(await this.persistSessions())) this.notes = previousNotes;
  }

  private async showChatHistory(initialQuery = ""): Promise<void> {
    if (this.loading || this.pendingSend) {
      void vscode.window.showWarningMessage(
        "Tunggu sampai pesan yang sedang diproses selesai sebelum membuka riwayat."
      );
      return;
    }

    if (!this.sessions.some((session) => session.turns.length > 0)) {
      void vscode.window.showInformationMessage(
        "Belum ada riwayat chat yang dapat dibuka."
      );
      return;
    }

    const quickPick = vscode.window.createQuickPick<ChatHistoryPick>();
    quickPick.title = "Riwayat chat Tanya Mentor";
    quickPick.placeholder = "Cari judul atau isi percakapan...";
    quickPick.value = initialQuery;
    quickPick.ignoreFocusOut = true;
    quickPick.matchOnDescription = false;
    quickPick.matchOnDetail = false;
    quickPick.items = this.createChatHistoryItems(initialQuery);

    quickPick.onDidChangeValue((value) => {
      quickPick.items = this.createChatHistoryItems(value);
      quickPick.title =
        quickPick.items.length === 0 && value.trim()
          ? "Tidak ada percakapan yang cocok"
          : "Riwayat chat Tanya Mentor";
    });
    quickPick.onDidAccept(() => {
      const selected = quickPick.selectedItems[0];
      quickPick.hide();
      if (!selected || this.loading || this.pendingSend) {
        if (selected) {
          void vscode.window.showWarningMessage(
            "Riwayat tidak dibuka karena ada pesan yang sedang diproses."
          );
        }
        return;
      }
      const previousActiveSessionId = this.activeSessionId;
      const previousAttachments = new Map(this.attachments);
      this.activeSessionId = selected.sessionId;
      this.attachments.clear();
      void this.persistSessions().then((saved) => {
        if (!saved) {
          this.activeSessionId = previousActiveSessionId;
          for (const [id, attachment] of previousAttachments) {
            this.attachments.set(id, attachment);
          }
          this.syncAttachments();
        }
        this.update();
      });
    });
    quickPick.onDidTriggerItemButton(({ button, item }) => {
      if (button === pinHistoryButton) {
        const session = this.sessions.find(
          (candidate) => candidate.id === item.sessionId
        );
        if (!session) return;
        const previousPinned = session.pinned;
        session.pinned = !session.pinned;
        void this.persistSessions().then((saved) => {
          if (!saved) session.pinned = previousPinned;
          quickPick.items = this.createChatHistoryItems(quickPick.value);
        });
        return;
      }
      if (button === deleteHistoryButton) {
        const searchQuery = quickPick.value;
        quickPick.hide();
        void this.deleteChatSession(item.sessionId)
          .then(() => this.showChatHistory(searchQuery))
          .catch((error: unknown) => {
            const detail =
              error instanceof Error
                ? error.message
                : "Terjadi kesalahan yang tidak diketahui.";
            void vscode.window.showErrorMessage(
              `Gagal menghapus percakapan: ${detail}`
            );
          });
      }
    });
    quickPick.onDidHide(() => quickPick.dispose());
    quickPick.show();
  }

  private createChatHistoryItems(searchText: string): ChatHistoryPick[] {
    const query = searchText.trim().toLocaleLowerCase();
    return this.sessions
      .filter(
        (session) =>
          session.turns.length > 0 &&
          (!query ||
            `${session.title}\n${session.turns
              .map(
                (turn) =>
                  `${turn.content}\n${turn.attachments?.join("\n") ?? ""}`
              )
              .join("\n")}`
              .toLocaleLowerCase()
              .includes(query))
      )
      .sort(
        (left, right) =>
          Number(right.pinned === true) - Number(left.pinned === true) ||
          right.updatedAt.localeCompare(left.updatedAt)
      )
      .map((session): ChatHistoryPick => {
        const lastUserMessage = [...session.turns]
          .reverse()
          .find((turn) => turn.role === "user")?.content;
        const date = new Date(session.updatedAt);
        const formattedDate = Number.isNaN(date.getTime())
          ? "Tanggal tidak tersedia"
          : date.toLocaleString();
        const description = [
          session.pinned ? "Disematkan" : "",
          formattedDate,
          session.id === this.activeSessionId ? "sedang dibuka" : "",
        ]
          .filter(Boolean)
          .join(" · ");
        return {
          sessionId: session.id,
          label: session.title,
          description,
          detail: lastUserMessage
            ? lastUserMessage.replace(/\s+/g, " ").slice(0, 100)
            : undefined,
          buttons: [pinHistoryButton, deleteHistoryButton],
        };
      });
  }

  private async deleteChatSession(sessionId: string): Promise<void> {
    const session = this.sessions.find((item) => item.id === sessionId);
    if (!session) return;

    const confirmation = await vscode.window.showWarningMessage(
      `Hapus percakapan "${session.title}"? Tindakan ini tidak dapat dibatalkan.`,
      { modal: true },
      "Hapus"
    );
    if (confirmation !== "Hapus") return;

    const previousSessions = this.sessions;
    const previousActiveSessionId = this.activeSessionId;
    const previousAttachments = new Map(this.attachments);
    this.sessions = this.sessions.filter((item) => item.id !== sessionId);
    if (this.activeSessionId === sessionId) {
      const newSession = createChatSession();
      this.sessions.push(newSession);
      this.activeSessionId = newSession.id;
      this.attachments.clear();
    }
    if (!(await this.persistSessions())) {
      this.sessions = previousSessions;
      this.activeSessionId = previousActiveSessionId;
      this.attachments.clear();
      for (const [id, attachment] of previousAttachments) {
        this.attachments.set(id, attachment);
      }
      this.syncAttachments();
    }
    this.update();
  }

  public async askAboutCode(
    code: string,
    language: string,
    initialQuestion = ""
  ): Promise<void> {
    if (!code.trim()) return;
    try {
      await ensureAiConfigured();
    } catch (error) {
      if (await handleMissingGeminiKeyError(error)) return;
      throw error;
    }
    await this.show();

    const question = await vscode.window.showInputBox({
      title: "Tanya tentang kode ini",
      prompt: `Apa yang ingin kamu pahami dari kode${language ? ` ${language}` : ""} ini?`,
      placeHolder: initialQuestion
        ? undefined
        : "Contoh: Jelaskan alur fungsi ini",
      value: initialQuestion,
      ignoreFocusOut: true,
    });
    if (!question?.trim()) return;

    await this.handleSend(question, code, language);
  }

  private async handleSend(
    text: string,
    codeContext?: string,
    codeLanguage?: string,
    fileAttachments: ChatAttachment[] = []
  ): Promise<void> {
    if ((!text.trim() && fileAttachments.length === 0) || this.loading) return;
    const message = text.trim() || "Tolong jelaskan file yang saya lampirkan.";

    const history: MentorTurn[] = this.turns.map(({ role, content }) => ({
      role,
      content,
    }));
    const session = this.getActiveSession();
    session.turns.push({
      role: "user",
      content: message,
      codeContext,
      codeLanguage,
      attachments: fileAttachments.map((attachment) => attachment.name),
    });
    if (session.title === "Chat baru") {
      session.title = createChatTitle(message);
    }
    session.updatedAt = new Date().toISOString();
    this.loading = true;
    this.update();
    await this.persistSessions();
    const assistantTurn: ChatTurn = {
      role: "assistant",
      content: "",
      streamed: true,
    };
    session.turns.push(assistantTurn);

    try {
      const result = await api.mentorChat(
        message,
        history,
        codeContext,
        codeLanguage,
        fileAttachments.map(({ name, content }) => ({ name, content })),
        (chunk) => {
          assistantTurn.content += chunk;
          this.notifyWebview({
            type: "streamChunk",
            text: chunk,
          });
        }
      );
      assistantTurn.content = result.reply;
    } catch (error) {
      const detail =
        error instanceof Error
          ? error.message
          : "Terjadi kesalahan yang tidak diketahui.";
      const errorMessage = `Gagal menghubungi mentor: ${detail}`;
      if (assistantTurn.content) {
        session.turns.push({ role: "assistant", content: errorMessage });
      } else {
        assistantTurn.content = errorMessage;
        assistantTurn.streamed = false;
      }
      void handleMissingGeminiKeyError(error);
    } finally {
      this.loading = false;
      session.turns = session.turns.slice(-maxStoredTurns);
      session.updatedAt = new Date().toISOString();
      await this.persistSessions();
      this.update();
    }
  }

  private async handleWebviewMessage(
    message: unknown,
    webview: vscode.Webview
  ): Promise<void> {
    if (
      typeof message !== "object" ||
      message === null ||
      !("type" in message) ||
      typeof message.type !== "string"
    ) {
      return;
    }

    if (message.type === "pickAttachments") {
      await this.pickAttachments();
      return;
    }

    if (message.type === "newChat") {
      await this.startNewChat();
      return;
    }

    if (message.type === "showHistory") {
      await this.showChatHistory();
      return;
    }

    if (message.type === "showLearningNotes") {
      await this.showLearningNotes();
      return;
    }

    if (message.type === "pasteFromClipboard") {
      const text = await vscode.env.clipboard.readText();
      await webview.postMessage({ type: "pasteText", text });
      return;
    }

    if (
      message.type === "removeAttachment" &&
      "id" in message &&
      typeof message.id === "string"
    ) {
      this.attachments.delete(message.id);
      this.syncAttachments();
      return;
    }

    if (
      message.type === "send" &&
      "text" in message &&
      typeof message.text === "string" &&
      "attachments" in message &&
      Array.isArray(message.attachments) &&
      message.attachments.every((id) => typeof id === "string")
    ) {
      await this.submitMessage(message.text, message.attachments);
      return;
    }

    if (
      message.type === "createQuiz" &&
      "question" in message &&
      typeof message.question === "string" &&
      "explanation" in message &&
      typeof message.explanation === "string"
    ) {
      await this.createComprehensionQuiz(message.question, message.explanation, webview);
      return;
    }
  }

  private async createComprehensionQuiz(
    question: string,
    explanation: string,
    webview: vscode.Webview
  ): Promise<void> {
    if (this.loading) return;
    
    const session = this.getActiveSession();
    const lastTurn = session.turns[session.turns.length - 1];
    if (!lastTurn || lastTurn.role !== "assistant" || lastTurn.quiz) return;

    this.loading = true;
    this.update();

    try {
      const quiz = await api.createComprehensionQuiz(question, explanation);
      lastTurn.quiz = quiz;
      session.updatedAt = new Date().toISOString();
      await this.persistSessions();
      
      // Notify webview that quiz was created
      webview.postMessage({ type: "quizCreated", quiz });
    } catch (error) {
      const detail =
        error instanceof Error
          ? error.message
          : "Terjadi kesalahan yang tidak diketahui.";
      void vscode.window.showErrorMessage(
        `Gagal membuat Quiz Pemahaman: ${detail}`
      );
    } finally {
      this.loading = false;
      this.update();
    }
  }

  private async pickAttachments(): Promise<void> {
    if (this.loading || this.pendingSend) return;
    const availableSlots = maxAttachments - this.attachments.size;
    if (availableSlots <= 0) {
      void vscode.window.showWarningMessage(
        `Maksimal ${maxAttachments} file dapat dilampirkan dalam satu pesan.`
      );
      return;
    }

    const selected = await vscode.window.showOpenDialog({
      canSelectFiles: true,
      canSelectFolders: false,
      canSelectMany: true,
      openLabel: "Lampirkan ke chat",
      title: `Pilih maksimal ${availableSlots} file teks (64 KB per file)`,
    });
    if (!selected?.length) return;
    if (selected.length > availableSlots) {
      void vscode.window.showWarningMessage(
        `Pilih maksimal ${availableSlots} file lagi. Batas totalnya ${maxAttachments} file.`
      );
      return;
    }

    const existingUris = new Set(
      [...this.attachments.values()]
        .map((attachment) => attachment.uri)
        .filter((uri): uri is string => Boolean(uri))
    );
    const newAttachments: ChatAttachment[] = [];
    const seenBatchUris = new Set<string>();
    let duplicateSkipped = 0;
    try {
      for (const uri of selected) {
        const uriKey = uri.toString();
        if (existingUris.has(uriKey) || seenBatchUris.has(uriKey)) {
          duplicateSkipped += 1;
          continue;
        }
        seenBatchUris.add(uriKey);

        const stat = await vscode.workspace.fs.stat(uri);
        if (stat.size > maxAttachmentBytes) {
          throw new Error(
            `${uri.path.split("/").pop() ?? "File"} melebihi batas 64 KB.`
          );
        }

        const bytes = await vscode.workspace.fs.readFile(uri);
        if (bytes.byteLength > maxAttachmentBytes) {
          throw new Error(
            `${uri.path.split("/").pop() ?? "File"} melebihi batas 64 KB.`
          );
        }
        if (bytes.includes(0)) {
          throw new Error(
            `${uri.path.split("/").pop() ?? "File"} bukan file teks yang didukung.`
          );
        }

        let content: string;
        try {
          content = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
        } catch {
          throw new Error(
            `${uri.path.split("/").pop() ?? "File"} bukan teks UTF-8 yang valid.`
          );
        }

        newAttachments.push({
          id: randomBytes(12).toString("hex"),
          name: uri.path.split("/").pop() ?? "file",
          content,
          size: bytes.byteLength,
          uri: uriKey,
        });
      }
    } catch (error) {
      const detail =
        error instanceof Error
          ? error.message
          : "Terjadi kesalahan yang tidak diketahui.";
      void vscode.window.showErrorMessage(
        `Tidak dapat melampirkan file: ${detail}`
      );
      return;
    }

    for (const attachment of newAttachments) {
      this.attachments.set(attachment.id, attachment);
    }
    this.syncAttachments();
    if (duplicateSkipped > 0) {
      void vscode.window.showInformationMessage(
        `${duplicateSkipped} file dilewati karena sudah terlampir.`
      );
    }
  }

  private async submitMessage(text: string, ids: string[]): Promise<void> {
    if (this.loading || this.pendingSend) return;

    const uniqueIds = [...new Set(ids)];
    if (uniqueIds.length !== ids.length || uniqueIds.length > maxAttachments) {
      void vscode.window.showWarningMessage("Daftar lampiran tidak valid.");
      return;
    }

    const files: ChatAttachment[] = [];
    for (const id of uniqueIds) {
      const attachment = this.attachments.get(id);
      if (!attachment) {
        void vscode.window.showWarningMessage(
          "Lampiran sudah tidak tersedia. Coba pilih file kembali."
        );
        return;
      }
      files.push(attachment);
    }

    if (!text.trim() && files.length === 0) return;

    try {
      await ensureAiConfigured();
    } catch (error) {
      if (await handleMissingGeminiKeyError(error)) {
        return;
      }
      throw error;
    }

    this.pendingSend = true;
    this.notifyWebview({ type: "sendState", pending: true });

    if (files.length > 0) {
      const names = files.map((file) => `• ${file.name}`).join("\n");
      const confirmation = await vscode.window.showWarningMessage(
        `Isi file berikut akan dikirim langsung ke Google Gemini bersama pesan ini. File tidak disimpan dalam riwayat chat.\n\n${names}`,
        { modal: true },
        "Kirim ke Gemini"
      );
      if (confirmation !== "Kirim ke Gemini") {
        this.pendingSend = false;
        this.notifyWebview({ type: "sendState", pending: false });
        return;
      }
    }

    for (const file of files) {
      this.attachments.delete(file.id);
    }
    this.pendingSend = false;
    this.notifyWebview({ type: "sendAccepted" });
    this.syncAttachments();
    await this.handleSend(text, undefined, undefined, files);
  }

  private syncAttachments(): void {
    this.notifyWebview({
      type: "attachmentsUpdated",
      attachments: [...this.attachments.values()].map(({ id, name, size }) => ({
        id,
        name,
        size,
      })),
    });
  }

  private notifyWebview(message: unknown): void {
    if (this.view) void this.view.webview.postMessage(message);
    if (this.fallbackPanel) {
      void this.fallbackPanel.webview.postMessage(message);
    }
  }

  private update(): void {
    if (this.view) {
      this.view.webview.html = this.render();
    }
    if (this.fallbackPanel) {
      this.fallbackPanel.webview.html = this.render();
    }
  }

  private render(): string {
    const nonce = randomBytes(16).toString("base64");
    const escapeHtml = (text: string) =>
      text
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");

    const formatSize = (bytes?: number) => {
      if (typeof bytes !== "number" || !Number.isFinite(bytes)) return "";
      if (bytes < 1024) return `${bytes} B`;
      const kb = bytes / 1024;
      return `${kb >= 10 ? Math.round(kb) : kb.toFixed(1)} KB`;
    };
    const fileChipIcon =
      '<svg class="file-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/></svg>';
    const removeChipIcon =
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>';

    const messagesHtml = this.turns
      .map((turn, index) => {
        const codeContext = turn.codeContext
          ? renderCodePanel(turn.codeContext, turn.codeLanguage)
          : "";
        const attachedFiles = turn.attachments?.length
          ? `<div class="message-attachments">${turn.attachments
              .map(
                (name) =>
                  `<span class="file-chip" title="${escapeHtml(name)}">${fileChipIcon}<span class="file-name">${escapeHtml(name)}</span></span>`
              )
              .join("")}</div>`
          : "";
        const isStreaming = turn.role === "assistant" && turn.streamed && this.loading;
        const contentHtml = isStreaming
          ? escapeHtml(turn.content)
          : renderMarkdown(
              turn.content,
              index === this.turns.length - 1 &&
                turn.role === "assistant" &&
                !turn.streamed
            );
        
        // Add quiz button for assistant messages that don't have a quiz yet and aren't errors
        const isLastAssistant = index === this.turns.length - 1 && turn.role === "assistant" && !turn.streamed;
        const isError = turn.content.startsWith("Gagal menghubungi mentor:");
        const quizButton = (isLastAssistant && !isError && !turn.quiz)
          ? `<button class="quiz-trigger" data-action="createQuiz" type="button">Buat Quiz Pemahaman</button>`
          : "";
        
        // Render quiz if present
        const quizHtml = turn.quiz
          ? `<div class="quiz-card">${renderComprehensionQuiz(turn.quiz)}</div>`
          : "";
        
        return `<div class="msg ${turn.role}"${isLastAssistant ? ' id="latest-assistant"' : ""}>
          <b>${turn.role === "user" ? "Kamu" : "Mentor"}</b>
          <div class="message-content${isStreaming ? " streaming-content" : ""}"${isStreaming ? ' data-streaming-reply="true"' : ""}>${contentHtml}</div>
          ${attachedFiles}
          ${codeContext}
          ${quizButton}
          ${quizHtml}
        </div>`;
      })
      .join("");
    const pendingAttachmentsHtml = [...this.attachments.values()]
      .map(
        ({ id, name, size }) => {
          const sizeLabel = formatSize(size);
          return `<span class="file-chip attachment-chip" data-id="${escapeHtml(
            id
          )}" title="${escapeHtml(name)}">${fileChipIcon}<span class="file-name">${escapeHtml(
            name
          )}</span>${sizeLabel ? `<span class="file-size">${escapeHtml(sizeLabel)}</span>` : ""}<button class="remove-attachment" type="button" data-remove-attachment="${escapeHtml(
            id
          )}" aria-label="Lepas ${escapeHtml(name)}">${removeChipIcon}</button></span>`;
        }
      )
      .join("");
    const emptyStateHtml =
      this.turns.length === 0
        ? `<div class="empty-state">
            <div class="eyebrow">Ruang diskusi</div>
            <h1>Apa yang sedang kamu pelajari?</h1>
            <p>Tanyakan tentang konsep, error, atau keputusan desain. Mentor akan membantu mengurai masalahnya.</p>
            <div class="quick-prompts" role="group" aria-label="Pertanyaan cepat">
              <button class="quick-prompt" type="button" data-prompt="Jelaskan konsep closure di JavaScript">Closure di JavaScript</button>
              <button class="quick-prompt" type="button" data-prompt="Bagaimana cara menangani error async/await?">Error handling async/await</button>
              <button class="quick-prompt" type="button" data-prompt="Apa perbedaan interface dan type di TypeScript?">Interface vs Type TypeScript</button>
            </div>
          </div>`
        : "";
    const loadingHtml = this.loading
      ? `<div class="loading" role="status" aria-live="polite">
          <span>Mentor sedang menyusun jawaban</span>
          <span class="thinking-dots" aria-hidden="true"><i></i><i></i><i></i></span>
        </div>`
      : "";

    return /* html */ `<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';" />
  <style>
    :root {
      --cm-lime: #84cc16;
      --cm-lime-strong: #4d7c0f;
      --cm-button-bg: #a3e635;
      --cm-button-fg: #1a2e05;
      --cm-text: var(--vscode-foreground);
      --cm-muted: var(--vscode-descriptionForeground);
      --cm-line: var(--vscode-widget-border, var(--vscode-panel-border));
      --cm-correct: var(--vscode-testing-iconPassed, #84cc16);
      --cm-incorrect: var(--vscode-errorForeground, #f87171);
    }
    body {
      font-family: var(--vscode-font-family);
      color: var(--cm-text);
      background: var(--vscode-editor-background);
      display: flex;
      flex-direction: column;
      height: 100vh;
      margin: 0;
      padding: 0.75rem;
      box-sizing: border-box;
    }
    #messages { flex: 1; overflow-y: auto; margin: 0 auto 0.75rem; width: 100%; max-width: 760px; position: relative; }
    .empty-state { margin: 8vh auto 0; max-width: 520px; padding: 20px 10px; }
    .eyebrow { color: var(--cm-lime); font-size: 10px; font-weight: 700; letter-spacing: 0.14em; text-transform: uppercase; }
    .empty-state h1 { margin: 10px 0 8px; font: 500 27px/1.2 Georgia, "Times New Roman", serif; letter-spacing: -0.03em; }
    .empty-state p { max-width: 440px; color: var(--cm-muted); line-height: 1.55; }
    .quick-prompts { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 16px; }
    .quick-prompt {
      padding: 8px 12px;
      color: var(--cm-text);
      background: var(--vscode-input-background);
      border: 1px solid var(--cm-line);
      border-radius: 6px;
      font: inherit;
      font-size: 12px;
      cursor: pointer;
      transition: border-color 120ms ease, background 120ms ease;
    }
    .quick-prompt:hover { border-color: var(--cm-lime); background: color-mix(in srgb, var(--cm-lime) 8%, var(--vscode-input-background)); }
    .quick-prompt:focus-visible { outline: 1px solid var(--cm-lime); outline-offset: 2px; }
    .msg { margin: 0 0 0.8rem; padding: 11px 13px; border: 1px solid var(--cm-line); border-left: 3px solid var(--cm-lime-strong); border-radius: 6px; }
    .msg.user { border-left-color: var(--cm-lime); }
    .msg b { display: block; margin-bottom: 4px; font-size: 11px; }
    .msg.user b { color: var(--cm-lime); }
    .msg.assistant b { color: var(--cm-lime); }
    .message-attachments { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
    .file-chip {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      max-width: 100%;
      padding: 4px 8px;
      color: var(--vscode-foreground);
      background: var(--vscode-editor-background);
      border: 1px solid var(--cm-line);
      border-radius: 6px;
      font-size: 11px;
      line-height: 1.3;
      transition: border-color 140ms ease, background 140ms ease;
    }
    .file-icon {
      width: 13px;
      height: 13px;
      flex: 0 0 auto;
      fill: none;
      stroke: var(--cm-lime);
      stroke-width: 1.8;
      stroke-linecap: round;
      stroke-linejoin: round;
    }
    .file-name {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      max-width: 170px;
      font-weight: 500;
    }
    .file-size {
      color: var(--cm-muted);
      font-size: 10px;
      font-variant-numeric: tabular-nums;
      flex: 0 0 auto;
    }
    .message-content { line-height: 1.55; overflow-wrap: anywhere; }
    .streaming-content { white-space: pre-wrap; }
    .message-content p { margin: 0.3rem 0 0.7rem; }
    .message-content p:last-child { margin-bottom: 0; }
    .message-content code:not(.code-panel code) {
      padding: 1px 4px;
      border-radius: 3px;
      background: var(--vscode-textCodeBlock-background);
      font-family: var(--vscode-editor-font-family);
    }
    ${codePanelStyles}
    ${sentenceRevealStyles}
    .loading {
      display: flex;
      align-items: center;
      gap: 8px;
      width: fit-content;
      margin: 0 0 0.75rem 3px;
      padding: 8px 11px;
      color: var(--cm-muted);
      border: 1px solid var(--cm-line);
      border-radius: 10px;
      font-size: 12px;
    }
    .thinking-dots { display: inline-flex; align-items: center; gap: 3px; }
    .thinking-dots i {
      width: 5px;
      height: 5px;
      border-radius: 50%;
      background: var(--cm-lime);
      opacity: 0.4;
      animation: cm-thinking-pulse 1.25s ease-in-out infinite;
    }
    .thinking-dots i:nth-child(2) { animation-delay: 160ms; }
    .thinking-dots i:nth-child(3) { animation-delay: 320ms; }
    @keyframes cm-thinking-pulse {
      0%, 60%, 100% { opacity: 0.35; transform: scale(0.8); }
      30% { opacity: 1; transform: scale(1.15); }
    }
    @media (prefers-reduced-motion: reduce) {
      .thinking-dots i { animation: none; opacity: 0.75; }
    }
    #chatToolbar {
      display: flex;
      justify-content: flex-end;
      gap: 5px;
      width: 100%;
      max-width: 760px;
      margin: 0 auto 6px;
    }
    .icon-button {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 30px;
      height: 30px;
      padding: 0;
      color: var(--vscode-foreground);
      background: transparent;
      border: 1px solid transparent;
      border-radius: 4px;
      cursor: pointer;
    }
    .icon-button:hover:not(:disabled) {
      background: var(--vscode-toolbar-hoverBackground);
      border-color: var(--cm-line);
    }
    .icon-button svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.7; stroke-linecap: round; stroke-linejoin: round; }
    #composer { width: 100%; max-width: 760px; margin: 0 auto; }
    .composer-box {
      display: flex;
      flex-direction: column;
      background: var(--vscode-input-background);
      border: 1px solid var(--vscode-input-border, var(--cm-line));
      border-radius: 10px;
      transition: border-color 150ms ease, box-shadow 150ms ease;
    }
    .composer-box:focus-within {
      border-color: var(--cm-lime);
      box-shadow: 0 0 0 1px rgba(132, 204, 22, 0.25);
    }
    .composer-box.is-disabled { opacity: 0.72; }
    #attachmentList {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      padding: 8px 10px 6px;
      border-bottom: 1px solid var(--cm-line);
    }
    #attachmentList:empty { display: none; }
    .attachment-chip {
      padding: 4px 6px 4px 8px;
      background: var(--vscode-sideBar-background, var(--vscode-editor-background));
    }
    .attachment-chip:hover { border-color: var(--cm-lime); }
    #input {
      width: 100%;
      box-sizing: border-box;
      min-height: 40px;
      max-height: 180px;
      resize: none;
      overflow-y: hidden;
      background: transparent;
      color: var(--vscode-input-foreground);
      border: 0;
      outline: none;
      padding: 10px 12px 6px;
      font: inherit;
      font-size: 13px;
      line-height: 1.48;
    }
    #input::placeholder { color: var(--vscode-input-placeholderForeground, var(--cm-muted)); }
    #composerFooter {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 4px 8px 8px;
    }
    .composer-left, .composer-right {
      display: flex;
      align-items: center;
      gap: 8px;
      min-width: 0;
    }
    .attachment-add {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      height: 30px;
      padding: 0 10px;
      box-sizing: border-box;
      color: var(--vscode-foreground);
      background: transparent;
      border: 1px solid var(--cm-line);
      border-radius: 7px;
      font: inherit;
      font-size: 12px;
      font-weight: 500;
      cursor: pointer;
      transition: border-color 140ms ease, background 140ms ease, color 140ms ease;
    }
    .attachment-add svg {
      width: 14px;
      height: 14px;
      flex: 0 0 auto;
      fill: none;
      stroke: currentColor;
      stroke-width: 1.8;
      stroke-linecap: round;
      stroke-linejoin: round;
    }
    .attachment-add:hover:not(:disabled) {
      border-color: var(--cm-lime);
      background: var(--vscode-toolbar-hoverBackground, rgba(132, 204, 22, 0.08));
    }
    .attachment-count {
      padding: 1px 6px;
      border-radius: 999px;
      background: rgba(132, 204, 22, 0.16);
      color: var(--cm-lime);
      font-size: 10px;
      font-weight: 700;
      font-variant-numeric: tabular-nums;
      line-height: 1.35;
    }
    .attachment-count[hidden] { display: none; }
    .composer-hint {
      color: var(--cm-muted);
      font-size: 11px;
      white-space: nowrap;
      user-select: none;
    }
    .char-counter {
      color: var(--cm-muted);
      font-size: 10px;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
    .char-counter.is-limit {
      color: var(--vscode-errorForeground, #f87171);
      font-weight: 600;
    }
    .char-counter[hidden] { display: none; }
    .send-button {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      box-sizing: border-box;
      height: 30px;
      padding: 0 12px;
      background: var(--cm-button-bg);
      color: var(--cm-button-fg);
      border: 1px solid transparent;
      border-radius: 7px;
      font: inherit;
      font-size: 12px;
      font-weight: 650;
      cursor: pointer;
      transition: filter 140ms ease, transform 100ms ease, opacity 140ms ease;
    }
    .send-button svg {
      width: 14px;
      height: 14px;
      flex: 0 0 auto;
      fill: none;
      stroke: currentColor;
      stroke-width: 2.1;
      stroke-linecap: round;
      stroke-linejoin: round;
    }
    .send-button:hover:not(:disabled) { filter: brightness(1.08); }
    .send-button:active:not(:disabled) { transform: scale(0.97); }
    .send-button:disabled {
      opacity: 0.4;
      cursor: default;
      filter: none;
      transform: none;
    }
    .remove-attachment {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 18px;
      height: 18px;
      padding: 0;
      color: var(--vscode-descriptionForeground);
      background: transparent;
      border: 0;
      border-radius: 50%;
      cursor: pointer;
      transition: background 120ms ease, color 120ms ease;
    }
    .remove-attachment svg {
      width: 11px;
      height: 11px;
      fill: none;
      stroke: currentColor;
      stroke-width: 2.2;
      stroke-linecap: round;
      stroke-linejoin: round;
    }
    .remove-attachment:hover {
      background: rgba(239, 68, 68, 0.16);
      color: var(--vscode-errorForeground, #f87171);
    }
    .attachment-note {
      margin: 6px 2px 0;
      color: var(--cm-muted);
      font-size: 11px;
      line-height: 1.4;
    }
    button:disabled, #input:disabled { cursor: default; }
    .attachment-add:disabled { opacity: 0.45; }
    @media (max-width: 390px) {
      .composer-hint { display: none; }
    }
    @media (max-width: 280px) {
      .attachment-label { display: none; }
      .attachment-add { padding: 0 8px; }
      .send-label { display: none; }
      .send-button { padding: 0 9px; }
    }
    @media (prefers-reduced-motion: reduce) {
      .composer-box, .file-chip, .attachment-add, .send-button, .remove-attachment, .quick-prompt { transition: none; }
    }
    .quiz-trigger {
      margin-top: 12px;
      padding: 8px 14px;
      color: var(--cm-button-fg);
      background: var(--cm-button-bg);
      border: 1px solid transparent;
      border-radius: 6px;
      font: inherit;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      transition: filter 120ms ease, transform 100ms ease;
    }
    .quiz-trigger:hover { filter: brightness(1.08); }
    .quiz-trigger:active { transform: scale(0.97); }
    .quiz-trigger:focus-visible { outline: 1px solid var(--cm-lime); outline-offset: 2px; }
    .quiz-card {
      margin-top: 12px;
      padding: 12px;
      border: 1px solid var(--cm-line);
      border-left: 3px solid var(--cm-lime);
      border-radius: 6px;
      background: color-mix(in srgb, var(--vscode-sideBar-background) 60%, transparent);
    }
    .quiz-card .comprehension-quiz { border-left: none; margin: 0; padding: 0; background: transparent; }
    .quiz-card .quiz-question { font-size: 13px; margin-bottom: 10px; }
    .quiz-card .quiz-option {
      font-size: 13px;
      padding: 10px 12px;
      border-radius: 4px;
      margin: 6px 0;
    }
    .quiz-card .quiz-option.is-correct {
      border-color: var(--cm-correct);
      background: color-mix(in srgb, var(--cm-correct) 12%, var(--vscode-input-background));
    }
    .quiz-card .quiz-option.is-incorrect {
      border-color: var(--cm-incorrect);
      background: color-mix(in srgb, var(--cm-incorrect) 12%, var(--vscode-input-background));
    }
    .quiz-card .quiz-feedback {
      margin-top: 10px;
      padding: 8px 10px;
      border-radius: 4px;
      font-size: 12px;
      line-height: 1.5;
    }
    .quiz-card .quiz-feedback.is-correct {
      color: var(--cm-correct);
      background: color-mix(in srgb, var(--cm-correct) 10%, transparent);
    }
    .quiz-card .quiz-feedback.is-incorrect {
      color: var(--cm-incorrect);
      background: color-mix(in srgb, var(--cm-incorrect) 10%, transparent);
    }
    .scroll-to-bottom {
      position: fixed;
      bottom: 90px;
      right: 20px;
      width: 36px;
      height: 36px;
      border-radius: 50%;
      background: var(--cm-button-bg);
      color: var(--cm-button-fg);
      border: 1px solid transparent;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      box-shadow: 0 2px 8px rgba(0,0,0,0.15);
      opacity: 0;
      visibility: hidden;
      transform: translateY(10px);
      transition: opacity 200ms ease, visibility 200ms ease, transform 200ms ease, filter 120ms ease;
      z-index: 10;
    }
    .scroll-to-bottom.visible {
      opacity: 1;
      visibility: visible;
      transform: translateY(0);
    }
    .scroll-to-bottom:hover { filter: brightness(1.08); }
    .scroll-to-bottom:active { transform: scale(0.95); }
    .scroll-to-bottom:focus-visible { outline: 1px solid var(--cm-lime); outline-offset: 2px; }
    .scroll-to-bottom svg { width: 18px; height: 18px; stroke: currentColor; stroke-width: 2.5; fill: none; }
    @media (prefers-reduced-motion: reduce) {
      .scroll-to-bottom { transition: none; }
    }
  </style>
</head>
<body>
  <div id="chatToolbar" aria-label="Aksi chat">
    <button id="learningNotes" class="icon-button" type="button" aria-label="Catatan belajar" title="Catatan belajar">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4.5A2.5 2.5 0 0 1 7.5 2H20v17H7.5A2.5 2.5 0 0 0 5 21.5z"></path><path d="M5 4.5v17"></path><path d="M9 7h7M9 11h7"></path></svg>
    </button>
    <button id="chatHistory" class="icon-button" type="button" aria-label="Riwayat chat" title="Riwayat chat" ${this.loading || this.pendingSend ? "disabled" : ""}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12a9 9 0 1 0 2.64-6.36L3 8"></path><path d="M3 3v5h5"></path><path d="M12 7v5l3 2"></path></svg>
    </button>
    <button id="newChat" class="icon-button" type="button" aria-label="Chat baru" title="Chat baru" ${this.loading || this.pendingSend ? "disabled" : ""}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14"></path><path d="M5 12h14"></path></svg>
    </button>
  </div>
  <div id="messages">${emptyStateHtml}${messagesHtml}${loadingHtml}</div>
  <div id="composer">
    <div id="composerBox" class="composer-box${this.loading || this.pendingSend ? " is-disabled" : ""}">
      <div id="attachmentList" aria-live="polite">${pendingAttachmentsHtml}</div>
      <textarea id="input" rows="1" maxlength="${maxMessageChars}" aria-label="Pesan untuk mentor" placeholder="Tanyakan ke Mentor..." ${this.loading || this.pendingSend ? "disabled" : ""}></textarea>
      <div id="composerFooter">
        <div class="composer-left">
          <button id="addAttachment" class="attachment-add" type="button" aria-label="Lampirkan file" title="${this.attachments.size >= maxAttachments ? "Maksimal 3 file sudah terlampir" : "Lampirkan file (maks. 3 file teks)"}" ${this.loading || this.pendingSend || this.attachments.size >= maxAttachments ? "disabled" : ""}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"/></svg>
            <span class="attachment-label">Lampirkan</span>
            <span id="attachmentCount" class="attachment-count"${this.attachments.size === 0 ? " hidden" : ""}>${this.attachments.size}/${maxAttachments}</span>
          </button>
        </div>
        <div class="composer-right">
          <span id="charCounter" class="char-counter" hidden>0/${maxMessageChars}</span>
          <span class="composer-hint" aria-hidden="true">Enter kirim · Shift+Enter baris baru</span>
          <button id="sendBtn" class="send-button" type="button" aria-label="Kirim pesan" ${this.loading || this.pendingSend || this.attachments.size === 0 ? "disabled" : ""}>
            <span class="send-label">Kirim</span>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14"/><path d="m13 5 7 7-7 7"/></svg>
          </button>
        </div>
      </div>
    </div>
    <p class="attachment-note">Maksimal 3 file teks, 64 KB per file. Isi file dikirim ke Gemini hanya setelah konfirmasi.</p>
  </div>
  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    ${codePanelScript}
    const maxAttachments = ${maxAttachments};
    const maxMessageChars = ${maxMessageChars};
    const composerBox = document.getElementById('composerBox');
    const input = document.getElementById('input');
    const charCounter = document.getElementById('charCounter');
    const sendBtn = document.getElementById('sendBtn');
    const addAttachment = document.getElementById('addAttachment');
    const attachmentCount = document.getElementById('attachmentCount');
    const newChat = document.getElementById('newChat');
    const chatHistory = document.getElementById('chatHistory');
    const learningNotes = document.getElementById('learningNotes');
    const attachmentList = document.getElementById('attachmentList');
    const messages = document.getElementById('messages');
    let isComposerLocked = ${this.loading || this.pendingSend ? "true" : "false"};
    ${sentenceRevealScript}

    // Scroll-to-bottom button
    const scrollToBottomBtn = document.createElement('button');
    scrollToBottomBtn.className = 'scroll-to-bottom';
    scrollToBottomBtn.setAttribute('aria-label', 'Gulir ke bawah');
    scrollToBottomBtn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14"/><path d="m19 12-7 7-7-7"/></svg>';
    document.body.appendChild(scrollToBottomBtn);

    let lastScrollTop = messages.scrollTop;
    let isUserScrolling = false;
    let scrollTimeout;

    function autoResizeInput() {
      input.style.height = 'auto';
      const nextHeight = Math.min(input.scrollHeight, 180);
      input.style.height = nextHeight + 'px';
      input.style.overflowY = input.scrollHeight > 180 ? 'auto' : 'hidden';
    }

    function updateComposerState() {
      const attachmentTotal = attachmentList.querySelectorAll('.attachment-chip').length;
      const len = input.value.length;
      const hasContent = input.value.trim().length > 0 || attachmentTotal > 0;
      input.disabled = isComposerLocked;
      composerBox.classList.toggle('is-disabled', isComposerLocked);
      sendBtn.disabled = isComposerLocked || !hasContent;
      addAttachment.disabled = isComposerLocked || attachmentTotal >= maxAttachments;
      addAttachment.title = attachmentTotal >= maxAttachments
        ? 'Maksimal ' + maxAttachments + ' file sudah terlampir'
        : 'Lampirkan file (maks. ' + maxAttachments + ' file teks)';
      attachmentCount.textContent = attachmentTotal + '/' + maxAttachments;
      attachmentCount.hidden = attachmentTotal === 0;
      charCounter.textContent = len + '/' + maxMessageChars;
      charCounter.hidden = len < maxMessageChars - 800;
      charCounter.classList.toggle('is-limit', len >= maxMessageChars);
      newChat.disabled = isComposerLocked;
      chatHistory.disabled = isComposerLocked;
    }

    function formatAttachmentSize(bytes) {
      if (typeof bytes !== 'number' || !Number.isFinite(bytes)) return '';
      if (bytes < 1024) return bytes + ' B';
      const kb = bytes / 1024;
      return (kb >= 10 ? Math.round(kb) : kb.toFixed(1)) + ' KB';
    }

    function createSvgIcon(className, pathData) {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('aria-hidden', 'true');
      if (className) svg.setAttribute('class', className);
      pathData.forEach((d) => {
        const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        path.setAttribute('d', d);
        svg.append(path);
      });
      return svg;
    }

    function scrollToLatestAssistant() {
      const latestAssistant = document.getElementById('latest-assistant');
      if (latestAssistant) {
        const targetY = Math.max(0, latestAssistant.offsetTop - 12);
        messages.scrollTop = targetY;
      }
    }

    function scrollToBottom() {
      messages.scrollTop = messages.scrollHeight;
    }

    function updateScrollToBottomVisibility() {
      const threshold = messages.scrollHeight - messages.clientHeight - 50;
      scrollToBottomBtn.classList.toggle('visible', messages.scrollTop < threshold);
    }

    function send() {
      if (isComposerLocked) return;
      const text = input.value;
      const attachments = Array.from(
        attachmentList.querySelectorAll('.attachment-chip')
      ).map((chip) => chip.dataset.id);
      if (!text.trim() && attachments.length === 0) return;
      vscode.postMessage({ type: 'send', text, attachments });
    }

    function pasteFromClipboard() {
      vscode.postMessage({ type: 'pasteFromClipboard' });
    }

    function insertText(text) {
      const start = input.selectionStart ?? input.value.length;
      const end = input.selectionEnd ?? start;
      input.setRangeText(text, start, end, 'end');
      input.focus();
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }

    autoResizeInput();
    updateComposerState();

    // Initial scroll position - if loading, scroll to bottom to show thinking indicator
    if (${this.loading ? "true" : "false"}) {
      messages.scrollTop = messages.scrollHeight;
    } else {
      scrollToLatestAssistant();
    }

    input.addEventListener('input', () => {
      autoResizeInput();
      updateComposerState();
    });
    sendBtn.addEventListener('click', send);
    addAttachment.addEventListener('click', () => {
      vscode.postMessage({ type: 'pickAttachments' });
    });
    newChat.addEventListener('click', () => {
      vscode.postMessage({ type: 'newChat' });
    });
    chatHistory.addEventListener('click', () => {
      vscode.postMessage({ type: 'showHistory' });
    });
    learningNotes.addEventListener('click', () => {
      vscode.postMessage({ type: 'showLearningNotes' });
    });
    attachmentList.addEventListener('click', (event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const button = target.closest('[data-remove-attachment]');
      if (!button) return;
      vscode.postMessage({
        type: 'removeAttachment',
        id: button.getAttribute('data-remove-attachment')
      });
    });

    // Quick prompt buttons
    document.querySelectorAll('.quick-prompt').forEach((btn) => {
      btn.addEventListener('click', () => {
        const prompt = btn.getAttribute('data-prompt');
        if (prompt) {
          input.value = prompt;
          input.dispatchEvent(new Event('input', { bubbles: true }));
          input.focus();
        }
      });
    });

    // Quiz trigger buttons
    document.querySelectorAll('.quiz-trigger').forEach((btn) => {
      btn.addEventListener('click', () => {
        const assistantMsg = btn.closest('.msg.assistant');
        if (!assistantMsg) return;
        const content = assistantMsg.querySelector('.message-content');
        if (!content) return;
        const explanation = content.textContent || content.innerText || '';
        const userMsg = assistantMsg.previousElementSibling;
        const question = userMsg && userMsg.classList.contains('user')
          ? userMsg.querySelector('.message-content')?.textContent || ''
          : '';
        btn.disabled = true;
        btn.textContent = 'Membuat kuis...';
        vscode.postMessage({ type: 'createQuiz', question, explanation });
      });
    });

    // Interactive comprehension quiz answer handling
    document.querySelectorAll('.quiz-options').forEach((group) => {
      const buttons = Array.from(group.querySelectorAll('.quiz-option'));
      buttons.forEach((button) => {
        button.addEventListener('click', () => {
          const correctIndex = Number(group.dataset.correctIndex);
          const selectedIndex = Number(button.dataset.index);
          const correctButton = buttons[correctIndex];
          const feedback = group.parentElement?.querySelector('.quiz-feedback');
          if (!(feedback instanceof HTMLElement) || !correctButton) return;

          buttons.forEach((option, index) => {
            option.disabled = true;
            if (index === correctIndex) option.classList.add('is-correct');
          });
          const isRight = selectedIndex === correctIndex;
          button.classList.add(isRight ? 'is-correct' : 'is-incorrect');
          feedback.textContent = isRight
            ? '✓ Tepat. ' + (group.dataset.explanation || '')
            : '✕ Belum tepat. Jawaban yang benar: ' +
              (correctButton.textContent || '') +
              '. ' +
              (group.dataset.explanation || '');
          feedback.classList.add(isRight ? 'is-correct' : 'is-incorrect');
          feedback.hidden = false;
        });
      });
    });

    // Scroll-to-bottom button
    scrollToBottomBtn.addEventListener('click', scrollToBottom);

    // Scroll handling for scroll-to-bottom visibility
    messages.addEventListener('scroll', () => {
      if (isUserScrolling) {
        clearTimeout(scrollTimeout);
        scrollTimeout = window.setTimeout(() => {
          isUserScrolling = false;
        }, 150);
      }
      updateScrollToBottomVisibility();
    }, { passive: true });

    // Detect user scrolling vs programmatic
    let scrollStartY = 0;
    messages.addEventListener('wheel', (e) => {
      if (e.deltaY !== 0) {
        isUserScrolling = true;
        scrollStartY = messages.scrollTop;
      }
    }, { passive: true });

    window.addEventListener('message', (event) => {
      const message = event.data;
      if (!message || typeof message !== 'object') return;
      if (message.type === 'attachmentsUpdated' && Array.isArray(message.attachments)) {
        attachmentList.replaceChildren();
        message.attachments.forEach((attachment) => {
          if (!attachment || typeof attachment.id !== 'string' || typeof attachment.name !== 'string') return;
          const chip = document.createElement('span');
          chip.className = 'file-chip attachment-chip';
          chip.dataset.id = attachment.id;
          chip.title = attachment.name;
          const icon = createSvgIcon('file-icon', ['M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z', 'M14 2v6h6']);
          const name = document.createElement('span');
          name.className = 'file-name';
          name.textContent = attachment.name;
          chip.append(icon, name);
          const sizeLabel = formatAttachmentSize(attachment.size);
          if (sizeLabel) {
            const size = document.createElement('span');
            size.className = 'file-size';
            size.textContent = sizeLabel;
            chip.append(size);
          }
          const remove = document.createElement('button');
          remove.className = 'remove-attachment';
          remove.type = 'button';
          remove.dataset.removeAttachment = attachment.id;
          remove.setAttribute('aria-label', 'Lepas ' + attachment.name);
          remove.append(createSvgIcon('', ['M18 6 6 18', 'm6 6 12 12']));
          chip.append(remove);
          attachmentList.append(chip);
        });
        updateComposerState();
      } else if (message.type === 'sendState') {
        isComposerLocked = message.pending === true;
        updateComposerState();
      } else if (message.type === 'sendAccepted') {
        input.value = '';
        autoResizeInput();
        updateComposerState();
      } else if (message.type === 'streamChunk' && typeof message.text === 'string') {
        let reply = messages.querySelector('[data-streaming-reply]');
        if (!reply) {
          const bubble = document.createElement('div');
          bubble.className = 'msg assistant';
          const label = document.createElement('b');
          label.textContent = 'Mentor';
          reply = document.createElement('div');
          reply.className = 'message-content streaming-content';
          reply.setAttribute('data-streaming-reply', 'true');
          bubble.append(label, reply);
          const loading = messages.querySelector('.loading');
          messages.insertBefore(bubble, loading);
          
          // Scroll to top of new assistant bubble on first chunk
          const targetY = Math.max(0, bubble.offsetTop - 12);
          messages.scrollTop = targetY;
        }
        reply.append(document.createTextNode(message.text));
        // Don't auto-scroll during streaming - let user read from top
      } else if (message.type === 'pasteText' && typeof message.text === 'string') {
        insertText(message.text);
      } else if (message.type === 'quizCreated' && message.quiz) {
        // Re-render will happen via extension host update()
        // But we can also update the DOM directly for immediate feedback
        const btn = document.querySelector('.quiz-trigger');
        if (btn) {
          btn.remove();
        }
      }
    });

    input.addEventListener('keydown', (e) => {
      // IME guard - don't intercept during composition
      if (e.isComposing) return;
      
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v') {
        e.preventDefault();
        pasteFromClipboard();
        return;
      }
      // Ctrl/Cmd+Enter to send
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        send();
        return;
      }
      // Enter to send (without shift)
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        send();
      }
      // Escape to clear input or close
      if (e.key === 'Escape') {
        if (input.value.trim()) {
          input.value = '';
          autoResizeInput();
          updateComposerState();
        }
      }
    });
    input.addEventListener('paste', (e) => {
      e.preventDefault();
      const text = e.clipboardData?.getData('text/plain');
      if (text) {
        insertText(text);
      } else {
        pasteFromClipboard();
      }
    });
  </script>
</body>
</html>`;
  }
}

function isChatTurn(value: unknown): value is ChatTurn {
  if (typeof value !== "object" || value === null) return false;
  if (!("role" in value) || !("content" in value)) return false;
  return (
    (value.role === "user" || value.role === "assistant") &&
    typeof value.content === "string" &&
    value.content.length <= 100_000 &&
    (!("codeContext" in value) || typeof value.codeContext === "string") &&
    (!("codeLanguage" in value) || typeof value.codeLanguage === "string") &&
    (!("streamed" in value) || typeof value.streamed === "boolean") &&
    (!("attachments" in value) ||
      (Array.isArray(value.attachments) &&
        value.attachments.every((name) => typeof name === "string"))) &&
    (!("quiz" in value) || value.quiz === undefined || isComprehensionQuiz(value.quiz))
  );
}

function isChatSession(value: unknown): value is ChatSession {
  if (typeof value !== "object" || value === null) return false;
  if (
    !("id" in value) ||
    !("title" in value) ||
    !("createdAt" in value) ||
    !("updatedAt" in value) ||
    !("turns" in value)
  ) {
    return false;
  }
  return (
    typeof value.id === "string" &&
    value.id.length > 0 &&
    typeof value.title === "string" &&
    typeof value.createdAt === "string" &&
    typeof value.updatedAt === "string" &&
    (!("pinned" in value) || typeof value.pinned === "boolean") &&
    (!("summaryStatus" in value) ||
      value.summaryStatus === "pending" ||
      value.summaryStatus === "processing" ||
      value.summaryStatus === "failed" ||
      value.summaryStatus === "incomplete") &&
    Array.isArray(value.turns) &&
    value.turns.length <= maxStoredTurns &&
    value.turns.every(isChatTurn)
  );
}

function isLearningNote(value: unknown): value is LearningNote {
  if (typeof value !== "object" || value === null) return false;
  if (
    !("id" in value) ||
    !("topic" in value) ||
    !("content" in value) ||
    !("sourceSessionId" in value) ||
    !("createdAt" in value) ||
    !("updatedAt" in value) ||
    !("pinned" in value)
  ) {
    return false;
  }
  return (
    typeof value.id === "string" &&
    typeof value.topic === "string" &&
    typeof value.content === "string" &&
    typeof value.sourceSessionId === "string" &&
    typeof value.createdAt === "string" &&
    typeof value.updatedAt === "string" &&
    typeof value.pinned === "boolean"
  );
}

function isChatHistoryState(value: unknown): value is ChatHistoryState {
  if (typeof value !== "object" || value === null) return false;
  if (
    !("sessions" in value) ||
    !("activeSessionId" in value) ||
    !Array.isArray(value.sessions) ||
    typeof value.activeSessionId !== "string" ||
    !value.sessions.every(isChatSession) ||
    ("notes" in value &&
      (!Array.isArray(value.notes) || !value.notes.every(isLearningNote)))
  ) {
    return false;
  }
  return (
    value.sessions.length > 0 &&
    value.sessions.some((session) => session.id === value.activeSessionId)
  );
}

function getSummarizableTurnCount(turns: ChatTurn[]): number {
  let count = 0;
  for (let index = 0; index < turns.length; index += 2) {
    const user = turns[index];
    const assistant = turns[index + 1];
    if (
      user.role !== "user" ||
      !assistant ||
      assistant.role !== "assistant" ||
      !user.content.trim() ||
      !assistant.content.trim() ||
      assistant.content.startsWith("Gagal menghubungi mentor:")
    ) {
      break;
    }
    count += 2;
  }
  return count;
}

function createChatSession(turns: ChatTurn[] = []): ChatSession {
  const now = new Date().toISOString();
  const firstUserMessage = turns.find((turn) => turn.role === "user")?.content;
  return {
    id: randomBytes(12).toString("hex"),
    title: firstUserMessage ? createChatTitle(firstUserMessage) : "Chat baru",
    createdAt: now,
    updatedAt: now,
    turns,
  };
}

function createChatTitle(message: string): string {
  const compact = message.replace(/\s+/g, " ").trim();
  return compact.length > 48 ? `${compact.slice(0, 47)}…` : compact;
}

function renderLearningNoteEditor(note: LearningNote): string {
  const nonce = randomBytes(16).toString("base64");
  return /* html */ `<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';" />
  <style>
    body { padding: 20px; color: var(--vscode-foreground); background: var(--vscode-editor-background); font-family: var(--vscode-font-family); }
    main { max-width: 760px; margin: 0 auto; }
    label { display: block; margin: 16px 0 6px; font-size: 12px; font-weight: 600; }
    input, textarea { box-sizing: border-box; width: 100%; padding: 8px; color: var(--vscode-input-foreground); background: var(--vscode-input-background); border: 1px solid var(--vscode-input-border, var(--vscode-panel-border)); border-radius: 3px; font: inherit; }
    textarea { min-height: 60vh; resize: vertical; line-height: 1.55; }
    .actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 12px; }
    button { padding: 6px 12px; color: var(--vscode-button-foreground); background: var(--vscode-button-background); border: 0; border-radius: 3px; cursor: pointer; }
    button.secondary { color: var(--vscode-foreground); background: var(--vscode-button-secondaryBackground); }
  </style>
</head>
<body>
  <main>
    <h1>Edit catatan belajar</h1>
    <label for="topic">Topik</label>
    <input id="topic" maxlength="100" value="${escapeHtml(note.topic)}" />
    <label for="content">Isi catatan</label>
    <textarea id="content" maxlength="12000">${escapeHtml(note.content)}</textarea>
    <div class="actions">
      <button class="secondary" id="cancel" type="button">Tutup</button>
      <button id="save" type="button">Simpan</button>
    </div>
  </main>
  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    document.getElementById('save').addEventListener('click', () => {
      vscode.postMessage({
        type: 'saveNote',
        topic: document.getElementById('topic').value,
        content: document.getElementById('content').value
      });
    });
    document.getElementById('cancel').addEventListener('click', () => {
      vscode.postMessage({ type: 'cancelNote' });
    });
  </script>
</body>
</html>`;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderMarkdown(content: string, animate: boolean): string {
  const fence = /```([^\r\n`]*)\r?\n([\s\S]*?)```/g;
  let html = "";
  let cursor = 0;
  let match: RegExpExecArray | null;

  while ((match = fence.exec(content)) !== null) {
    html += renderText(content.slice(cursor, match.index), animate);
    html += renderCodePanel(match[2], match[1].trim());
    cursor = fence.lastIndex;
  }

  html += renderText(content.slice(cursor), animate);
  return html;
}

function renderText(text: string, animate: boolean): string {
  if (!text) return "";
  return text
    .split(/\n\n+/)
    .map((paragraph) => {
      const parts = animate ? splitSentences(paragraph) : [paragraph];
      const html = parts
        .map((part) =>
          escapeHtml(part)
            .replace(/`([^`\n]+)`/g, "<code>$1</code>")
            .replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>")
            .replace(/\*([^*\n]+)\*/g, "<em>$1</em>")
            .replace(/\n/g, "<br/>")
        )
        .map((part) =>
          animate ? `<span class="cm-sentence">${part}</span>` : part
        )
        .join("");
      return `<p>${html}</p>`;
    })
    .join("");
}

