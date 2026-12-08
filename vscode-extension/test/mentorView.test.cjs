const assert = require("node:assert/strict");
const Module = require("node:module");
const { afterEach, test } = require("node:test");

const originalLoad = Module._load;
const quickPicks = [];
const notePanels = [];
const defaultMentorChat = async () => ({ reply: "Jawaban tes." });
const defaultCreateLearningNote = async () => ({
  topic: "Topik tes",
  content: "Ringkasan konsep yang dipelajari.",
});
const defaultShowWarningMessage = async () => undefined;
const gemini = {
  result: { topic: "Topik tes", content: "Ringkasan konsep yang dipelajari." },
  request: undefined,
};
const api = {
  mentorChat: defaultMentorChat,
  createLearningNote: defaultCreateLearningNote,
};

class ThemeIcon {
  constructor(id) {
    this.id = id;
  }
}

async function waitFor(predicate, message) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.fail(message);
}

class FakeQuickPick {
  items = [];
  value = "";
  selectedItems = [];

  onDidChangeValue(handler) {
    this.changeValue = handler;
  }

  onDidAccept(handler) {
    this.accept = handler;
  }

  onDidTriggerItemButton(handler) {
    this.triggerItemButton = handler;
  }

  onDidHide(handler) {
    this.didHide = handler;
  }

  show() {}

  hide() {
    this.didHide?.();
  }

  dispose() {}
}

const vscode = {
  ThemeIcon,
  window: {
    createQuickPick() {
      const quickPick = new FakeQuickPick();
      quickPicks.push(quickPick);
      return quickPick;
    },
    showErrorMessage: async () => undefined,
    showInformationMessage: async () => undefined,
    showWarningMessage: defaultShowWarningMessage,
    createWebviewPanel() {
      const panel = {
        webview: {
          html: "",
          onDidReceiveMessage(handler) {
            this.receiveMessage = handler;
          },
        },
        dispose() {
          this.disposed = true;
        },
      };
      notePanels.push(panel);
      return panel;
    },
  },
  ViewColumn: { Active: 1 },
};

Module._load = function (request, parent, isMain) {
  if (request === "vscode") return vscode;
  if (request === "../services/api") return { api };
  if (request === "./gemini") {
    return {
      generateJson: async (...args) => {
        gemini.request = args;
        return gemini.result;
      },
      generateText: async () => "",
      generateTextStream: async () => "",
    };
  }
  if (request === "./projectMemory") {
    return { getProjectSummaryContext: async () => "" };
  }
  if (request === "./codePanel") {
    return {
      codePanelScript: "",
      codePanelStyles: "",
      registerCodePanelActions: () => ({ dispose() {} }),
      renderCodePanel: () => "",
    };
  }
  if (request === "./sentenceReveal") {
    return {
      sentenceRevealScript: "",
      sentenceRevealStyles: "",
      splitSentences: (text) => [text],
    };
  }
  return originalLoad.call(this, request, parent, isMain);
};

const { MentorViewProvider } = require("../out/providers/mentorView");
const historyKey = "codementor.chatHistory";
const sessionsKey = "codementor.chatSessions";
const notesConsentKey = "codementor.learningNotesConsent";
const timestamp = "2026-12-01T00:00:00.000Z";

afterEach(() => {
  api.mentorChat = defaultMentorChat;
  api.createLearningNote = defaultCreateLearningNote;
  vscode.window.showWarningMessage = defaultShowWarningMessage;
  gemini.result = {
    topic: "Topik tes",
    content: "Ringkasan konsep yang dipelajari.",
  };
  gemini.request = undefined;
  quickPicks.length = 0;
  notePanels.length = 0;
});

function createStorage(entries = []) {
  const values = new Map(entries);
  return {
    values,
    get(key) {
      return values.get(key);
    },
    async update(key, value) {
      values.set(key, value);
    },
  };
}

function createSession(id, turns, updatedAt = timestamp) {
  return {
    id,
    title: `Percakapan ${id}`,
    createdAt: timestamp,
    updatedAt,
    turns,
  };
}

async function createProvider(storage) {
  const provider = new MentorViewProvider(storage);
  await provider.persistSessions();
  return provider;
}

test("migrates legacy turns and starts a fresh session without losing history", async () => {
  const legacyTurns = [
    { role: "user", content: "Jelaskan array." },
    { role: "assistant", content: "Array menyimpan kumpulan nilai." },
  ];
  const storage = createStorage([[historyKey, legacyTurns]]);

  const provider = await createProvider(storage);
  const state = storage.get(sessionsKey);
  const archived = state.sessions.find((session) => session.turns.length > 0);
  const active = state.sessions.find(
    (session) => session.id === state.activeSessionId
  );

  assert.deepEqual(archived.turns, legacyTurns);
  assert.equal(active.turns.length, 0);
  assert.equal(state.sessions.length, 2);
  assert.equal(provider.render().includes("Apa yang sedang kamu pelajari?"), true);
});

test("starts one empty session after reactivation and preserves previous sessions", async () => {
  const savedSession = createSession("previous", [
    { role: "user", content: "Chat sebelum reload." },
    { role: "assistant", content: "Riwayat tetap tersimpan." },
  ]);
  const storage = createStorage([
    [
      sessionsKey,
      { sessions: [savedSession], activeSessionId: savedSession.id },
    ],
  ]);

  await createProvider(storage);
  const afterFirstActivation = storage.get(sessionsKey);
  const firstActiveId = afterFirstActivation.activeSessionId;

  await createProvider(storage);
  const afterSecondActivation = storage.get(sessionsKey);

  assert.equal(afterFirstActivation.sessions.length, 2);
  assert.notEqual(firstActiveId, savedSession.id);
  assert.equal(afterSecondActivation.activeSessionId, firstActiveId);
  assert.equal(afterSecondActivation.sessions.length, 2);
  assert.deepEqual(
    afterSecondActivation.sessions.find((session) => session.id === "previous")
      .turns,
    savedSession.turns
  );
});

test("restores a selected conversation from chat history", async () => {
  const archived = createSession("archived", [
    { role: "user", content: "Cari penyebab error ini." },
    { role: "assistant", content: "Periksa nilai yang diterima fungsi." },
  ]);
  const current = createSession("current", []);
  const storage = createStorage([
    [
      sessionsKey,
      { sessions: [archived, current], activeSessionId: current.id },
    ],
  ]);
  const provider = await createProvider(storage);

  await provider.showChatHistory();
  const quickPick = quickPicks[quickPicks.length - 1];
  const selected = quickPick.items.find(
    (item) => item.sessionId === archived.id
  );
  quickPick.selectedItems = [selected];
  quickPick.accept();
  await provider.persistSessions();

  assert.equal(storage.get(sessionsKey).activeSessionId, archived.id);
  assert.match(provider.render(), /Periksa nilai yang diterima fungsi/);
});

test("rolls back chat history changes when persistence fails", async () => {
  const archived = createSession("archived", [
    { role: "user", content: "Jelaskan fungsi ini." },
    { role: "assistant", content: "Fungsi ini memproses data." },
  ]);
  archived.pinned = false;
  const current = createSession("current", []);
  const storage = createStorage([
    [
      sessionsKey,
      { sessions: [archived, current], activeSessionId: current.id },
    ],
  ]);
  const update = storage.update.bind(storage);
  let failWrites = false;
  storage.update = async (key, value) => {
    if (failWrites && key === sessionsKey) {
      throw new Error("Penyimpanan tidak tersedia.");
    }
    return update(key, value);
  };
  const provider = await createProvider(storage);
  failWrites = true;

  await provider.showChatHistory();
  let picker = quickPicks[quickPicks.length - 1];
  const archivedItem = picker.items.find((item) => item.sessionId === archived.id);
  picker.triggerItemButton({
    item: archivedItem,
    button: archivedItem.buttons[0],
  });
  await waitFor(
    () => provider.sessions.find((session) => session.id === archived.id).pinned,
    "pin action should begin"
  );
  await waitFor(
    () => provider.sessions.find((session) => session.id === archived.id).pinned === false,
    "failed pin persistence should restore the original value"
  );

  provider.attachments.set("draft", {
    id: "draft",
    name: "draft.ts",
    content: "const value = 1;",
    size: 16,
  });
  picker = quickPicks[quickPicks.length - 1];
  picker.selectedItems = [
    picker.items.find((item) => item.sessionId === archived.id),
  ];
  picker.accept();
  await waitFor(
    () => provider.activeSessionId === archived.id,
    "history selection should begin"
  );
  await waitFor(
    () => provider.activeSessionId === current.id,
    "failed history selection should restore the active session"
  );
  assert(provider.attachments.has("draft"));

  vscode.window.showWarningMessage = async () => "Hapus";
  await provider.deleteChatSession(current.id);
  assert.deepEqual(
    provider.sessions.map((session) => session.id).sort(),
    [archived.id, current.id].sort()
  );
  assert.equal(provider.activeSessionId, current.id);
});

test("persists an explicit assistant error when the chat API fails", async () => {
  const current = createSession("current", []);
  const storage = createStorage([
    [
      sessionsKey,
      { sessions: [current], activeSessionId: current.id },
    ],
  ]);
  const provider = await createProvider(storage);
  api.mentorChat = async () => {
    throw new Error("API tidak dapat dijangkau");
  };

  await provider.handleSend("Tolong jelaskan fungsi ini.");
  const active = storage
    .get(sessionsKey)
    .sessions.find((session) => session.id === current.id);

  assert.equal(active.turns[0].role, "user");
  assert.equal(active.turns[1].role, "assistant");
  assert.match(active.turns[1].content, /Gagal menghubungi mentor/);
  assert.match(active.turns[1].content, /API tidak dapat dijangkau/);
});

test("summarizes a queued completed session and removes it only after saving the note", async () => {
  const completed = createSession("queued", [
    { role: "user", content: "Apa fungsi array?" },
    { role: "assistant", content: "Array menyimpan kumpulan nilai." },
  ]);
  completed.pinned = true;
  const storage = createStorage([
    [
      sessionsKey,
      { sessions: [completed], activeSessionId: completed.id },
    ],
    [notesConsentKey, true],
  ]);
  let receivedTurns;
  api.createLearningNote = async (turns) => {
    receivedTurns = turns;
    return {
      topic: "Array",
      content: "Array menyimpan kumpulan nilai dalam satu struktur.",
    };
  };

  new MentorViewProvider(storage);
  await waitFor(
    () => (storage.get(sessionsKey).notes?.length ?? 0) === 1,
    "queued conversation should become a saved note"
  );
  const state = storage.get(sessionsKey);

  assert.deepEqual(receivedTurns, completed.turns);
  assert(!state.sessions.some((session) => session.id === completed.id));
  assert.equal(state.notes[0].sourceSessionId, completed.id);
  assert.equal(state.notes[0].pinned, true, "chat pin preference carries over to its note");
  assert.equal(state.sessions.find((session) => session.id === state.activeSessionId).turns.length, 0);
});

test("keeps a conversation when note generation fails and retries on the next activation", async () => {
  const completed = createSession("retry", [
    { role: "user", content: "Jelaskan fungsi map." },
    { role: "assistant", content: "map mengubah setiap elemen koleksi." },
  ]);
  const storage = createStorage([
    [
      sessionsKey,
      { sessions: [completed], activeSessionId: completed.id },
    ],
    [notesConsentKey, true],
  ]);
  api.createLearningNote = async () => {
    throw new Error("Gemini sedang tidak tersedia.");
  };

  new MentorViewProvider(storage);
  await waitFor(
    () =>
      storage
        .get(sessionsKey)
        .sessions.some(
          (session) =>
            session.id === completed.id && session.summaryStatus === "failed"
        ),
    "failed note generation should retain and mark its source conversation"
  );
  assert.equal(storage.get(sessionsKey).notes.length, 0);

  api.createLearningNote = defaultCreateLearningNote;
  new MentorViewProvider(storage);
  await waitFor(
    () => storage.get(sessionsKey).notes.length === 1,
    "the next activation should retry the failed summary"
  );
  assert(!storage.get(sessionsKey).sessions.some((session) => session.id === completed.id));
});

test("keeps the source conversation when saving its generated note fails", async () => {
  const completed = createSession("save-failure", [
    { role: "user", content: "Apa itu promise?" },
    { role: "assistant", content: "Promise merepresentasikan hasil operasi asynchronous." },
  ]);
  const storage = createStorage([
    [
      sessionsKey,
      { sessions: [completed], activeSessionId: completed.id },
    ],
    [notesConsentKey, true],
  ]);
  const update = storage.update.bind(storage);
  storage.update = async (key, value) => {
    if (key === sessionsKey && value.notes.length > 0) {
      throw new Error("Penyimpanan tidak tersedia.");
    }
    return update(key, value);
  };

  new MentorViewProvider(storage);
  await waitFor(
    () =>
      storage
        .get(sessionsKey)
        .sessions.some(
          (session) =>
            session.id === completed.id && session.summaryStatus === "failed"
        ),
    "failed note persistence should retain the source conversation"
  );
  assert.equal(storage.get(sessionsKey).notes.length, 0);
  assert(storage.get(sessionsKey).sessions.some((session) => session.id === completed.id));
});

test("does not summarize or remove an interrupted, incomplete conversation", async () => {
  const interrupted = createSession("interrupted", [
    { role: "user", content: "Tolong jelaskan rekursi." },
  ]);
  const storage = createStorage([
    [
      sessionsKey,
      { sessions: [interrupted], activeSessionId: interrupted.id },
    ],
    [notesConsentKey, true],
  ]);
  let summarizeCalls = 0;
  api.createLearningNote = async () => {
    summarizeCalls += 1;
    return defaultCreateLearningNote();
  };

  new MentorViewProvider(storage);
  await new Promise((resolve) => setTimeout(resolve, 30));

  const retained = storage
    .get(sessionsKey)
    .sessions.find((session) => session.id === interrupted.id);
  assert.equal(summarizeCalls, 0);
  assert.equal(retained.summaryStatus, "incomplete");
  assert.equal(storage.get(sessionsKey).notes.length, 0);
});

test("summarizes completed turns but retains an interrupted trailing turn", async () => {
  const interrupted = createSession("partial", [
    { role: "user", content: "Apa itu closure?" },
    { role: "assistant", content: "Closure mengingat lingkungan leksikalnya." },
    { role: "user", content: "Lalu bagaimana jika koneksi terputus?" },
  ]);
  const storage = createStorage([
    [
      sessionsKey,
      { sessions: [interrupted], activeSessionId: interrupted.id },
    ],
    [notesConsentKey, true],
  ]);
  let summarizedTurns;
  api.createLearningNote = async (turns) => {
    summarizedTurns = turns;
    return defaultCreateLearningNote();
  };

  new MentorViewProvider(storage);
  await waitFor(
    () => (storage.get(sessionsKey).notes?.length ?? 0) === 1,
    "completed turns should be summarized despite a trailing incomplete turn"
  );
  const state = storage.get(sessionsKey);
  assert.equal(summarizedTurns.length, 2);
  assert.equal(state.sessions.find((session) => session.id === interrupted.id).turns.length, 1);
  assert.equal(state.sessions.find((session) => session.id === interrupted.id).summaryStatus, "incomplete");
});

test("displays, pins, edits, and deletes saved learning notes", async () => {
  const note = {
    id: "note-1",
    sourceSessionId: "source-1",
    topic: "Array",
    content: "Array menyimpan kumpulan nilai.",
    createdAt: timestamp,
    updatedAt: timestamp,
    pinned: false,
  };
  const storage = createStorage([
    [
      sessionsKey,
      {
        sessions: [createSession("current", [])],
        activeSessionId: "current",
        notes: [note],
      },
    ],
  ]);
  const provider = await createProvider(storage);

  await provider.showLearningNotes();
  let picker = quickPicks[quickPicks.length - 1];
  assert.match(picker.items[0].detail, /Array menyimpan kumpulan nilai/);
  picker.triggerItemButton({
    item: picker.items[0],
    button: picker.items[0].buttons[0],
  });
  await waitFor(
    () => storage.get(sessionsKey).notes[0].pinned,
    "pin changes should be persisted"
  );

  picker = quickPicks[quickPicks.length - 1];
  picker.triggerItemButton({
    item: picker.items[0],
    button: picker.items[0].buttons[1],
  });
  const panel = notePanels[notePanels.length - 1];
  assert.match(panel.webview.html, /Array menyimpan kumpulan nilai/);
  panel.webview.receiveMessage({
    type: "saveNote",
    topic: "Array dan koleksi",
    content: "Catatan yang sudah diedit.",
  });
  await waitFor(
    () => storage.get(sessionsKey).notes[0].topic === "Array dan koleksi",
    "edits should be persisted"
  );

  vscode.window.showWarningMessage = async () => "Hapus";
  await provider.showLearningNotes();
  picker = quickPicks[quickPicks.length - 1];
  picker.triggerItemButton({
    item: picker.items[0],
    button: picker.items[0].buttons[2],
  });
  await waitFor(
    () => storage.get(sessionsKey).notes.length === 0,
    "confirmed note deletion should be persisted"
  );
});

test("requests consent before processing a conversation", async () => {
  const completed = createSession("consent", [
    { role: "user", content: "Jelaskan variabel." },
    { role: "assistant", content: "Variabel menyimpan nilai." },
  ]);
  const storage = createStorage([
    [
      sessionsKey,
      { sessions: [completed], activeSessionId: completed.id },
    ],
  ]);
  let promptText = "";
  let summarizeCalls = 0;
  vscode.window.showWarningMessage = async (message) => {
    promptText = message;
    return "Nanti";
  };
  api.createLearningNote = async () => {
    summarizeCalls += 1;
    return defaultCreateLearningNote();
  };

  new MentorViewProvider(storage);
  await waitFor(() => Boolean(promptText), "user should be asked for consent");

  assert.match(promptText, /mengirim percakapan .* ke Google Gemini/);
  assert.equal(summarizeCalls, 0);
  assert.equal(storage.get(notesConsentKey), undefined);
  assert(storage.get(sessionsKey).sessions.some((session) => session.id === completed.id));
});

test("builds a structured learning note from conversation and available code context", async () => {
  const { api: extensionApi } = require("../out/services/api");
  const note = await extensionApi.createLearningNote([
    {
      role: "user",
      content: "Kenapa fungsi ini mengembalikan array baru?",
      codeContext: "const doubled = values.map(value => value * 2);",
      codeLanguage: "javascript",
    },
    {
      role: "assistant",
      content: "map membuat array baru dari hasil setiap pemanggilan callback.",
    },
  ]);

  assert.deepEqual(note, {
    topic: "Topik tes",
    content: "Ringkasan konsep yang dipelajari.",
  });
  assert.match(gemini.request[1], /const doubled = values\.map/);
  assert.match(gemini.request[1], /map membuat array baru/);
  assert.match(gemini.request[0], /Jangan mengklaim pengguna sudah menguasai/);
});

test("renders unified composer with attachment metadata and send controls", async () => {
  const storage = createStorage([
    [
      sessionsKey,
      { sessions: [createSession("current", [])], activeSessionId: "current" },
    ],
  ]);
  const provider = await createProvider(storage);
  const posted = [];
  provider.view = {
    webview: {
      html: "",
      postMessage: async (message) => {
        posted.push(message);
        return true;
      },
    },
  };

  provider.attachments.set("sample-1", {
    id: "sample-1",
    name: "mentor.ts",
    content: "export const ok = true;",
    size: 2457,
  });
  provider.syncAttachments();

  const html = provider.render();
  assert.match(html, /id="composerBox"/);
  assert.match(html, /id="attachmentCount"/);
  assert.match(html, /1\/3/);
  assert.match(html, /mentor\.ts/);
  assert.match(html, /2\.4 KB/);
  assert.match(html, /id="sendBtn"[^>]*aria-label="Kirim pesan"/);
  assert.deepEqual(posted[0], {
    type: "attachmentsUpdated",
    attachments: [{ id: "sample-1", name: "mentor.ts", size: 2457 }],
  });
});

test("preserves pending attachments and chat history when AI is not configured", async () => {
  const storage = createStorage([
    [
      sessionsKey,
      { sessions: [createSession("current", [])], activeSessionId: "current" },
    ],
  ]);
  const provider = await createProvider(storage);
  const posted = [];
  provider.view = {
    webview: {
      html: "",
      postMessage: async (message) => {
        posted.push(message);
        return true;
      },
    },
  };
  provider.attachments.set("draft-file", {
    id: "draft-file",
    name: "soal.py",
    content: "print(1)",
    size: 8,
  });

  await provider.submitMessage("Tolong jelaskan file ini", ["draft-file"]);

  assert.equal(provider.attachments.has("draft-file"), true);
  assert.equal(provider.getActiveSession().turns.length, 0);
  assert.equal(
    posted.some((message) => message.type === "sendAccepted"),
    false
  );
});
