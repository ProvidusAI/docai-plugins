---
name: docai
description: Use when working with documents in DocAI — parsing, searching, extracting structured data, or building a knowledge base.
---

<!-- Body below is shared with cursor/rules/docai.mdc and codex/AGENTS.md.
     Edit editors/guidance.md, not this copy — guidance.test.ts enforces it. -->

## Working with DocAI

DocAI parses documents into grounded, citable artifacts. These tools reach the
user's own knowledge bases.

**Start at the index.** `docai_kb_index` returns every file in a knowledge base
with its parse status and artifact links in one call. Use it before anything
else. Do not list files and then fetch each one — that is slower and tells you
less.

**Search before you read.** `docai_search` runs full-text search over parsed
evidence and returns exact file and segment pointers. It calls no model, so it
costs the user nothing. Reading whole documents to find one clause wastes
context and money; search first, then read only what you need.

**Check credits before bulk work.** Parsing and extraction cost credits per
page. `docai_parse_bulk` and `docai_extract_bulk` can
spend a lot at once. Call `docai_credits` first, tell the user what the
operation will cost, and let them decide.

**An API key is the whole organization.** DocAI API keys are not scoped — one
key can read and write every knowledge base the organization has. Treat every
write as production. Ask before deleting anything, and never delete to tidy up
unless the user asked for it.
