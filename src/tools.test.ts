/// <reference types="bun" />
import { describe, expect, it } from "bun:test";
import type { DocaiClient } from "./client";
import { buildTools } from "./tools";

function recorder(result: unknown = { ok: true }) {
  const calls: { verb: string; path: string; arg?: unknown }[] = [];
  const client = {
    baseUrl: "https://api.providus.ai",
    get: async (path: string, query?: unknown) => {
      calls.push({ verb: "get", path, arg: query });
      return result;
    },
    post: async (path: string, body?: unknown) => {
      calls.push({ verb: "post", path, arg: body });
      return result;
    },
    patch: async (path: string, body?: unknown) => {
      calls.push({ verb: "patch", path, arg: body });
      return result;
    },
    del: async (path: string) => {
      calls.push({ verb: "del", path });
      return result;
    },
    upload: async (path: string) => {
      calls.push({ verb: "upload", path });
      return result;
    },
  } as unknown as DocaiClient;
  return { client, calls };
}

const tool = (client: DocaiClient, name: string) => {
  const found = buildTools(client).find((t) => t.name === name);
  if (!found) throw new Error(`no tool named ${name}`);
  return found;
};

describe("discovery tools", () => {
  it("kb_index calls the index endpoint", async () => {
    const { client, calls } = recorder({ knowledge_base: {}, files: [] });
    await tool(client, "docai_kb_index").handler({ kb_id: "kb-1" } as never);
    expect(calls[0]).toMatchObject({ verb: "get", path: "/v1/knowledge-bases/kb-1/index" });
  });

  it("kb_index tells the agent to start here", () => {
    // AGENTS.md's Research Agent Rule: do not teach agents to crawl every file
    // endpoint when a KB-scoped index exists. The description is the only place
    // that rule reaches the model.
    const { client } = recorder();
    expect(tool(client, "docai_kb_index").description.toLowerCase()).toContain("start here");
  });

  it("list_files scopes by knowledge base", async () => {
    const { client, calls } = recorder({ files: [] });
    await tool(client, "docai_list_files").handler({ kb_id: "kb-2" } as never);
    expect(calls[0]).toMatchObject({ verb: "get", path: "/v1/files", arg: { kb_id: "kb-2" } });
  });
});

describe("search", () => {
  it("posts the query to the knowledge base search endpoint", async () => {
    const { client, calls } = recorder({ hits: [] });
    await tool(client, "docai_search").handler({ kb_id: "kb-1", query: "indemnity" } as never);
    expect(calls[0]).toMatchObject({
      verb: "post",
      path: "/v1/knowledge-bases/kb-1/search",
      arg: { query: "indemnity" },
    });
  });

  it("says it costs no credits, so the agent prefers it to reading whole files", () => {
    const { client } = recorder();
    expect(tool(client, "docai_search").description).toContain("no credits");
  });
});

describe("read_artifact", () => {
  it("resolves the newest manifest itself so the agent makes one call", async () => {
    const calls: string[] = [];
    const client = {
      baseUrl: "https://api.providus.ai",
      get: async (path: string) => {
        calls.push(path);
        if (path.endsWith("/artefacts")) {
          return {
            artifacts: [
              { id: "old", created_at: "2026-01-01T00:00:00Z", artifact_type: "parse" },
              { id: "new", created_at: "2026-06-01T00:00:00Z", artifact_type: "parse" },
            ],
          };
        }
        return "# markdown";
      },
    } as unknown as DocaiClient;
    await tool(client, "docai_read_artifact").handler({
      file_id: "f-1",
      key: "result_md",
    } as never);
    expect(calls).toEqual(["/v1/files/f-1/artefacts", "/v1/artifacts/new/result_md"]);
  });

  it("says so plainly when the file has never been parsed", async () => {
    const { client } = recorder({ artifacts: [] });
    const handler = tool(client, "docai_read_artifact").handler;
    await expect(handler({ file_id: "f-1", key: "result_md" } as never)).rejects.toThrow(
      /parse it first/i,
    );
  });
});

describe("processing tools", () => {
  it("parse_file queues a parse for one file", async () => {
    const { client, calls } = recorder({ jobId: "j-1" });
    await tool(client, "docai_parse_file").handler({ file_id: "f-1" } as never);
    expect(calls[0]).toMatchObject({ verb: "post", path: "/v1/files/f-1/parse" });
  });

  it("parse_bulk names the credit cost so the agent checks first", () => {
    // Full write access from day one means nothing at the protocol level stops
    // an agent looping against a customer's quota. The description is the
    // mechanism, not documentation about the mechanism.
    const { client } = recorder();
    const description = tool(client, "docai_parse_bulk").description;
    expect(description).toContain("credits");
    expect(description).toContain("docai_credits");
  });

  it("job_status fetches events only when asked", async () => {
    const { client, calls } = recorder({ job: {} });
    await tool(client, "docai_job_status").handler({ file_id: "f", job_id: "j" } as never);
    expect(calls[0].path).toBe("/v1/files/f/jobs/j");

    const second = recorder({ events: [] });
    await tool(second.client, "docai_job_status").handler({
      file_id: "f",
      job_id: "j",
      include_events: true,
    } as never);
    expect(second.calls[0].path).toBe("/v1/files/f/jobs/j/events");
  });

  it("classify maps its string classes to the API's labels field", async () => {
    const { client, calls } = recorder({ classifications: [] });
    await tool(client, "docai_classify").handler({ file_id: "f1", classes: ["A", "B"] } as never);
    expect(calls[0]).toMatchObject({
      verb: "post",
      path: "/v1/classify/runs",
      arg: { file_id: "f1", labels: ["A", "B"] },
    });

    const noClasses = recorder({ classifications: [] });
    await tool(noClasses.client, "docai_classify").handler({ file_id: "f1" } as never);
    expect(noClasses.calls[0].arg).toEqual({ file_id: "f1" });
  });

  it("split can ask for suggested rules instead of running", async () => {
    const { client, calls } = recorder({ operation_id: "op-1" });
    await tool(client, "docai_split").handler({ file_id: "f-1", suggest_rules: true } as never);
    expect(calls[0].path).toBe("/v1/split/rules/suggest");

    const run = recorder({ operation_id: "op-2" });
    await tool(run.client, "docai_split").handler({ file_id: "f-1" } as never);
    expect(run.calls[0].path).toBe("/v1/split/runs");
  });

  it("operation_status polls the queued-operation endpoint", async () => {
    const { client, calls } = recorder({ status: "completed" });
    await tool(client, "docai_operation_status").handler({ operation_id: "op-1" } as never);
    expect(calls[0]).toMatchObject({ verb: "get", path: "/v1/operations/op-1" });
  });

  it("credits reads the billing account", async () => {
    const { client, calls } = recorder({ credits: {} });
    await tool(client, "docai_credits").handler({} as never);
    expect(calls[0]).toMatchObject({ verb: "get", path: "/v1/billing/credits" });
  });
});

describe("delete tools", () => {
  it("soft delete is not marked destructive, because restore undoes it", async () => {
    const { client, calls } = recorder({ deleted: true });
    const soft = tool(client, "docai_delete_file");
    expect(soft.destructive).toBeFalsy();
    await soft.handler({ file_id: "f-1" } as never);
    expect(calls[0]).toMatchObject({ verb: "del", path: "/v1/files/f-1" });
  });

  it("permanent delete is marked destructive", () => {
    const { client } = recorder();
    expect(tool(client, "docai_permanent_delete_file").destructive).toBe(true);
    expect(tool(client, "docai_delete_knowledge_base").destructive).toBe(true);
  });

  it("says plainly that permanent delete cannot be undone", () => {
    const { client } = recorder();
    expect(tool(client, "docai_permanent_delete_file").description).toContain("cannot be undone");
  });

  it("delete_knowledge_base sends confirm_permanent=true, or the API 400s confirmation_required", async () => {
    const { client, calls } = recorder({ deleted: true });
    await tool(client, "docai_delete_knowledge_base").handler({ kb_id: "kb-1" } as never);
    expect(calls[0]).toMatchObject({
      verb: "del",
      path: "/v1/knowledge-bases/kb-1?confirm_permanent=true",
    });
  });
});

describe("the tool surface as a whole", () => {
  it("names every tool with the docai_ prefix", () => {
    const { client } = recorder();
    for (const t of buildTools(client)) expect(t.name).toStartWith("docai_");
  });

  it("gives every tool a description the model can act on", () => {
    const { client } = recorder();
    for (const t of buildTools(client)) expect(t.description.length).toBeGreaterThan(40);
  });

  it("exposes 22 tools", () => {
    // Folder import/sync is a DocAI web-app feature, not an integration API
    // (decision 2026-08-24) — docai_import_folder was removed with it.
    const { client } = recorder();
    expect(buildTools(client).length).toBe(22);
  });
});
