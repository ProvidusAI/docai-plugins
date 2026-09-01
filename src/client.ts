const DEFAULT_BASE_URL = "https://api.providus.ai";

export class DocaiApiError extends Error {
  readonly status: number;
  readonly endpoint: string;
  readonly code?: string;

  constructor(status: number, endpoint: string, message: string, code?: string) {
    super(message);
    this.name = "DocaiApiError";
    this.status = status;
    this.endpoint = endpoint;
    this.code = code;
  }
}

export type DocaiClient = {
  baseUrl: string;
  get(path: string, query?: Record<string, unknown>): Promise<unknown>;
  post(path: string, body?: unknown): Promise<unknown>;
  del(path: string): Promise<unknown>;
  upload(path: string, form: FormData): Promise<unknown>;
};

export function createClient(
  env: NodeJS.ProcessEnv = process.env,
  fetchImpl: typeof fetch = fetch,
): DocaiClient {
  const apiKey = env.DOCAI_API_KEY;
  if (!apiKey) {
    // Fail at startup, not on the agent's first tool call — one clear message
    // beats a 401 on every tool the model tries.
    throw new Error("DOCAI_API_KEY is required. Create a key in DocAI Settings and set it.");
  }
  const baseUrl = (env.DOCAI_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, "");

  // headers is narrowed to a plain record rather than HeadersInit: the union
  // includes Headers and string[][], neither of which is spreadable.
  type SendInit = Omit<RequestInit, "headers"> & {
    headers?: Record<string, string>;
  };

  // A const arrow, not a hoisted function declaration: hoisting would let TS
  // assume send could run before the guard above, so apiKey would stay
  // `string | undefined` here.
  const send = async (method: string, path: string, init: SendInit = {}): Promise<unknown> => {
    const response = await fetchImpl(`${baseUrl}${path}`, {
      ...init,
      method,
      headers: { "x-api-key": apiKey, ...(init.headers ?? {}) },
    });
    const text = await response.text();
    let parsed: unknown;
    let parsedOk = true;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      // Gateways and proxies return plain text on failure; a parse error here
      // would hide the real status.
      parsed = null;
      parsedOk = false;
    }
    if (!response.ok) {
      const body = (parsed ?? {}) as { error?: string; code?: string };
      // The key is never interpolated: endpoint is method + path only. Error
      // text reaches the model and may be echoed into a transcript.
      throw new DocaiApiError(
        response.status,
        `${method} ${path}`,
        body.error ?? `Request failed with ${response.status}`,
        body.code,
      );
    }
    // A 2xx body that isn't JSON (e.g. raw markdown from an artifact result)
    // must surface as text, not silently become null.
    return parsedOk ? parsed : text;
  };

  const json = (body: unknown): SendInit =>
    body === undefined
      ? {}
      : {
          body: JSON.stringify(body),
          headers: { "content-type": "application/json" },
        };

  return {
    baseUrl,
    get: (path, query) => send("GET", path + queryString(query)),
    post: (path, body) => send("POST", path, json(body)),
    del: (path) => send("DELETE", path),
    // No content-type header: fetch sets the multipart boundary itself.
    upload: (path, form) => send("POST", path, { body: form }),
  };
}

function queryString(query?: Record<string, unknown>): string {
  if (!query) return "";
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null) params.set(key, String(value));
  }
  const rendered = params.toString();
  return rendered ? `?${rendered}` : "";
}
