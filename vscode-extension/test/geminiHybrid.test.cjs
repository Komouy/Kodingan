const assert = require("node:assert/strict");
const Module = require("node:module");
const { afterEach, test } = require("node:test");

const originalLoad = Module._load;
const originalFetch = global.fetch;

const state = {
  secretValue: undefined,
  backendUrl: "",
  backendAccessToken: "",
};

const vscodeMock = {
  workspace: {
    getConfiguration(section) {
      assert.equal(section, "codementor");
      return {
        get(key) {
          if (key === "backendUrl") return state.backendUrl;
          if (key === "backendAccessToken") return state.backendAccessToken;
          return undefined;
        },
      };
    },
  },
};

Module._load = function (request, parent, isMain) {
  if (request === "vscode") return vscodeMock;
  return originalLoad.call(this, request, parent, isMain);
};

const apiKeyService = require("../out/services/apiKey");
const geminiService = require("../out/services/gemini");

apiKeyService.configureApiKeyStorage({
  async get() {
    return state.secretValue;
  },
  async store(key, value) {
    state.secretValue = value;
  },
  async delete() {
    state.secretValue = undefined;
  },
});

afterEach(() => {
  state.secretValue = undefined;
  state.backendUrl = "";
  state.backendAccessToken = "";
  global.fetch = originalFetch;
});

function sseResponse(chunks) {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { "Content-Type": "text/event-stream" },
  });
}

test("uses direct Gemini API when user provides their own key even if backendUrl is configured", async () => {
  state.secretValue = "AIzaUserPersonalKey1234567890";
  state.backendUrl = "https://kodingin-proxy.example.com";
  const calls = [];

  global.fetch = async (url, init) => {
    calls.push({ url: String(url), headers: init.headers });
    return new Response(
      JSON.stringify({
        candidates: [{ content: { parts: [{ text: "Halo dari key pribadi" }] } }],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  };

  const reply = await geminiService.generateText("System", "User");
  assert.equal(reply, "Halo dari key pribadi");
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /generativelanguage\.googleapis\.com/);
  assert.equal(calls[0].headers["x-goog-api-key"], state.secretValue);
  assert.deepEqual(await apiKeyService.getConnectionStatus(), { mode: "byok" });
});

test("falls back to backend proxy for text, json, and streaming when user key is absent", async () => {
  state.backendUrl = "https://kodingin-proxy.example.com/";
  state.backendAccessToken = "proxy-secret";
  const calls = [];

  global.fetch = async (url, init) => {
    calls.push({
      url: String(url),
      headers: init.headers,
      body: JSON.parse(init.body),
    });
    if (String(url).endsWith("/api/v1/ai/stream")) {
      return sseResponse([
        'data: {"text":"Bagian 1 "}\n\n',
        'data: {"text":"Bagian 2"}\n\n',
        "data: [DONE]\n\n",
      ]);
    }
    const body = JSON.parse(init.body);
    return new Response(
      JSON.stringify({
        success: true,
        data: body.json_mode
          ? { json: { summary: "Ringkasan proxy" } }
          : { text: "Balasan proxy" },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  };

  assert.deepEqual(await apiKeyService.getConnectionStatus(), {
    mode: "proxy",
    backendUrl: "https://kodingin-proxy.example.com",
  });

  const text = await geminiService.generateText("Sys", "Pertanyaan");
  assert.equal(text, "Balasan proxy");

  const json = await geminiService.generateJson("Sys", "Analisis");
  assert.deepEqual(json, { summary: "Ringkasan proxy" });

  const streamedChunks = [];
  const streamed = await geminiService.generateTextStream(
    "Sys",
    "Stream",
    (chunk) => streamedChunks.push(chunk)
  );
  assert.equal(streamed, "Bagian 1 Bagian 2");
  assert.deepEqual(streamedChunks, ["Bagian 1 ", "Bagian 2"]);

  assert.equal(calls[0].url, "https://kodingin-proxy.example.com/api/v1/ai/generate");
  assert.equal(calls[0].headers["X-Proxy-Token"], "proxy-secret");
  assert.equal(calls[2].url, "https://kodingin-proxy.example.com/api/v1/ai/stream");
});

test("throws clear guidance when neither personal key nor backendUrl is set", async () => {
  assert.deepEqual(await apiKeyService.getConnectionStatus(), {
    mode: "unconfigured",
  });
  await assert.rejects(
    () => geminiService.generateText("Sys", "Halo"),
    /API key Gemini belum diatur dan server Kodingin belum dikonfigurasi/
  );
});

test("surfaces proxy rate-limit message cleanly", async () => {
  state.backendUrl = "https://kodingin-proxy.example.com";
  global.fetch = async () =>
    new Response(
      JSON.stringify({
        success: false,
        error: {
          code: "RATE_LIMIT_EXCEEDED",
          message: "Batas kuota server bawaan Kodingin tercapai.",
        },
      }),
      { status: 429, headers: { "Content-Type": "application/json" } }
    );

  await assert.rejects(
    () => geminiService.generateText("Sys", "Halo"),
    /Batas kuota server bawaan Kodingin tercapai/
  );
});
