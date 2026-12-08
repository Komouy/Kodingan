const assert = require("node:assert/strict");
const Module = require("node:module");
const { afterEach, test } = require("node:test");

const originalLoad = Module._load;

const mockState = {
  openedUrls: [],
  warningCalls: [],
  warningChoice: undefined,
  inputBoxCount: 0,
  holdInputBoxOpen: false,
  releaseInputBox: undefined,
  secretValue: undefined,
  backendUrl: "",
};

class FakeInputBox {
  title = "";
  prompt = "";
  placeholder = "";
  password = false;
  ignoreFocusOut = false;
  buttons = [];
  value = "";
  validationMessage = undefined;
  onDidTriggerButton() {}
  onDidChangeValue() {}
  onDidAccept() {}
  onDidHide(handler) {
    this._hideHandler = handler;
  }
  show() {
    mockState.inputBoxCount += 1;
    if (mockState.holdInputBoxOpen) {
      mockState.releaseInputBox = () => this._hideHandler?.();
      return;
    }
    this._hideHandler?.();
  }
  hide() {}
  dispose() {}
}

const vscodeMock = {
  Uri: {
    parse(url) {
      return { toString: () => url, fsPath: url };
    },
  },
  ThemeIcon: class {
    constructor(id) {
      this.id = id;
    }
  },
  ViewColumn: { Beside: 2 },
  workspace: {
    getConfiguration() {
      return {
        get(key) {
          if (key === "backendUrl") return mockState.backendUrl;
          return undefined;
        },
      };
    },
  },
  env: {
    async openExternal(uri) {
      mockState.openedUrls.push(uri.toString());
      return true;
    },
  },
  window: {
    showWarningMessage: async (message, ...items) => {
      mockState.warningCalls.push({ message, items });
      return mockState.warningChoice;
    },
    showErrorMessage: async () => undefined,
    showInformationMessage: async () => undefined,
    createInputBox: () => new FakeInputBox(),
  },
};

Module._load = function (request, parent, isMain) {
  if (request === "vscode") return vscodeMock;
  return originalLoad.call(this, request, parent, isMain);
};

const {
  handleMissingGeminiKeyError,
  setGeminiApiKey,
  validateGeminiApiKeyFormat,
} = require("../out/commands/apiKey");
const {
  configureApiKeyStorage,
  deleteGeminiApiKey,
  ensureAiConfigured,
  MissingGeminiKeyError,
  onDidChangeConnectionStatus,
  saveGeminiApiKey,
} = require("../out/services/apiKey");

configureApiKeyStorage({
  async get() {
    return mockState.secretValue;
  },
  async store(_key, value) {
    mockState.secretValue = value;
  },
  async delete() {
    mockState.secretValue = undefined;
  },
});

afterEach(() => {
  mockState.openedUrls.length = 0;
  mockState.warningCalls.length = 0;
  mockState.warningChoice = undefined;
  mockState.inputBoxCount = 0;
  mockState.holdInputBoxOpen = false;
  mockState.releaseInputBox = undefined;
  mockState.secretValue = undefined;
  mockState.backendUrl = "";
});

test("validateGeminiApiKeyFormat catches empty, whitespace, non-ASCII, short, and invalid-prefix keys", () => {
  assert.match(validateGeminiApiKeyFormat("   "), /tidak boleh kosong/);
  assert.match(
    validateGeminiApiKeyFormat("AQ.Ab8RN6 123456789012345678901234567890"),
    /tidak boleh mengandung spasi/
  );
  assert.match(
    validateGeminiApiKeyFormat("AQ.Ab8RN6\u200B123456789012345678901234567890"),
    /karakter tidak valid/
  );
  assert.match(validateGeminiApiKeyFormat("AQ.Short"), /terlalu pendek/);
  assert.match(
    validateGeminiApiKeyFormat("sk-12345678901234567890123456789012345"),
    /diawali 'AQ\.'/
  );
  assert.equal(
    validateGeminiApiKeyFormat("  AQ.Ab8RN6123456789012345678901234567890  "),
    undefined
  );
  assert.equal(
    validateGeminiApiKeyFormat("  AIzaSyD1234567890123456789012345678901234  "),
    undefined
  );
});

test("handleMissingGeminiKeyError ignores non-key errors and redirects on MissingGeminiKeyError", async () => {
  const ignored = await handleMissingGeminiKeyError(new Error("Network error"));
  assert.equal(ignored, false);
  assert.equal(mockState.warningCalls.length, 0);

  mockState.warningChoice = "Buka Google AI Studio & Atur Key";
  const handled = await handleMissingGeminiKeyError(new MissingGeminiKeyError());
  assert.equal(handled, true);
  assert.equal(mockState.warningCalls.length, 1);

  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(mockState.openedUrls, ["https://aistudio.google.com/apikey"]);
  assert.equal(mockState.inputBoxCount, 1);
});

test("onDidChangeConnectionStatus fires on save/delete and ensureAiConfigured throws when unconfigured", async () => {
  await assert.rejects(() => ensureAiConfigured(), MissingGeminiKeyError);

  let events = 0;
  const sub = onDidChangeConnectionStatus(() => {
    events += 1;
  });

  await saveGeminiApiKey("AQ.Ab8RN6123456789012345678901234567890");
  await ensureAiConfigured();
  await deleteGeminiApiKey();
  sub.dispose();

  assert.equal(events, 2);
  await assert.rejects(() => ensureAiConfigured(), MissingGeminiKeyError);
});

test("setGeminiApiKey mutex prevents overlapping input boxes", async () => {
  mockState.holdInputBoxOpen = true;
  const first = setGeminiApiKey();
  const second = setGeminiApiKey();

  assert.equal(mockState.inputBoxCount, 1);
  mockState.releaseInputBox();
  await Promise.all([first, second]);
  assert.equal(mockState.inputBoxCount, 1);
});
