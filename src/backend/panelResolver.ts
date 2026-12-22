import Resolver from "@forge/resolver";
import { z } from "zod";
import { readForgeInstallation } from "../agents/forgeSdk.js";
import type { Failure, IssuePanelApi } from "../shared/api";
import { composeForgeBackend } from "./forgeRuntime";
import { getFindingEvidenceInputSchema, getIssueContextInputSchema, issueKeySchema, kvsIdSchema, parseApiContract } from "./validators/schemas";

const invalid: Failure = { status: "ERROR", code: "INVALID_INPUT", message: "Invalid panel request.", retryable: false };
const unavailable: Failure = { status: "ERROR", code: "RESOURCE_UNAVAILABLE", message: "Issue unavailable.", retryable: false };
const scenario = z.enum(["RESTORE_REMOVED_FIELDS", "RESTORE_ORIGINAL_TYPES", "RESTORE_BASELINE"]);
const simulation = z.strictObject({ analysisId: kvsIdSchema, scenario });
const installationContext = z.object({ cloudIds: z.array(z.string().optional()), remainingMs: z.number().min(0) });
const resolver = new Resolver();

function define<K extends keyof IssuePanelApi>(key: K, schema: z.ZodType<IssuePanelApi[K]["input"]>) {
  resolver.define(key, async ({ payload, context }) => {
    if (!context.accountId || context.accountType === "anonymous") return unavailable;
    const input = schema.safeParse(payload);
    if (!input.success) return invalid;
    const installation = installationContext.safeParse(readForgeInstallation());
    const cloudId = context.cloudId;
    if (!cloudId || !installation.success || !installation.data.cloudIds.includes(cloudId)) return unavailable;
    const backend = composeForgeBackend({ cloudId, budgetMs: Math.max(0, Math.min(4_000, installation.data.remainingMs - 750)) }, context.accountId);
    return backend.issuePanelHandlers[key](input.data);
  });
}

define("getIssueContext", getIssueContextInputSchema);
define("saveProjectConfiguration", z.strictObject({ issueKey: issueKeySchema, config: z.unknown() }));
define("getLatestAnalysis", getIssueContextInputSchema);
define("analyzeChange", z.strictObject({ proposal: z.strictObject({
  issueKey: issueKeySchema, baseline: z.unknown(), proposed: z.unknown(),
}) }).transform(({ proposal }, ctx) => {
  try {
    return { proposal: { issueKey: proposal.issueKey, baseline: parseApiContract(proposal.baseline), proposed: parseApiContract(proposal.proposed) } };
  } catch {
    ctx.addIssue({ code: "custom", message: "Invalid contract." });
    return z.NEVER;
  }
}));
define("getEvidence", getFindingEvidenceInputSchema);
define("simulateChange", simulation);
define("prepareMitigation", simulation.partial({ scenario: true }).transform(({ analysisId, scenario }) => ({
  analysisId, ...(scenario === undefined ? {} : { scenario }),
})));
define("commitMitigation", z.strictObject({
  selectedTaskIds: z.array(z.string().regex(/^[0-9a-f]{32}$/)).min(1).max(100), approvalId: z.uuid(),
}));

export const handler = resolver.getDefinitions();
