# DocAI MCP Server

A local MCP server that gives a coding agent access to DocAI knowledge bases —
upload, parse, extract, classify, split, and search.

## Install

**Claude Code** — one command, no key in a config file:

```
/plugin marketplace add ProvidusAI/docai-plugins
/plugin install docai
```

**Cursor** — add to `.cursor/mcp.json`. **Codex** — add to `~/.codex/config.toml`.
Both snippets are in `editors/`.

## Configuration

| Variable | Required | Default |
|---|---|---|
| `DOCAI_API_KEY` | yes | — |
| `DOCAI_BASE_URL` | no | `https://api.providus.ai` |
| `DOCAI_MCP_ALLOW_DESTRUCTIVE` | no | unset — permanent deletes are not registered at all |

On-prem customers set `DOCAI_BASE_URL` to their own instance. Everything else
is identical.

## Tools

23 tools, all over the public `/v1` API. `docai_kb_index` is the entry point:
it returns a whole knowledge base with parse status and artifact links in one
call. `docai_search` is full-text search over parsed evidence and calls no
model, so it costs nothing.

Two tools are hidden unless `DOCAI_MCP_ALLOW_DESTRUCTIVE` is set:
`docai_permanent_delete_file` and `docai_delete_knowledge_base`. They are
skipped at registration rather than registered and refusing — an agent cannot
call a tool it cannot see.

## Security

**A DocAI API key is organization-root and bypasses RBAC.** Anyone holding it
can read and write every knowledge base in the organization, and there is no
read-only or per-knowledge-base key today. Scoped keys and a browser login flow
are Phase 2.

The key is never written to a log or an error message. Errors carry status,
endpoint, and the API's stable error code.

## Distribution

Not published to npm. `bun run build` produces `dist/index.js`, a single node
bundle, which is copied into the public `ProvidusAI/docai-plugins` repo along
with `editors/`. The bundle targets **node**, not bun: customers running Claude
Code already have node, and requiring bun would be a new install for them.

Design: `docs/superpowers/specs/2026-08-19-docai-mcp-server-design.md`
