/// <reference types="bun" />
import { describe, expect, it } from "bun:test";
import { createClient, DocaiApiError } from "./client";

function stubFetch(handler: (url: string, init: RequestInit) => Response) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fn = (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input);
    calls.push({ url, init });
    return Promise.resolve(handler(url, init));
  };
  return { fn: fn as unknown as typeof fetch, calls };
}

const ENV = { DOCAI_API_KEY: "docai_test_key" } as NodeJS.ProcessEnv;

describe("createClient", () => {
  it("defaults to the cloud API", () => {
    expect(createClient(ENV).baseUrl).toBe("https://api.providus.ai");
  });

  it("lets an on-prem customer point at their own instance", () => {
    const client = createClient({
      ...ENV,
      DOCAI_BASE_URL: "https://docai.acme.internal/",
    });
    // Trailing slash trimmed, or every path would double its separator.
    expect(client.baseUrl).toBe("https://docai.acme.internal");
  });

  it("refuses to start without a key rather than 401ing on every call", () => {
    expect(() => createClient({} as NodeJS.ProcessEnv)).toThrow(/DOCAI_API_KEY/);
  });

  it("sends the api key header", async () => {
    const stub = stubFetch(() => Response.json({ files: [] }));
    const client = createClient(ENV, stub.fn);
    await client.get("/v1/files");
    expect((stub.calls[0].init.headers as Record<string, string>)["x-api-key"]).toBe(
      "docai_test_key",
    );
  });

  it("appends query parameters and skips undefined ones", async () => {
    const stub = stubFetch(() => Response.json({ files: [] }));
    const client = createClient(ENV, stub.fn);
    await client.get("/v1/files", { kb_id: "kb-1", folder_id: undefined });
    expect(stub.calls[0].url).toBe("https://api.providus.ai/v1/files?kb_id=kb-1");
  });

  it("returns raw text for a non-JSON 2xx body (e.g. artifact markdown)", async () => {
    const stub = stubFetch(() => new Response("# markdown\ncontent"));
    const client = createClient(ENV, stub.fn);
    expect(await client.get("/v1/artifacts/x/result_md")).toBe("# markdown\ncontent");
  });

  it('keeps a literal JSON null body as null, not the string "null"', async () => {
    const stub = stubFetch(() => new Response("null"));
    const client = createClient(ENV, stub.fn);
    expect(await client.get("/v1/files")).toBeNull();
  });
});

describe("error mapping", () => {
  it("surfaces the API's stable code", async () => {
    const stub = stubFetch(() =>
      Response.json(
        {
          error: "Knowledge base access denied",
          code: "knowledge_base_access_denied",
        },
        { status: 403 },
      ),
    );
    const client = createClient(ENV, stub.fn);
    const error = (await client.get("/v1/files").catch((e) => e)) as DocaiApiError;
    expect(error).toBeInstanceOf(DocaiApiError);
    expect(error.status).toBe(403);
    expect(error.code).toBe("knowledge_base_access_denied");
    expect(error.endpoint).toBe("GET /v1/files");
  });

  it("never puts the api key in the message", async () => {
    // The message goes back to the model, which may echo it into a transcript.
    const stub = stubFetch(() => Response.json({ error: "Invalid API key" }, { status: 401 }));
    const client = createClient(ENV, stub.fn);
    const error = (await client.get("/v1/files").catch((e) => e)) as DocaiApiError;
    expect(error.message).not.toContain("docai_test_key");
    expect(JSON.stringify(error)).not.toContain("docai_test_key");
  });

  it("handles a non-JSON error body without throwing a parse error", async () => {
    const stub = stubFetch(() => new Response("upstream timeout", { status: 504 }));
    const client = createClient(ENV, stub.fn);
    const error = (await client.get("/v1/files").catch((e) => e)) as DocaiApiError;
    expect(error.status).toBe(504);
    expect(error.code).toBeUndefined();
  });
});
