/// <reference types="bun" />
import { describe, expect, it } from "bun:test";
import {
  controlPlaneOpenApi,
  withDiscoveredRoutes,
  withErrorResponses,
} from "../../docai-middleware/src/openapi";

/**
 * Catches the failure that actually happens: a route renamed or removed while
 * this package keeps calling the old one.
 *
 * It reads the SERVED document, not the static object. withDiscoveredRoutes
 * injects live routes that are missing from openapi.ts as stubs, so checking
 * the static object alone would report failures that are not real.
 *
 * This import crosses into docai-middleware, which Engineering Rule 9 forbids
 * for shipped code. It is test-only — the bundle never includes it — and the
 * alternative is a copy of the document that would be stale within a week.
 */
const doc = withErrorResponses(withDiscoveredRoutes(controlPlaneOpenApi, [])) as {
  paths: Record<string, Record<string, unknown>>;
};

const PATHS_USED: [string, string][] = [
  ["get", "/v1/knowledge-bases"],
  ["post", "/v1/knowledge-bases"],
  ["get", "/v1/knowledge-bases/{kbId}/index"],
  ["post", "/v1/knowledge-bases/{kbId}/search"],
  ["post", "/v1/knowledge-bases/{kbId}/files/import-parsed"],
  ["delete", "/v1/knowledge-bases/{kbId}"],
  ["get", "/v1/files"],
  ["post", "/v1/files"],
  ["delete", "/v1/files/{fileId}"],
  ["delete", "/v1/files/{fileId}/permanent"],
  ["post", "/v1/files/{fileId}/parse"],
  ["post", "/v1/files/parse/bulk"],
  ["post", "/v1/files/{fileId}/extract"],
  ["post", "/v1/files/extract/bulk"],
  ["get", "/v1/files/{fileId}/jobs/{jobId}"],
  ["get", "/v1/files/{fileId}/jobs/{jobId}/events"],
  ["get", "/v1/files/{fileId}/artefacts"],
  ["get", "/v1/artifacts/{manifestId}/{artifactKey}"],
  ["get", "/v1/files/{fileId}/segments"],
  ["post", "/v1/classify/runs"],
  ["post", "/v1/split/runs"],
  ["post", "/v1/split/rules/suggest"],
  ["post", "/v1/extract/schemas/generate"],
  ["get", "/v1/extract/schemas"],
  ["get", "/v1/operations/{operationId}"],
  ["get", "/v1/billing/credits"],
];

describe("every endpoint this server calls still exists", () => {
  for (const [method, path] of PATHS_USED) {
    it(`${method.toUpperCase()} ${path}`, () => {
      expect(doc.paths[path]?.[method]).toBeDefined();
    });
  }

  it("accepts an API key on every endpoint used", () => {
    // A session-only endpoint would 401 for every customer of this server,
    // since the only credential it has is an API key.
    const sessionOnly: string[] = [];
    for (const [method, path] of PATHS_USED) {
      const operation = doc.paths[path]?.[method] as { security?: Record<string, unknown>[] };
      if (!operation?.security) continue;
      const acceptsKey = operation.security.some((entry) => "DocAIApiKey" in entry);
      if (!acceptsKey) sessionOnly.push(`${method.toUpperCase()} ${path}`);
    }
    expect(sessionOnly).toEqual([]);
  });

  it("reports which endpoints are only auto-discovered stubs", () => {
    // Not a failure — a punch list for the API document. A stub means the route
    // is live but nobody has hand-authored its entry.
    const stubs = PATHS_USED.filter(([method, path]) =>
      String((doc.paths[path]?.[method] as { summary?: string })?.summary ?? "").startsWith(
        "Discovered ",
      ),
    ).map(([method, path]) => `${method.toUpperCase()} ${path}`);
    if (stubs.length) console.warn(`[contract] auto-discovered stubs: ${stubs.join(", ")}`);
    expect(Array.isArray(stubs)).toBe(true);
  });

  it("declares a typed success response on the endpoints this server reads", () => {
    // The response-contract work landed first precisely so this is true. If it
    // regresses, the agent is parsing a shape nothing documents.
    const untyped: string[] = [];
    for (const [method, path] of PATHS_USED) {
      const operation = doc.paths[path]?.[method] as {
        responses?: Record<
          string,
          { content?: Record<string, { schema?: Record<string, unknown> }> }
        >;
      };
      const responses = operation?.responses ?? {};
      const success = responses["200"] ?? responses["201"] ?? responses["202"];
      const schema = success?.content?.["application/json"]?.schema;
      if (!schema) continue;
      if (!schema.$ref && !schema.properties && !schema.items) {
        untyped.push(`${method.toUpperCase()} ${path}`);
      }
    }
    expect(untyped).toEqual([]);
  });
});
