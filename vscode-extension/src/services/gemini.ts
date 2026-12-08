import {
  type BackendProxyConfig,
  getBackendProxyConfig,
  getOptionalGeminiApiKey,
} from "./apiKey";

const model = "gemini-3.5-flash-lite";
const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
const streamEndpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?alt=sse`;
const requestTimeoutMs = 45_000;

interface GeminiResponse {
  candidates?: Array<{
    content?: { parts?: Array<{ text?: string }> };
  }>;
  error?: { message?: string };
}

interface ProxyEnvelope {
  success?: boolean;
  data?: {
    text?: unknown;
    json?: unknown;
  };
  error?: {
    code?: string;
    message?: string;
  };
}

type AiTarget =
  | { kind: "direct"; apiKey: string }
  | { kind: "proxy"; proxy: BackendProxyConfig };

async function resolveAiTarget(): Promise<AiTarget> {
  const personalKey = await getOptionalGeminiApiKey();
  if (personalKey) {
    return { kind: "direct", apiKey: personalKey };
  }
  const proxy = getBackendProxyConfig();
  if (proxy) {
    return { kind: "proxy", proxy };
  }
  throw new Error(
    "API key Gemini belum diatur dan server Kodingin belum dikonfigurasi. Klik “Atur API key Gemini” di panel Kodingin atau isi pengaturan codementor.backendUrl."
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseGeminiResponse(value: unknown): GeminiResponse {
  if (!isRecord(value)) return {};

  const candidates = Array.isArray(value.candidates)
    ? value.candidates.map((candidate) => {
        if (!isRecord(candidate) || !isRecord(candidate.content)) return {};
        const parts = Array.isArray(candidate.content.parts)
          ? candidate.content.parts.map((part) => ({
              text: isRecord(part) && typeof part.text === "string"
                ? part.text
                : undefined,
            }))
          : undefined;
        return { content: { parts } };
      })
    : undefined;
  const error =
    isRecord(value.error) && typeof value.error.message === "string"
      ? { message: value.error.message }
      : undefined;
  return { candidates, error };
}

async function generate(
  apiKey: string,
  systemPrompt: string,
  userContent: string,
  json: boolean,
  maxOutputTokens?: number
): Promise<string> {
  let response: Response;
  let result: GeminiResponse;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), requestTimeoutMs);
  try {
    response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: "user", parts: [{ text: userContent }] }],
        generationConfig: {
          ...(json ? { responseMimeType: "application/json" } : {}),
          ...(maxOutputTokens ? { maxOutputTokens } : {}),
        },
      }),
      signal: controller.signal,
    });
    try {
      result = parseGeminiResponse(await response.json());
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") {
        throw error;
      }
      result = {};
    }
  } catch (error) {
    controller.abort();
    if (error instanceof Error && error.name === "AbortError") {
      throw new Error(
        "Permintaan ke Gemini melewati batas waktu 45 detik. Coba lagi."
      );
    }
    throw new Error(
      "Tidak dapat terhubung ke Gemini. Periksa koneksi internet lalu coba lagi."
    );
  } finally {
    clearTimeout(timeout);
  }

  if (!response.ok) {
    const apiMessage = result.error?.message;
    if (response.status === 400 || response.status === 403) {
      throw new Error(
        "Gemini menolak API key atau permintaan. Periksa key dan akses Gemini API."
      );
    }
    if (response.status === 429) {
      throw new Error("Kuota atau batas permintaan Gemini tercapai. Coba lagi nanti.");
    }
    throw new Error(
      apiMessage
        ? `Gemini gagal memproses permintaan: ${apiMessage}`
        : `Gemini gagal memproses permintaan (HTTP ${response.status}).`
    );
  }

  const text = result.candidates
    ?.flatMap((candidate) => candidate.content?.parts ?? [])
    .map((part) => part.text ?? "")
    .join("")
    .trim();
  if (!text) {
    throw new Error("Gemini mengembalikan jawaban kosong. Coba ulangi.");
  }
  return text;
}

export async function generateText(
  systemPrompt: string,
  userContent: string
): Promise<string> {
  const target = await resolveAiTarget();
  if (target.kind === "direct") {
    return generate(target.apiKey, systemPrompt, userContent, false);
  }
  const data = await generateViaProxy(
    target.proxy,
    systemPrompt,
    userContent,
    false
  );
  if (typeof data.text !== "string" || !data.text.trim()) {
    throw new Error("Server Kodingin mengembalikan jawaban kosong. Coba ulangi.");
  }
  return data.text.trim();
}

export async function generateTextStream(
  systemPrompt: string,
  userContent: string,
  onChunk: (text: string) => void
): Promise<string> {
  const target = await resolveAiTarget();
  if (target.kind === "proxy") {
    return generateStreamViaProxy(target.proxy, systemPrompt, userContent, onChunk);
  }
  return generateStreamDirect(target.apiKey, systemPrompt, userContent, onChunk);
}

async function generateStreamDirect(
  apiKey: string,
  systemPrompt: string,
  userContent: string,
  onChunk: (text: string) => void
): Promise<string> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), requestTimeoutMs);
  let response: Response;

  try {
    response = await fetch(streamEndpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "text/event-stream",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: "user", parts: [{ text: userContent }] }],
      }),
      signal: controller.signal,
    });
  } catch (error) {
    clearTimeout(timeout);
    throw translateNetworkError(error, "Gemini");
  }

  try {
    if (!response.ok) {
      let result: GeminiResponse = {};
      try {
        result = parseGeminiResponse(await response.json());
      } catch {
        result = {};
      }
      throw geminiRequestError(response.status, result.error?.message);
    }
    if (!response.body) {
      throw new Error("Gemini tidak mengirimkan stream jawaban.");
    }

    let reply = "";
    await readSseEvents(response.body, controller, (data) => {
      let value: unknown;
      try {
        value = JSON.parse(data);
      } catch {
        throw new Error("Format stream jawaban Gemini tidak valid.");
      }
      const result = parseGeminiResponse(value);
      if (result.error?.message) {
        throw new Error(`Gemini gagal memproses permintaan: ${result.error.message}`);
      }
      const text = result.candidates
        ?.flatMap((candidate) => candidate.content?.parts ?? [])
        .map((part) => part.text ?? "")
        .join("");
      if (!text) return;
      reply += text;
      onChunk(text);
    });

    if (!reply.trim()) {
      throw new Error("Gemini mengembalikan jawaban kosong. Coba ulangi.");
    }
    return reply.trim();
  } finally {
    clearTimeout(timeout);
  }
}

async function generateStreamViaProxy(
  proxy: BackendProxyConfig,
  systemPrompt: string,
  userContent: string,
  onChunk: (text: string) => void
): Promise<string> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), requestTimeoutMs);
  let response: Response;

  try {
    response = await fetch(`${proxy.url}/api/v1/ai/stream`, {
      method: "POST",
      headers: buildProxyHeaders(proxy, true),
      body: JSON.stringify({
        system_prompt: systemPrompt,
        user_content: userContent,
      }),
      signal: controller.signal,
    });
  } catch (error) {
    clearTimeout(timeout);
    throw translateNetworkError(error, "server Kodingin");
  }

  try {
    if (!response.ok) {
      const apiMessage = await readProxyErrorMessage(response);
      throw proxyRequestError(response.status, apiMessage);
    }
    if (!response.body) {
      throw new Error("Server Kodingin tidak mengirimkan stream jawaban.");
    }

    let reply = "";
    await readSseEvents(response.body, controller, (data) => {
      let value: unknown;
      try {
        value = JSON.parse(data);
      } catch {
        throw new Error("Format stream jawaban server Kodingin tidak valid.");
      }
      if (isRecord(value) && typeof value.error === "string") {
        throw new Error(value.error);
      }
      const text = isRecord(value) && typeof value.text === "string" ? value.text : "";
      if (!text) return;
      reply += text;
      onChunk(text);
    });

    if (!reply.trim()) {
      throw new Error("Server Kodingin mengembalikan jawaban kosong. Coba ulangi.");
    }
    return reply.trim();
  } finally {
    clearTimeout(timeout);
  }
}

async function readSseEvents(
  body: ReadableStream<Uint8Array>,
  controller: AbortController,
  onData: (data: string) => void
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let eventData: string[] = [];

  const processEvent = () => {
    if (eventData.length === 0) return;
    const data = eventData.join("\n");
    eventData = [];
    if (data === "[DONE]") return;
    onData(data);
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const rawLine of lines) {
        const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
        if (!line) {
          processEvent();
        } else if (line.startsWith("data:")) {
          eventData.push(line.slice(5).trimStart());
        }
      }
      if (done) break;
    }

    if (buffer) {
      const line = buffer.endsWith("\r") ? buffer.slice(0, -1) : buffer;
      if (line.startsWith("data:")) {
        eventData.push(line.slice(5).trimStart());
      }
    }
    processEvent();
  } catch (error) {
    controller.abort();
    if (error instanceof Error && error.name === "AbortError") {
      throw new Error(
        "Permintaan ke AI melewati batas waktu 45 detik. Coba lagi."
      );
    }
    throw error;
  } finally {
    reader.releaseLock();
  }
}

function buildProxyHeaders(
  proxy: BackendProxyConfig,
  sse: boolean
): Record<string, string> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(sse ? { Accept: "text/event-stream" } : {}),
  };
  if (proxy.accessToken) {
    headers["X-Proxy-Token"] = proxy.accessToken;
  }
  return headers;
}

function translateNetworkError(error: unknown, targetName: string): Error {
  if (error instanceof Error && error.name === "AbortError") {
    return new Error(
      `Permintaan ke ${targetName} melewati batas waktu 45 detik. Coba lagi.`
    );
  }
  return new Error(
    `Tidak dapat terhubung ke ${targetName}. Periksa koneksi internet lalu coba lagi.`
  );
}

async function readProxyErrorMessage(response: Response): Promise<string | undefined> {
  try {
    const raw = (await response.json()) as unknown;
    if (!isRecord(raw)) return undefined;
    if (isRecord(raw.error) && typeof raw.error.message === "string") {
      return raw.error.message;
    }
    if (typeof raw.detail === "string") {
      return raw.detail;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

async function generateViaProxy(
  proxy: BackendProxyConfig,
  systemPrompt: string,
  userContent: string,
  jsonMode: boolean
): Promise<{ text?: unknown; json?: unknown }> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), requestTimeoutMs);
  let response: Response;

  try {
    response = await fetch(`${proxy.url}/api/v1/ai/generate`, {
      method: "POST",
      headers: buildProxyHeaders(proxy, false),
      body: JSON.stringify({
        system_prompt: systemPrompt,
        user_content: userContent,
        json_mode: jsonMode,
      }),
      signal: controller.signal,
    });
  } catch (error) {
    controller.abort();
    clearTimeout(timeout);
    throw translateNetworkError(error, "server Kodingin");
  }

  try {
    if (!response.ok) {
      const apiMessage = await readProxyErrorMessage(response);
      throw proxyRequestError(response.status, apiMessage);
    }

    let payload: ProxyEnvelope;
    try {
      payload = (await response.json()) as ProxyEnvelope;
    } catch {
      throw new Error("Respons server Kodingin tidak valid.");
    }
    if (!isRecord(payload) || !isRecord(payload.data)) {
      throw new Error("Format respons server Kodingin tidak dikenali.");
    }
    return payload.data;
  } finally {
    clearTimeout(timeout);
  }
}

export async function generateJson(
  systemPrompt: string,
  userContent: string
): Promise<unknown> {
  const target = await resolveAiTarget();
  let result: unknown;
  if (target.kind === "direct") {
    const text = await generate(
      target.apiKey,
      systemPrompt,
      userContent,
      true
    );
    try {
      result = JSON.parse(text);
    } catch {
      throw new Error("Format jawaban JSON Gemini tidak valid. Coba ulangi.");
    }
  } else {
    const data = await generateViaProxy(
      target.proxy,
      systemPrompt,
      userContent,
      true
    );
    result = data.json;
  }

  if (
    typeof result !== "object" ||
    result === null ||
    Array.isArray(result)
  ) {
    throw new Error("Respons Gemini harus berupa objek JSON.");
  }
  return result;
}

function proxyRequestError(status: number, apiMessage?: string): Error {
  if (status === 401 || status === 403) {
    return new Error(
      apiMessage ?? "Server Kodingin menolak permintaan. Periksa token akses backend."
    );
  }
  if (status === 429) {
    return new Error(
      apiMessage ??
        "Batas kuota server bawaan Kodingin tercapai. Coba lagi nanti atau masukkan API key Gemini pribadimu."
    );
  }
  if (status === 422) {
    return new Error(apiMessage ?? "Permintaan ditolak oleh validasi server Kodingin.");
  }
  return new Error(
    apiMessage
      ? `Server Kodingin gagal memproses permintaan: ${apiMessage}`
      : `Server Kodingin gagal memproses permintaan (HTTP ${status}).`
  );
}

function geminiRequestError(status: number, apiMessage?: string): Error {
  if (status === 400 || status === 401 || status === 403) {
    return new Error(
      "Gemini menolak API key atau permintaan. Periksa key dan akses Gemini API."
    );
  }
  if (status === 429) {
    return new Error("Kuota atau batas permintaan Gemini tercapai. Coba lagi nanti.");
  }
  return new Error(
    apiMessage
      ? `Gemini gagal memproses permintaan: ${apiMessage}`
      : `Gemini gagal memproses permintaan (HTTP ${status}).`
  );
}

export async function validateGeminiApiKey(apiKey: string): Promise<void> {
  await generate(
    apiKey,
    "Balas hanya dengan kata OK.",
    "OK",
    false,
    8
  );
}
