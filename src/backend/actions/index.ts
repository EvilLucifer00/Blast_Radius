import { diffContracts } from "../engines/contract.engine";
import type { BackendServices } from "../resolvers/index";
import type { ApiResponse } from "../shared/contracts";
import { AppError, toSafeError } from "../shared/errors";
import type { AnalysisResult } from "../shared/types";
import { createRequestId } from "../utils/helpers";
import { defaultLogger } from "../utils/logger";
import { parseApiContract, parseIssueKey, parseKvsId, parseProjectKey } from "../validators/schemas";

const MAX_ACTION_FINDINGS = 10;

function parseContractJson(jsonText: unknown): unknown {
  if (typeof jsonText !== "string" || !jsonText.trim()) {
    throw new AppError("INVALID_CONTRACT", "proposedContractJson must be a non-empty JSON string.");
  }
  try {
    return JSON.parse(jsonText) as unknown;
  } catch {
    throw new AppError("INVALID_CONTRACT", "proposedContractJson is not valid JSON.");
  }
}

function summarizeForAction(result: AnalysisResult) {
  return {
    analysisId: result.analysisId,
    issueKey: result.issueKey,
    serviceId: result.serviceId,
    status: result.status,
    risk: result.risk,
    summary: result.summary,
    coverage: result.coverage,
    findings: result.findings.slice(0, MAX_ACTION_FINDINGS),
    totalFindings: result.findings.length,
    truncated: result.findings.length > MAX_ACTION_FINDINGS,
  };
}

/**
 * Read-only action handlers for Member 1 / Rovo integration (Section 11).
 * No action creates Jira issues.
 */
export function createBackendActions(services: BackendServices) {
  const logger = services.logger ?? defaultLogger;

  async function wrap<T>(event: string, fn: () => Promise<T>): Promise<ApiResponse<T>> {
    const requestId = createRequestId();
    const start = Date.now();
    try {
      const data = await fn();
      logger.info({ event, requestId, durationMs: Date.now() - start });
      return { success: true, data, requestId };
    } catch (err) {
      const safe = toSafeError(err);
      logger.warn({ event, requestId, code: safe.code, durationMs: Date.now() - start });
      return { success: false, error: safe, requestId };
    }
  }

  return {
    getChangeContext: (input: { issueKey: unknown }) =>
      wrap("action.getChangeContext", async () => {
        const issueKey = parseIssueKey(input.issueKey);
        const { issue, service } = await services.contextService.getIssueContext(issueKey);
        return { issue, service };
      }),

    analyzeImpact: (input: { issueKey: unknown; proposedContractJson: unknown }) =>
      wrap("action.analyzeImpact", async () => {
        const issueKey = parseIssueKey(input.issueKey);
        const proposedContract = parseApiContract(parseContractJson(input.proposedContractJson));
        const result = await services.analysisService.analyzeChange({ issueKey, proposedContract });
        return summarizeForAction(result);
      }),

    getDependencies: (input: { analysisId: unknown }) =>
      wrap("action.getDependencies", async () => {
        const analysisId = parseKvsId(input.analysisId, "analysisId");
        const { analysis } = await services.analysisService.getAuthorizedBundle(analysisId);
        return {
          analysisId: analysis.analysisId,
          graph: analysis.graph,
          risk: analysis.risk,
          summary: analysis.summary,
          coverage: analysis.coverage,
        };
      }),

    getEvidence: (input: { analysisId: unknown; findingId: unknown }) =>
      wrap("action.getEvidence", async () => {
        const analysisId = parseKvsId(input.analysisId, "analysisId");
        const findingId = parseKvsId(input.findingId, "findingId");
        const { analysis } = await services.analysisService.getAuthorizedBundle(analysisId);
        const evidence = await services.analysisService.getFindingEvidence(analysisId, findingId);
        return {
          analysisId,
          findingId,
          evidence,
          risk: analysis.risk,
          summary: analysis.summary,
          coverage: analysis.coverage,
        };
      }),

    compareContracts: (input: { analysisId: unknown; proposedContractJson: unknown }) =>
      wrap("action.compareContracts", async () => {
        const analysisId = parseKvsId(input.analysisId, "analysisId");
        const proposedContract = parseApiContract(parseContractJson(input.proposedContractJson));
        const { analysis, snapshot } = await services.analysisService.getAuthorizedBundle(analysisId);
        if (!snapshot) {
          throw new AppError("INSUFFICIENT_CONTEXT", "Snapshot unavailable for contract comparison.");
        }
        const diffs = diffContracts(snapshot.existingContract, proposedContract);
        return {
          analysisId,
          diffs,
          risk: analysis.risk,
          summary: analysis.summary,
          coverage: analysis.coverage,
        };
      }),

    checkDecisions: (input: { analysisId: unknown }) =>
      wrap("action.checkDecisions", async () => {
        const analysisId = parseKvsId(input.analysisId, "analysisId");
        const { analysis } = await services.analysisService.getAuthorizedBundle(analysisId);
        const violations = analysis.findings.filter((f) => f.type === "DECISION_VIOLATION");
        return {
          analysisId,
          findings: violations.slice(0, MAX_ACTION_FINDINGS),
          totalFindings: violations.length,
          appliedExceptions: analysis.appliedExceptions,
          risk: analysis.risk,
          summary: analysis.summary,
          coverage: analysis.coverage,
        };
      }),

    simulateChange: (input: {
      analysisId: unknown;
      scenarioName: unknown;
      proposedContractJson: unknown;
    }) =>
      wrap("action.simulateChange", async () => {
        const analysisId = parseKvsId(input.analysisId, "analysisId");
        if (typeof input.scenarioName !== "string" || !input.scenarioName.trim()) {
          throw new AppError("INVALID_INPUT", "scenarioName is required.");
        }
        const proposedContract = parseApiContract(parseContractJson(input.proposedContractJson));
        const sim = await services.simulationService.simulateChange({
          analysisId,
          scenarioName: input.scenarioName,
          proposedContract,
        });
        return {
          simulationId: sim.simulationId,
          analysisId: sim.analysisId,
          scenarioName: sim.scenarioName,
          before: sim.before,
          after: sim.after,
          comparableCoverage: sim.comparableCoverage,
          riskReduction: sim.riskReduction,
          resolved: sim.resolved.slice(0, MAX_ACTION_FINDINGS),
          introduced: sim.introduced.slice(0, MAX_ACTION_FINDINGS),
          remaining: sim.remaining.slice(0, MAX_ACTION_FINDINGS),
          risk: sim.afterResult.risk,
          summary: sim.afterResult.summary,
          coverage: sim.afterResult.coverage,
        };
      }),

    generateMitigationPlan: (input: { analysisId: unknown; destinationProjectKey: unknown }) =>
      wrap("action.generateMitigationPlan", async () => {
        const analysisId = parseKvsId(input.analysisId, "analysisId");
        const destinationProjectKey = parseProjectKey(input.destinationProjectKey);
        const { analysis } = await services.analysisService.getAuthorizedBundle(analysisId);
        // Preview only — NEVER creates Jira issues
        const previews = await services.mitigationService.prepareMitigation({
          analysisId,
          destinationProjectKey,
        });
        return {
          analysisId,
          approvalRequired: true as const,
          createdIssues: [] as const,
          tasks: previews.slice(0, MAX_ACTION_FINDINGS),
          totalTasks: previews.length,
          risk: analysis.risk,
          summary: analysis.summary,
          coverage: analysis.coverage,
        };
      }),

    revalidateChange: (input: { analysisId: unknown }) =>
      wrap("action.revalidateChange", async () => {
        const analysisId = parseKvsId(input.analysisId, "analysisId");
        const result = await services.analysisService.revalidateChange(analysisId);
        return summarizeForAction(result);
      }),
  };
}
