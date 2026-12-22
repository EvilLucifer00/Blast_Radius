import type { Failure, FailureCode, Handlers, IssuePanelApi } from "../../shared/api";
import type { Scenario } from "../../shared/models";
import { resolveScenario } from "../../agents/scenarioResolver";
import { AppError } from "../shared/errors";
import type { ApiContract } from "../shared/types";
import { extractProjectKey } from "../utils/helpers";
import type { AnalysisService } from "../services/analysis.service";
import type { ContextService } from "../services/context.service";
import type { ConfigurationService } from "../services/configuration.service";
import { parseProjectConfig } from "../validators/schemas";
import type { JiraClient } from "../integrations/jira.client";
import type { createMitigationApprovals } from "../services/mitigationApproval.service";
import type { MitigationService } from "../services/mitigation.service";
import type { SimulationService } from "../services/simulation.service";
import type { StorageRepository } from "../repositories/storage.repository";
import { toPanelGraph } from "./issuePanelGraph";
import {
  toSharedContract,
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
  return fromSharedContract(resolveScenario(toSharedContract(baseline), toSharedContract(proposed), scenario).candidate);
}

/**
 * Compatibility adapter matching Member 3's `src/shared/api.ts` (`IssuePanelApi`)
 * and `src/frontend/forgeClient.ts` wire contract without modifying frontend or shared files.
 */
export function createIssuePanelHandlers(deps: {
  storage: StorageRepository;
  jira: JiraClient;
  contextService: ContextService;
  configService: ConfigurationService;
  analysisService: AnalysisService;
  simulationService: SimulationService;
  mitigationService: MitigationService;
  approvals?: ReturnType<typeof createMitigationApprovals>;
}): Handlers<IssuePanelApi> {
  async function getCandidate(analysisId: string, scenario?: Scenario) {
    if (!scenario) return undefined;
    const { snapshot } = await deps.analysisService.getAuthorizedBundle(analysisId);
    if (!snapshot) throw new AppError("ANALYSIS_NOT_FOUND", "Snapshot unavailable for simulation.");
    return applyScenarioPreset(snapshot.existingContract, snapshot.proposedContract, scenario);
  }
  return {
    async saveProjectConfiguration({ issueKey, config }) {
      try {
        const issue = await deps.jira.getJiraIssue(issueKey);
        const parsed = parseProjectConfig(config);
        if (issue.key !== issueKey || parsed.projectKey !== issue.projectKey) {
          throw new AppError("INVALID_INPUT", "Configuration must match the current Jira project.");
        }
        const saved = await deps.configService.saveConfiguration(parsed);
        return { status: "OK", data: { projectKey: saved.projectKey },
          coverage: { complete: true, missingSources: [], warnings: [] }, truncated: false };
      } catch (error) {
        return toFailure(error);
      }
    },
    async getIssueContext({ issueKey }) {
      try {
        const issue = await deps.jira.getJiraIssue(issueKey);
        if (issue.key !== issueKey) throw new AppError("ACCESS_DENIED", "Issue unavailable.");
        const canConfigure = await deps.jira.hasProjectAdminPermission(issue.projectKey).catch(() => false);
        const data = { issueKey, title: issue.summary || issue.key, canEdit: false, canCreate: !!deps.approvals, canConfigure };
        try {
          const context = await deps.contextService.collectAnalysisContext({ issueKey, retrievedAt: new Date().toISOString() });
          const baseline = toSharedContract(context.existingContract);
          return { status: "OK", data: { ...data, canEdit: true, proposal: { issueKey, baseline, proposed: baseline } },
            coverage: { complete: true, missingSources: [], warnings: [] }, truncated: false };
        } catch (error) {
          if (!(error instanceof AppError) || !["INSUFFICIENT_CONTEXT", "CONTRACT_NOT_FOUND"].includes(error.code)) throw error;
          return { status: "PARTIAL", data, coverage: { complete: false, missingSources: ["BASELINE"], warnings: [] }, truncated: false };
        }
      } catch (error) {
        return toFailure(error);
      }
    },
    async getLatestAnalysis({ issueKey }) {
      try {
        const issue = await deps.jira.getJiraIssue(issueKey);
        if (issue.key !== issueKey) throw new AppError("ACCESS_DENIED", "Issue unavailable.");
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
        const snap = toSharedSnapshot(analysis, snapshot, issue.updatedAt === snapshot.issue.updatedAt ? "CURRENT" : "STALE");
        return {
          status: analysis.coverage.complete ? "OK" : "PARTIAL",
          data: { ...snap, graph: toPanelGraph(analysis), generatedAt: analysis.createdAt },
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
          proposedContract: proposal.proposed,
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
          data: { ...snap, graph: toPanelGraph(result), generatedAt: result.createdAt },
          coverage: snap.result.coverage,
          truncated: false,
        };
      } catch (err) {
        return toFailure(err);
      }
    },

    async getEvidence({ analysisId, findingId }) {
      try {
        const { analysis } = await deps.analysisService.getAuthorizedBundle(analysisId, true);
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
            candidate: toSharedContract(sim.proposedContract),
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

    async prepareMitigation({ analysisId, scenario }) {
      try {
        const { analysis } = await deps.analysisService.getAuthorizedBundle(analysisId);
        const projectKey = extractProjectKey(analysis.issueKey);
        const candidate = await getCandidate(analysisId, scenario);
        const previews = await deps.mitigationService.prepareMitigation({
          analysisId,
          destinationProjectKey: projectKey,
          ...(candidate && { candidate }),
        });
        const approval = await deps.approvals?.issue({ analysisId, destinationProjectKey: projectKey,
          ...(scenario && { scenario }),
        }, previews);
        const coverage = {
          complete: analysis.coverage.complete,
          missingSources: [...analysis.coverage.missingSources],
          warnings: [...analysis.coverage.warnings],
        };
        return {
          status: coverage.complete ? "OK" : "PARTIAL",
          data: {
            tasks: previews.map(task => ({ ...toSharedTaskPreview(task), id: task.taskRef, description: task.description })),
            ...(approval && { approval }),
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

    async commitMitigation({ approvalId, selectedTaskIds }) {
      if (!deps.approvals) return { status: "ERROR", code: "INTEGRATION_UNAVAILABLE", message: "Mitigation approval is unavailable.", retryable: false };
      try {
        const data = await deps.approvals.commit(approvalId, selectedTaskIds, async approval => {
          const candidate = await getCandidate(approval.analysisId, approval.scenario);
          return deps.mitigationService.createMitigationTasks({ analysisId: approval.analysisId,
            destinationProjectKey: approval.destinationProjectKey, taskRefs: selectedTaskIds, ...(candidate && { candidate }),
          });
        });
        const complete = !data.failed.length && !data.unknown.length;
        return { status: complete ? "OK" : "PARTIAL", data, truncated: false,
          coverage: { complete, warnings: [], missingSources: [] },
        };
      } catch (error) {
        return toFailure(error);
      }
    },
  };
}
