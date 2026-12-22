import { requestViewerGraph } from "../agents/forgeSdk.js";
import { GraphReadError } from "../integrations/teamwork-graph/client";
import { createTeamworkGraphProvider } from "../integrations/teamwork-graph/provider";
import type { GraphTransport } from "../integrations/teamwork-graph/types";
import { adaptMember1GraphProvider, composeBackend } from "./index";
import { storage } from "./integrations/forgeKvs.js";

export const graphTransport: GraphTransport = async (query, variables) => {
  const response = await requestViewerGraph(query, variables);
  if (response === null || typeof response !== "object" ||
      !("status" in response) || typeof response.status !== "number" ||
      !("json" in response) || typeof response.json !== "function") {
    throw new GraphReadError("Teamwork Graph returned an invalid HTTP response.");
  }
  const readJson = response.json.bind(response);
  return { status: response.status, json: async (): Promise<unknown> => readJson() };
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
