import type { Failure, FailureCode, Handlers, IssuePanelApi, Observation } from "../../shared/api";
import type { Scenario } from "../../shared/models";
import { AppError } from "../shared/errors";
import type { ApiContract } from "../shared/types";
import { extractProjectKey } from "../utils/helpers";
import type { AnalysisService } from "../services/analysis.service";
import type { MitigationService } from "../services/mitigation.service";
import type { SimulationService } from "../services/simulation.service";
import type { StorageRepository } from "../repositories/storage.repository";
import {
  fromSharedContract,
  toSharedAnalysisResult,
  toSharedEvidence,
  toSharedFinding,
  toSharedSnapshot,
  toSharedTaskPreview,
} from "./member1.adapter";

function mapErrorCode(code: AppError["code"]): FailureCode {
  switch (code) {
    case "INVALID_INPUT":
    case "INVALID_CONTRACT":
      return "INVALID_INPUT";
    case "CONTRACT_NOT_FOUND":
    case "INSUFFICIENT_CONTEXT":
      return "PROPOSAL_REQUIRED";
    case "ANALYSIS_NOT_FOUND":
      return "SNAPSHOT_REQUIRED";
    case "STALE_ANALYSIS":
      return "STALE_ANALYSIS";
    case "ISSUE_NOT_FOUND":
    case "ACCESS_DENIED":
      return "RESOURCE_UNAVAILABLE";
    case "RATE_LIMITED":
      return "RATE_LIMITED";
    case "CONFLUENCE_UNAVAILABLE":
    case "GRAPH_UNAVAILABLE":
      return "INTEGRATION_UNAVAILABLE";
    default:
      return "INTERNAL_ERROR";
  }
}

function toFailure(err: unknown): Failure {
  if (err instanceof AppError) {
    const code = mapErrorCode(err.code);
    return {
      status: code === "PROPOSAL_REQUIRED" || code === "SNAPSHOT_REQUIRED" ? "INPUT_REQUIRED" : "ERROR",
      code,
      message: err.message,
      retryable: err.retryable,
    };
  }
  return {
    status: "ERROR",
    code: "INTERNAL_ERROR",
    message: "An unexpected internal error occurred.",
    retryable: false,
  };
}

function applyScenarioPreset(baseline: ApiContract, proposed: ApiContract, scenario: Scenario): ApiContract {
  if (scenario === "RESTORE_BASELINE") return structuredClone(baseline);
  const out = structuredClone(proposed);
  for (const [name, oldField] of Object.entries(baseline.response)) {
    const present = Object.hasOwn(out.response, name);
    if (scenario === "RESTORE_REMOVED_FIELDS" && !present) {
      out.response[name] = structuredClone(oldField);
    }
    if (scenario === "RESTORE_ORIGINAL_TYPES" && present && out.response[name]) {
      out.response[name] = { ...out.response[name]!, type: oldField.type };
    }
  }
  return out;
}

/**
 * Compatibility adapter matching Member 3's `src/shared/api.ts` (`IssuePanelApi`)
 * and `src/frontend/forgeClient.ts` wire contract without modifying frontend or shared files.
 */
export function createIssuePanelHandlers(deps: {
  storage: StorageRepository;
  analysisService: AnalysisService;
  simulationService: SimulationService;
  mitigationService: MitigationService;
}): Handlers<IssuePanelApi> {
  return {
    async getLatestAnalysis({ issueKey }) {
      try {
        const projectKey = extractProjectKey(issueKey);
        const latestId = await deps.storage.getLatestAnalysisId(projectKey, issueKey);
        if (!latestId) {
          return {
            status: "OK",
            data: null,
            coverage: { complete: true, missingSources: [], warnings: [] },
            truncated: false,
          };
        }
        const { analysis, snapshot } = await deps.analysisService.getAuthorizedBundle(latestId);
        if (!snapshot) {
          return {
            status: "OK",
            data: null,
            coverage: { complete: false, missingSources: ["SNAPSHOT"], warnings: ["Snapshot unavailable."] },
            truncated: false,
          };
        }
        const snap = toSharedSnapshot(analysis, snapshot);
        return {
          status: analysis.coverage.complete ? "OK" : "PARTIAL",
          data: snap,
          coverage: snap.result.coverage,
          truncated: false,
        };
      } catch (err) {
        return toFailure(err);
      }
    },

    async analyzeChange({ proposal }) {
      try {
        const result = await deps.analysisService.analyzeChange({
          issueKey: proposal.issueKey,
          proposedContract: fromSharedContract(proposal.proposed),
        });
        const { snapshot } = await deps.analysisService.getAuthorizedBundle(result.analysisId);
        const snap = snapshot
          ? toSharedSnapshot(result, snapshot)
          : {
              analysisId: null,
              issue: { id: "unknown", key: proposal.issueKey, version: result.createdAt },
              proposal,
              sourceRevisions: [],
              freshness: "CURRENT" as const,
              result: toSharedAnalysisResult(result),
            };
        return {
          status: result.coverage.complete ? "OK" : "PARTIAL",
          data: snap,
          coverage: snap.result.coverage,
          truncated: false,
        };
      } catch (err) {
        return toFailure(err);
      }
    },

    async getEvidence({ analysisId, findingId }) {
      try {
        const { analysis } = await deps.analysisService.getAuthorizedBundle(analysisId);
        const finding = analysis.findings.find((f) => f.id === findingId);
        if (!finding) {
          throw new AppError("INVALID_INPUT", `Finding '${findingId}' not found.`);
        }
        const idSet = new Set(finding.evidenceIds);
        const sources = analysis.evidence.filter((e) => idSet.has(e.id)).map(toSharedEvidence);
        const coverage = {
          complete: analysis.coverage.complete,
          missingSources: [...analysis.coverage.missingSources],
          warnings: [...analysis.coverage.warnings],
        };
        return {
          status: coverage.complete ? "OK" : "PARTIAL",
          data: { finding: toSharedFinding(finding), sources, coverage },
          coverage,
          truncated: false,
        };
      } catch (err) {
        return toFailure(err);
      }
    },

    async simulateChange({ analysisId, scenario }) {
      try {
        const { analysis, snapshot } = await deps.analysisService.getAuthorizedBundle(analysisId);
        if (!snapshot) {
          throw new AppError("ANALYSIS_NOT_FOUND", "Snapshot unavailable for simulation.");
        }
        const candidate = applyScenarioPreset(snapshot.existingContract, snapshot.proposedContract, scenario);
        const sim = await deps.simulationService.simulateChange({
          analysisId,
          scenarioName: scenario,
          proposedContract: candidate,
        });
        const coverage = {
          complete: sim.afterResult.coverage.complete,
          missingSources: [...sim.afterResult.coverage.missingSources],
          warnings: [...sim.afterResult.coverage.warnings],
        };
        return {
          status: coverage.complete ? "OK" : "PARTIAL",
          data: {
            mode: "SIMULATION",
            comparison: {
              before: toSharedAnalysisResult(analysis),
              after: toSharedAnalysisResult(sim.afterResult),
              resolved: sim.resolved.map(toSharedFinding),
              remaining: sim.remaining.map(toSharedFinding),
              introduced: sim.introduced.map(toSharedFinding),
              comparableCoverage: sim.comparableCoverage,
              riskReduction: sim.riskReduction,
            },
          },
          coverage,
          truncated: false,
        };
      } catch (err) {
        return toFailure(err);
      }
    },

    async prepareMitigation({ analysisId }) {
      try {
        const { analysis } = await deps.analysisService.getAuthorizedBundle(analysisId);
        const projectKey = extractProjectKey(analysis.issueKey);
        const previews = await deps.mitigationService.prepareMitigation({
          analysisId,
          destinationProjectKey: projectKey,
        });
        const coverage = {
          complete: analysis.coverage.complete,
          missingSources: [...analysis.coverage.missingSources],
          warnings: [...analysis.coverage.warnings],
        };
        return {
          status: coverage.complete ? "OK" : "PARTIAL",
          data: {
            tasks: previews.map(toSharedTaskPreview),
            approvalRequired: true,
            createdIssues: [],
          },
          coverage,
          truncated: false,
        };
      } catch (err) {
        return toFailure(err);
      }
    },

    async commitMitigation(): Promise<Observation<{ readonly createdIssueKeys: readonly string[] }>> {
      return {
        status: "ERROR",
        code: "INTEGRATION_UNAVAILABLE",
        message: "Server-issued approval token flow is pending joint integration with Member 3.",
        retryable: false,
      };
    },
  };
}
