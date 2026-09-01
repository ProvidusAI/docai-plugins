#!/usr/bin/env bun
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createClient } from "./client";
import { buildServer } from "./server";

// stdout is the MCP transport — anything written there that is not a protocol
// message corrupts the stream. Diagnostics go to stderr.
const client = createClient();
const { server, toolNames } = buildServer(client);
console.error(`[docai-mcp] ${toolNames.length} tools against ${client.baseUrl}`);
await server.connect(new StdioServerTransport());
