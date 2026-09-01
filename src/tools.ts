import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { z } from "zod";
import type { DocaiClient } from "./client";

export type ToolDef = {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, z.ZodTypeAny>;
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean; openWorldHint?: boolean };
  destructive?: boolean;
  // The SDK validates args against inputSchema before calling, so each handler
  // destructures what its own schema declares. Record keeps that readable
  // without a generic per-tool type parameter.
  handler: (args: Record<string, any>) => Promise<{ content: { type: "text"; text: string }[] }>;
};

export function ok(value: unknown) {
  return {
    content: [
      {
        type: "text" as const,
        text: typeof value === "string" ? value : JSON.stringify(value, null, 2),
      },
    ],
  };
}

/** From artifactTarget in apps/docai-middleware/src/files.ts. */
export const ARTIFACT_KEYS = [
  "result_md",
  "result_json",
  "grounding_json",
  "tables_json",
  "workbook_json",
  "pages",
  "imgs",
] as const;

const READ_ONLY = { readOnlyHint: true, openWorldHint: false };

export function buildTools(client: DocaiClient): ToolDef[] {
  return [
    // --- Knowledge bases -----------------------------------------------
    {
      name: "docai_list_knowledge_bases",
      title: "List knowledge bases",
      description:
        "List the knowledge bases this API key can see. Use it to find a kb_id for the other tools.",
      inputSchema: {},
      annotations: READ_ONLY,
      handler: async () => ok(await client.get("/v1/knowledge-bases")),
    },
    {
      name: "docai_create_knowledge_base",
      title: "Create a knowledge base",
      description:
        "Create a knowledge base to hold documents. Names must be unique within the organization.",
      inputSchema: {
        name: z.string().describe("Display name, unique within the organization."),
        description: z.string().optional(),
      },
      handler: async (args: Record<string, any>) =>
        ok(await client.post("/v1/knowledge-bases", args)),
    },
    {
      name: "docai_kb_index",
      title: "Knowledge base index",
      description:
        "Start here. Returns every file in a knowledge base with its parse status and artifact links in a single call. Do not crawl file endpoints one by one when this exists.",
      inputSchema: { kb_id: z.string() },
      annotations: READ_ONLY,
      handler: async ({ kb_id }: Record<string, any>) =>
        ok(await client.get(`/v1/knowledge-bases/${kb_id}/index`)),
    },

    // --- Files in ------------------------------------------------------
    {
      name: "docai_list_files",
      title: "List files",
      description:
        "List files, optionally scoped to one knowledge base. Prefer docai_kb_index when you also want parse status and artifact links.",
      inputSchema: { kb_id: z.string().optional() },
      annotations: READ_ONLY,
      handler: async ({ kb_id }: Record<string, any>) =>
        ok(await client.get("/v1/files", { kb_id })),
    },
    {
      name: "docai_upload_file",
      title: "Upload a file",
      description:
        "Upload one local file into a knowledge base. Give an absolute path. Uploading does not parse it — call docai_parse_file next.",
      inputSchema: {
        path: z.string().describe("Absolute path on this machine."),
        kb_id: z.string(),
        folder_id: z.string().optional(),
      },
      handler: async ({ path, kb_id, folder_id }: Record<string, any>) => {
        // Read via node:fs rather than the Bun-only file API: the build
        // targets node and every install path runs `node dist/index.js`,
        // where that global does not exist.
        let bytes: Buffer;
        try {
          bytes = await readFile(path);
        } catch {
          throw new Error(`No file at ${path}`);
        }
        const form = new FormData();
        // Copy into a standalone Uint8Array: readFile can return a Buffer that
        // is a view into Node's shared pool, and handing File the raw .buffer
        // would send the whole pool.
        form.set("file", new File([new Uint8Array(bytes)], basename(path) || "upload"));
        form.set("kb_id", kb_id);
        if (folder_id) form.set("folder_id", folder_id);
        return ok(await client.upload("/v1/files", form));
      },
    },
    // --- Processing ----------------------------------------------------
    {
      name: "docai_parse_file",
      title: "Parse a file",
      description:
        "Queue a parse for one file. Returns a job; poll it with docai_job_status. Parsing costs credits per page.",
      inputSchema: { file_id: z.string() },
      handler: async ({ file_id }: Record<string, any>) =>
        ok(await client.post(`/v1/files/${file_id}/parse`, {})),
    },
    {
      name: "docai_parse_bulk",
      title: "Parse several files",
      description:
        "Queue parses for many files at once. This spends credits for every page of every file — call docai_credits first, tell the user the cost, and let them decide when the set is large.",
      inputSchema: { file_ids: z.array(z.string()).min(1) },
      handler: async ({ file_ids }: Record<string, any>) =>
        ok(await client.post("/v1/files/parse/bulk", { file_ids })),
    },
    {
      name: "docai_extract",
      title: "Extract structured data",
      description:
        "Run schema-based extraction on a parsed file. Pass schema_id from docai_list_schemas, or an inline schema. The file must be parsed first.",
      inputSchema: {
        file_id: z.string(),
        schema_id: z.string().optional(),
        schema: z.record(z.string(), z.unknown()).optional(),
      },
      handler: async ({ file_id, ...body }: Record<string, any>) =>
        ok(await client.post(`/v1/files/${file_id}/extract`, body)),
    },
    {
      name: "docai_extract_bulk",
      title: "Extract from several files",
      description:
        "Queue extraction for many files at once. Spends credits per file — call docai_credits first and confirm with the user when the set is large.",
      inputSchema: { file_ids: z.array(z.string()).min(1), schema_id: z.string().optional() },
      handler: async (args: Record<string, any>) =>
        ok(await client.post("/v1/files/extract/bulk", args)),
    },
    {
      name: "docai_classify",
      title: "Classify a document",
      description:
        "Classify a document and its pages into classes. Returns the classes and the per-page assignments.",
      inputSchema: { file_id: z.string(), classes: z.array(z.string()).optional() },
      handler: async ({ file_id, classes }: Record<string, any>) =>
        // API takes `labels: string[]` for plain names; `classes` there means {name,...} objects.
        ok(
          await client.post("/v1/classify/runs", {
            file_id,
            ...(classes?.length ? { labels: classes } : {}),
          }),
        ),
    },
    {
      name: "docai_split",
      title: "Split a document",
      description:
        "Split a PDF that holds several documents. With suggest_rules true it proposes split rules instead of running. A split run is queued — poll it with docai_operation_status.",
      inputSchema: {
        file_id: z.string(),
        suggest_rules: z.boolean().optional(),
        rules: z.array(z.record(z.string(), z.unknown())).optional(),
      },
      handler: async ({ suggest_rules, ...body }: Record<string, any>) =>
        ok(await client.post(suggest_rules ? "/v1/split/rules/suggest" : "/v1/split/runs", body)),
    },

    // --- Schemas -------------------------------------------------------
    {
      name: "docai_generate_schema",
      title: "Generate an extraction schema",
      description:
        "Generate a reusable extraction schema from a parsed document, so later extractions can reuse it by id.",
      inputSchema: { file_id: z.string(), title: z.string().optional() },
      handler: async (args: Record<string, any>) =>
        ok(await client.post("/v1/extract/schemas/generate", args)),
    },
    {
      name: "docai_list_schemas",
      title: "List extraction schemas",
      description: "List saved extraction schemas, so you can reuse one with docai_extract.",
      inputSchema: {},
      annotations: READ_ONLY,
      handler: async () => ok(await client.get("/v1/extract/schemas")),
    },

    // --- Status --------------------------------------------------------
    {
      name: "docai_job_status",
      title: "Parse or extract job status",
      description:
        "Check a parse or extract job. Set include_events true for the stage-by-stage log, which is what you need when a job failed and you want to know why.",
      inputSchema: {
        file_id: z.string(),
        job_id: z.string(),
        include_events: z.boolean().optional(),
      },
      annotations: READ_ONLY,
      handler: async ({ file_id, job_id, include_events }: Record<string, any>) =>
        ok(
          await client.get(`/v1/files/${file_id}/jobs/${job_id}${include_events ? "/events" : ""}`),
        ),
    },
    {
      name: "docai_operation_status",
      title: "Queued operation status",
      description:
        "Check a queued workflow such as a split or extract run. The output field stays null until status is completed.",
      inputSchema: { operation_id: z.string() },
      annotations: READ_ONLY,
      handler: async ({ operation_id }: Record<string, any>) =>
        ok(await client.get(`/v1/operations/${operation_id}`)),
    },

    // --- Read out ------------------------------------------------------
    {
      name: "docai_read_artifact",
      title: "Read a parsed artifact",
      description:
        "Read one artifact from a file's newest parse. result_md is the parsed markdown, result_json the extraction output, grounding_json the page coordinates.",
      inputSchema: {
        file_id: z.string(),
        key: z.enum(ARTIFACT_KEYS).describe("Which artifact to read."),
      },
      annotations: READ_ONLY,
      handler: async ({ file_id, key }: Record<string, any>) => {
        const listed = (await client.get(`/v1/files/${file_id}/artefacts`)) as {
          artifacts?: { id: string; created_at: string }[];
        };
        const newest = [...(listed.artifacts ?? [])].sort((a, b) =>
          String(b.created_at).localeCompare(String(a.created_at)),
        )[0];
        if (!newest) throw new Error(`No parse artifacts for file ${file_id}. Parse it first.`);
        return ok(await client.get(`/v1/artifacts/${newest.id}/${key}`));
      },
    },
    {
      name: "docai_get_segments",
      title: "Get document segments",
      description:
        "Segments of a parsed document with page coordinates, for citing an exact place in the source.",
      inputSchema: { file_id: z.string() },
      annotations: READ_ONLY,
      handler: async ({ file_id }: Record<string, any>) =>
        ok(await client.get(`/v1/files/${file_id}/segments`)),
    },

    // --- Search --------------------------------------------------------
    {
      name: "docai_search",
      title: "Search a knowledge base",
      description:
        "Full-text search over parsed evidence. Returns exact file and segment pointers to cite. It calls no model, so it costs no credits — prefer it over reading whole documents to find something.",
      inputSchema: {
        kb_id: z.string(),
        query: z.string(),
        limit: z.number().int().min(1).max(100).optional(),
        file_ids: z.array(z.string()).optional(),
        table_only: z.boolean().optional(),
      },
      annotations: READ_ONLY,
      handler: async ({ kb_id, ...body }: Record<string, any>) =>
        ok(await client.post(`/v1/knowledge-bases/${kb_id}/search`, body)),
    },

    // --- Account -------------------------------------------------------
    {
      name: "docai_credits",
      title: "Remaining credits",
      description:
        "Remaining credits and the monthly quota. Call this before any bulk operation so you can tell the user what it will cost before spending their money.",
      inputSchema: {},
      annotations: READ_ONLY,
      handler: async () => ok(await client.get("/v1/billing/credits")),
    },

    // --- Delete --------------------------------------------------------
    {
      name: "docai_delete_file",
      title: "Delete a file",
      description:
        "Soft delete. The file disappears from lists and indexes but the record is kept, and it can be restored afterwards.",
      inputSchema: { file_id: z.string() },
      handler: async ({ file_id }: Record<string, any>) =>
        ok(await client.del(`/v1/files/${file_id}`)),
    },
    {
      name: "docai_permanent_delete_file",
      title: "Permanently delete a file",
      description:
        "Removes the file, every version of it, and all parsed artifacts. This cannot be undone.",
      inputSchema: { file_id: z.string() },
      annotations: { destructiveHint: true },
      destructive: true,
      handler: async ({ file_id }: Record<string, any>) =>
        ok(await client.del(`/v1/files/${file_id}/permanent`)),
    },
    {
      name: "docai_delete_knowledge_base",
      title: "Delete a knowledge base",
      description:
        "Removes the knowledge base and every file inside it, including all parsed artifacts. This cannot be undone.",
      inputSchema: { kb_id: z.string() },
      annotations: { destructiveHint: true },
      destructive: true,
      handler: async ({ kb_id }: Record<string, any>) =>
        // The API requires this query param on top of the tool's own destructive
        // gate, or it 400s "confirmation_required" — client.del() has no query
        // param support, so it goes on the path.
        ok(await client.del(`/v1/knowledge-bases/${kb_id}?confirm_permanent=true`)),
    },
  ];
}
