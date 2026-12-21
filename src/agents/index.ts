import { z } from "zod";
import { GraphReadError } from "../integrations/teamwork-graph/client";
import type { GraphTransport } from "../integrations/teamwork-graph/types";
import { createForgeHandlers } from "./forgeHandlers";
import { readForgeInstallation, requestViewerGraph } from "./forgeSdk.js";

const installation = z.strictObject({
  installationId: z.string(),
  cloudIds: z.array(z.string().optional()),
  remainingMs: z.number().min(0),
});

const graphTransport: GraphTransport = async (query, variables) => {
  const response = await requestViewerGraph(query, variables);
  if (response === null || typeof response !== "object" ||
      !("status" in response) || typeof response.status !== "number" ||
      !("json" in response) || typeof response.json !== "function") {
    throw new GraphReadError("Teamwork Graph returned an invalid HTTP response.");
  }
  const readJson = response.json.bind(response);
  return { status: response.status, json: async (): Promise<unknown> => readJson() };
};

export const {
  investigateChange, discoverRelatedWork, getRegressionEvidence, simulateChange, prepareMitigation,
} = createForgeHandlers({
  installation: () => installation.parse(readForgeInstallation()),
  graphTransport,
  logger: { record: event => console.info(JSON.stringify(event)) },
});

export { createActions } from "./createActions";
