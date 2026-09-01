import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { DocaiClient } from "./client";
import { buildTools } from "./tools";

export function destructiveEnabled(env: NodeJS.ProcessEnv): boolean {
  return ["true", "1", "yes"].includes(String(env.DOCAI_MCP_ALLOW_DESTRUCTIVE ?? "").toLowerCase());
}

/**
 * Destructive tools are skipped at registration rather than registered and
 * refusing. An agent cannot call a tool it cannot see, and cannot argue its way
 * past one that does not exist.
 */
export function buildServer(client: DocaiClient, env: NodeJS.ProcessEnv = process.env) {
  const server = new McpServer({ name: "docai", version: "0.1.0" });
  const allowDestructive = destructiveEnabled(env);
  const toolNames: string[] = [];

  for (const tool of buildTools(client)) {
    if (tool.destructive && !allowDestructive) continue;
    server.registerTool(
      tool.name,
      {
        title: tool.title,
        description: tool.description,
        inputSchema: tool.inputSchema,
        annotations: tool.annotations,
      },
      tool.handler as never,
    );
    toolNames.push(tool.name);
  }

  return { server, toolNames };
}
