import { createHash } from "node:crypto";
import { z } from "zod";
import { requestViewerGraph } from "../agents/forgeSdk.js";
import { GraphReadError } from "../integrations/teamwork-graph/client";
import { createTeamworkGraphProvider } from "../integrations/teamwork-graph/provider";
import { summarizeGraphError } from "../integrations/teamwork-graph/responseDiagnostics";
import type { GraphTransport } from "../integrations/teamwork-graph/types";
import { adaptMember1GraphProvider, composeBackend } from "./index";
import { storage } from "./integrations/forgeKvs.js";

const graphResponseMetadata = z.object({
  data: z.object({ jiraWorkItemHierarchy: z.object({ edges: z.array(z.unknown()).nullish() }).nullish() }).nullish(),
  errors: z.array(z.unknown()).optional(),
  extensions: z.object({
    request_id: z.string().regex(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i).optional(),
    tId: z.string().regex(/^[0-9a-f]{32}$/i).optional(),
  }).optional().catch(undefined),
});

export const graphTransport: GraphTransport = async (query, variables) => {
  const response = await requestViewerGraph(query, variables);
  if (response === null || typeof response !== "object" ||
      !("status" in response) || typeof response.status !== "number" ||
      !("json" in response) || typeof response.json !== "function") {
    throw new GraphReadError("Teamwork Graph returned an invalid HTTP response.");
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    console.info(JSON.stringify({ event: "teamwork-graph", kind: variables.kinds[0], httpStatus: response.status,
      response: "invalid-json" }));
    return { status: response.status, json: async () => { throw new GraphReadError("Teamwork Graph returned an invalid page."); } };
  }
  const parsed = graphResponseMetadata.safeParse(body);
  const errors = parsed.data?.errors ?? [];
  console.info(JSON.stringify({ event: "teamwork-graph", kind: variables.kinds[0], httpStatus: response.status,
    response: parsed.success ? "graphql" : "unrecognized",
    queryFingerprint: createHash("sha256").update(query).digest("hex").slice(0, 16),
    requestId: parsed.data?.extensions?.request_id, traceId: parsed.data?.extensions?.tId,
    errorCount: errors.length, errors: errors.slice(0, 8).map(summarizeGraphError),
    edgeCount: parsed.data?.data?.jiraWorkItemHierarchy?.edges?.length ?? null }));
  return { status: response.status, json: async () => body };
};

export function composeForgeBackend(graph?: { cloudId: string; budgetMs: number }, panelAccountId?: string) {
  return composeBackend({
    kvs: storage,
    ...(panelAccountId && { panelAccountId }),
    ...(graph && { teamworkGraph: jira => adaptMember1GraphProvider(createTeamworkGraphProvider({
      ...graph,
      issues: { async getJiraIssue(key) {
        const issue = await jira.getJiraIssue(key);
        return { id: issue.id, key: issue.key, version: issue.updatedAt };
      } },
      transport: graphTransport,
    })) }),
  });
}
