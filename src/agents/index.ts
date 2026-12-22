import { z } from "zod";
import { composeForgeBackend, graphTransport } from "../backend/forgeRuntime";
import { createForgeHandlers } from "./forgeHandlers";
import { readForgeInstallation } from "./forgeSdk.js";

const installation = z.strictObject({
  installationId: z.string(),
  cloudIds: z.array(z.string().optional()),
  remainingMs: z.number().min(0),
});

export const {
  investigateChange, discoverRelatedWork, getRegressionEvidence, simulateChange, prepareMitigation,
} = createForgeHandlers({
  installation: () => installation.parse(readForgeInstallation()),
  graphTransport,
  bindBackend: () => composeForgeBackend().member1BackendPort,
  logger: { record: event => console.info(JSON.stringify(event)) },
});

export { createActions } from "./createActions";
