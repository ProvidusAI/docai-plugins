/// <reference types="bun" />
import { describe, expect, it } from "bun:test";
import { createClient } from "./client";
import { buildServer, destructiveEnabled } from "./server";

const ENV = { DOCAI_API_KEY: "k" } as NodeJS.ProcessEnv;
const client = createClient(ENV, (() =>
  Promise.resolve(Response.json({}))) as unknown as typeof fetch);

const DESTRUCTIVE = ["docai_permanent_delete_file", "docai_delete_knowledge_base"];

describe("destructiveEnabled", () => {
  it("is off unless explicitly turned on", () => {
    expect(destructiveEnabled({} as NodeJS.ProcessEnv)).toBe(false);
    expect(destructiveEnabled({ DOCAI_MCP_ALLOW_DESTRUCTIVE: "" } as NodeJS.ProcessEnv)).toBe(
      false,
    );
    expect(destructiveEnabled({ DOCAI_MCP_ALLOW_DESTRUCTIVE: "false" } as NodeJS.ProcessEnv)).toBe(
      false,
    );
  });

  it("accepts the values a person would actually type", () => {
    for (const value of ["true", "1", "yes", "TRUE"]) {
      expect(destructiveEnabled({ DOCAI_MCP_ALLOW_DESTRUCTIVE: value } as NodeJS.ProcessEnv)).toBe(
        true,
      );
    }
  });
});

describe("tool registration", () => {
  it("does not register destructive tools by default", () => {
    // Not registered, not registered-and-refusing: an agent cannot call a tool
    // it cannot see, and cannot argue its way past one that does not exist.
    const { toolNames } = buildServer(client, ENV);
    for (const name of DESTRUCTIVE) expect(toolNames).not.toContain(name);
  });

  it("registers them when the flag is set", () => {
    const { toolNames } = buildServer(client, {
      ...ENV,
      DOCAI_MCP_ALLOW_DESTRUCTIVE: "true",
    } as NodeJS.ProcessEnv);
    for (const name of DESTRUCTIVE) expect(toolNames).toContain(name);
  });

  it("always registers the safe tools", () => {
    const { toolNames } = buildServer(client, ENV);
    for (const name of ["docai_kb_index", "docai_search", "docai_credits", "docai_delete_file"]) {
      expect(toolNames).toContain(name);
    }
  });

  it("registers 20 tools by default and 22 with destructive enabled", () => {
    // Folder import/sync is web-app-only (decision 2026-08-24); the two
    // destructive deletes stay behind DOCAI_MCP_ALLOW_DESTRUCTIVE.
    expect(buildServer(client, ENV).toolNames.length).toBe(20);
    expect(
      buildServer(client, {
        ...ENV,
        DOCAI_MCP_ALLOW_DESTRUCTIVE: "1",
      } as NodeJS.ProcessEnv).toolNames.length,
    ).toBe(22);
  });

  it("prefixes every tool with docai_ so it cannot collide with another server", () => {
    for (const name of buildServer(client, ENV).toolNames) expect(name).toStartWith("docai_");
  });
});
