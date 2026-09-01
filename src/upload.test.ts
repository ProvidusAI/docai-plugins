/// <reference types="bun" />
/**
 * docai_upload_file must work on Node, not just Bun.
 *
 * The handler called `Bun.file(path)`. `bun build --target=node` does not
 * polyfill Bun's globals, so that identifier survived into dist/index.js, and
 * every install path runs the server with `node dist/index.js` — so the first
 * upload threw `ReferenceError: Bun is not defined`. Reported by QA 2026-08-28
 * as the issue that blocks the whole workflow.
 *
 * A note on what these tests can and cannot prove. This suite runs under
 * `bun test`, where `Bun` is a non-configurable, non-writable global — it
 * cannot be deleted or shadowed, so no test here can reproduce the Node
 * failure behaviourally. That is exactly why the bug shipped: a green suite
 * under Bun says nothing about Node.
 *
 * So the regression guard is static: "no source file references a Bun-only
 * global". It is the test that actually fails on the bug. The behavioural
 * tests below pin the upload contract (filename, bytes, fields) so a portable
 * rewrite cannot quietly send the wrong thing.
 */

import { describe, expect, it } from "bun:test";
import { mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DocaiClient } from "./client";
import { buildTools } from "./tools";

function uploadRecorder() {
  const calls: { path: string; form: FormData }[] = [];
  const client = {
    baseUrl: "https://api.providus.ai",
    upload: async (path: string, form: FormData) => {
      calls.push({ path, form });
      return { id: "file-1" };
    },
  } as unknown as DocaiClient;
  const tool = buildTools(client).find((t) => t.name === "docai_upload_file");
  if (!tool) throw new Error("no docai_upload_file tool");
  return { tool, calls };
}

async function tempFile(name: string, body: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "docai-upload-"));
  const path = join(dir, name);
  await writeFile(path, body);
  return path;
}

describe("runtime portability guard", () => {
  // The one test that fails on the reported bug. Keep it.
  // It scans raw text, so it trips on prose mentioning the API too — that
  // is deliberate: a simple guard beats a comment-stripping one.
  it("no source file references a Bun-only global", async () => {
    const dir = new URL(".", import.meta.url).pathname;
    const names = (await readdir(dir)).filter((n) => n.endsWith(".ts") && !n.endsWith(".test.ts"));
    const offenders: string[] = [];
    for (const name of names) {
      const text = await readFile(join(dir, name), "utf8");
      if (/(^|[^\w.])Bun\./.test(text)) offenders.push(name);
    }
    expect(offenders).toEqual([]);
  });
});

describe("docai_upload_file contract", () => {
  it("sends the file bytes under its own filename", async () => {
    const path = await tempFile("quotation.pdf", "%PDF-1.4 stub");
    const { tool, calls } = uploadRecorder();
    await tool.handler({ path, kb_id: "kb-1" });

    expect(calls).toHaveLength(1);
    expect(calls[0].path).toBe("/v1/files");
    const form = calls[0].form;
    expect(form.get("kb_id")).toBe("kb-1");
    const sent = form.get("file") as File;
    expect(sent).toBeInstanceOf(Blob);
    // filename must survive, or the API stores an unnamed blob
    expect(sent.name).toBe("quotation.pdf");
    expect(await sent.text()).toBe("%PDF-1.4 stub");
  });

  it("passes folder_id through when given", async () => {
    const path = await tempFile("a.pdf", "x");
    const { tool, calls } = uploadRecorder();
    await tool.handler({ path, kb_id: "kb-1", folder_id: "folder-9" });
    expect(calls[0].form.get("folder_id")).toBe("folder-9");
  });

  it("omits folder_id when not given", async () => {
    const path = await tempFile("a.pdf", "x");
    const { tool, calls } = uploadRecorder();
    await tool.handler({ path, kb_id: "kb-1" });
    expect(calls[0].form.get("folder_id")).toBeNull();
  });

  it("reports a missing file clearly rather than crashing", async () => {
    const { tool, calls } = uploadRecorder();
    const missing = join(tmpdir(), "docai-does-not-exist-12345.pdf");
    await expect(tool.handler({ path: missing, kb_id: "kb-1" })).rejects.toThrow(/No file at/);
    expect(calls).toHaveLength(0);
  });
});
