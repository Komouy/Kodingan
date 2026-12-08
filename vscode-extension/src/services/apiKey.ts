import * as vscode from "vscode";

const secretName = "codementor.geminiApiKey";
let secretStorage: vscode.SecretStorage | undefined;
const connectionListeners = new Set<() => void>();

export function onDidChangeConnectionStatus(
  listener: () => void
): vscode.Disposable {
  connectionListeners.add(listener);
  return {
    dispose() {
      connectionListeners.delete(listener);
    },
  };
}

function notifyConnectionStatusChanged(): void {
  for (const listener of connectionListeners) {
    try {
      listener();
    } catch {
      // Keep storage updates resilient if a UI listener fails.
    }
  }
}

export interface BackendProxyConfig {
  url: string;
  accessToken?: string;
}

export type ConnectionMode = "byok" | "proxy" | "unconfigured";

export interface ConnectionStatus {
  mode: ConnectionMode;
  backendUrl?: string;
}

export class MissingGeminiKeyError extends Error {
  public constructor(
    message = "API key Gemini belum diatur. Buat key gratis di Google AI Studio lalu masukkan ke Kodingin."
  ) {
    super(message);
    this.name = "MissingGeminiKeyError";
  }
}

export function configureApiKeyStorage(storage: vscode.SecretStorage): void {
  secretStorage = storage;
}

export async function getOptionalGeminiApiKey(): Promise<string | undefined> {
  if (!secretStorage) {
    return undefined;
  }
  const key = (await secretStorage.get(secretName))?.trim();
  return key || undefined;
}

export async function hasGeminiApiKey(): Promise<boolean> {
  return Boolean(await getOptionalGeminiApiKey());
}

export async function getGeminiApiKey(): Promise<string> {
  if (!secretStorage) {
    throw new Error("Penyimpanan API key Kodingin belum siap.");
  }

  const key = await getOptionalGeminiApiKey();
  if (!key) {
    throw new MissingGeminiKeyError(
      "API key Gemini belum diatur. Klik “Atur API key Gemini” di panel Kodingin."
    );
  }
  return key;
}

export function getBackendProxyConfig(): BackendProxyConfig | undefined {
  const config = vscode.workspace.getConfiguration("codementor");
  const rawUrl = config.get<string>("backendUrl")?.trim() ?? "";
  if (!rawUrl) {
    return undefined;
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(
      "Pengaturan codementor.backendUrl tidak valid. Gunakan URL http:// atau https://."
    );
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(
      "Pengaturan codementor.backendUrl harus menggunakan protokol http:// atau https://."
    );
  }

  const accessToken = config.get<string>("backendAccessToken")?.trim() || undefined;
  return {
    url: rawUrl.replace(/\/+$/, ""),
    accessToken,
  };
}

export async function getConnectionStatus(): Promise<ConnectionStatus> {
  if (await hasGeminiApiKey()) {
    return { mode: "byok" };
  }
  try {
    const proxy = getBackendProxyConfig();
    if (proxy) {
      return { mode: "proxy", backendUrl: proxy.url };
    }
  } catch {
    return { mode: "unconfigured" };
  }
  return { mode: "unconfigured" };
}

export async function ensureAiConfigured(): Promise<void> {
  const status = await getConnectionStatus();
  if (status.mode === "unconfigured") {
    throw new MissingGeminiKeyError();
  }
}

export async function saveGeminiApiKey(key: string): Promise<void> {
  if (!secretStorage) {
    throw new Error("Penyimpanan API key Kodingin belum siap.");
  }
  await secretStorage.store(secretName, key);
  notifyConnectionStatusChanged();
}

export async function deleteGeminiApiKey(): Promise<void> {
  if (!secretStorage) {
    throw new Error("Penyimpanan API key Kodingin belum siap.");
  }
  await secretStorage.delete(secretName);
  notifyConnectionStatusChanged();
}
