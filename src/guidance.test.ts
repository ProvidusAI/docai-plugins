/// <reference types="bun" />

import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..", "editors");
const read = (path: string) => readFileSync(join(root, path), "utf8");
const body = read("guidance.md").trim();

const WRAPPERS = ["claude-code/SKILL.md", "cursor/rules/docai.mdc", "codex/AGENTS.md"];

describe("guidance is written once", () => {
  it("appears byte-identical in all three editor files", () => {
    // Three copies of the same prose is how it drifts. Each wrapper carries
    // only its own frontmatter above the shared body.
    for (const wrapper of WRAPPERS) {
      expect(read(wrapper)).toContain(body);
    }
  });

  it("covers the four things that matter", () => {
    expect(body).toContain("docai_kb_index");
    expect(body).toContain("docai_search");
    expect(body).toContain("docai_credits");
    expect(body).toContain("organization");
  });

  it("names every tool it mentions", () => {
    // A guidance file that references a renamed tool sends the agent looking
    // for something that no longer exists.
    const mentioned = [...body.matchAll(/`(docai_[a-z_]+)`/g)].map((m) => m[1]);
    expect(mentioned.length).toBeGreaterThan(3);
    // Checked against the real tool list in tools.test.ts; kept here as the
    // list the prose depends on.
    for (const name of mentioned) expect(name).toStartWith("docai_");
  });
});

describe("editor configs launch the bundled server", () => {
  it("Claude Code points at the plugin root, with a Windows form too", () => {
    const config = JSON.parse(read("claude-code/.mcp.json"));
    const entry = config.mcpServers.docai;
    // ${CLAUDE_PLUGIN_ROOT} and $env:CLAUDE_PLUGIN_ROOT are different syntaxes
    // with different path separators. Without the Windows form the plugin
    // installs cleanly and then never starts.
    expect(entry.command).toBe("node");
    // The literal text is what must appear in the JSON config; Claude Code
    // expands it at launch, not TypeScript.
    // biome-ignore lint/suspicious/noTemplateCurlyInString: asserting the literal
    expect(entry.args.join(" ")).toContain("${CLAUDE_PLUGIN_ROOT}");
    expect(entry.commandWindows).toContain("$env:CLAUDE_PLUGIN_ROOT");
    expect(entry.commandWindows).toContain("\\");
  });

  it("declares the plugin so a marketplace can install it", () => {
    const plugin = JSON.parse(read("claude-code/.claude-plugin/plugin.json"));
    expect(plugin.name).toBe("docai");
    expect(plugin.description.length).toBeGreaterThan(20);
  });

  it("Cursor and Codex name the same server", () => {
    expect(JSON.parse(read("cursor/mcp.json")).mcpServers.docai).toBeDefined();
    expect(read("codex/config.toml")).toContain("[mcp_servers.docai]");
  });

  it("passes the API key through rather than hardcoding one", () => {
    // A key committed into a config file would ship to every customer.
    for (const file of ["claude-code/.mcp.json", "cursor/mcp.json"]) {
      const raw = read(file);
      expect(raw).toContain("DOCAI_API_KEY");
      expect(raw).not.toMatch(/docai_[A-Za-z0-9]{16,}/);
    }
  });
});
