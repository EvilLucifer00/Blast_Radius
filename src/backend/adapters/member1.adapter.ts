import type {
  AnalysisResult as SharedAnalysisResult,
  ApiContract as SharedApiContract,
  AuthorizedIssue,
  Comparison as SharedComparison,
  EvidenceReference as SharedEvidenceRef,
  EvidenceResult as SharedEvidenceResult,
  Finding as SharedFinding,
  JiraRelatedWork,
  Proposal as SharedProposal,
  RelatedWorkResult,
  Severity as SharedSeverity,
  Snapshot as SharedSnapshot,
  TaskPreview as SharedTaskPreview,
} from "../../shared/models";
import type {
  BackendPort,
  TeamworkGraphProvider as SharedTeamworkGraphProvider,
} from "../../shared/ports";
import { runAnalysisEngines } from "../engines/pipeline";
import { runSimulation } from "../engines/simulation.engine";
import type {
  RelatedWorkItem,
  TeamworkGraphProvider as BackendTeamworkGraphProvider,
} from "../integrations/teamworkGraph.interface";
import type { JiraClient } from "../integrations/jira.client";
import type { StorageRepository } from "../repositories/storage.repository";
import { AppError } from "../shared/errors";
import type {
  AnalysisContext,
  AnalysisResult,
  ApiContract,
  ContractField,
  Evidence,
  FieldType,
  Finding,
  HttpMethod,
  MitigationTaskPreview,
  Severity,
} from "../shared/types";
import { extractProjectKey, graphEvidenceId, nowIso } from "../utils/helpers";
import type { AnalysisService } from "../services/analysis.service";
import type { ContextService } from "../services/context.service";
import type { MitigationService } from "../services/mitigation.service";

const VALID_FIELD_TYPES = new Set<string>(["string", "number", "integer", "boolean", "object", "array"]);
const VALID_METHODS = new Set<string>(["GET", "POST", "PUT", "PATCH", "DELETE"]);

export function toSharedSeverity(severity: Severity): SharedSeverity {
  return severity.toLowerCase() as SharedSeverity;
}

export function fromSharedContract(contract: SharedApiContract): ApiContract {
  const method = (VALID_METHODS.has(contract.method) ? contract.method : "POST") as HttpMethod;
  const convertFields = (dict: Readonly<Record<string, { type: string; required: boolean; nullable?: boolean; deprecated?: boolean }>>) => {
    const out: Record<string, ContractField> = {};
    for (const [k, v] of Object.entries(dict)) {
      const fType = (VALID_FIELD_TYPES.has(v.type) ? v.type : "string") as FieldType;
      const entry: ContractField = { type: fType, required: v.required };
      if (v.nullable !== undefined) entry.nullable = v.nullable;
      if (v.deprecated !== undefined) entry.deprecated = v.deprecated;
      out[k] = entry;
    }
    return out;
  };
  return {
    id: contract.id,
    serviceId: contract.serviceId,
    version: contract.version,
    endpoint: contract.endpoint,
    method,
    request: convertFields(contract.request),
    response: convertFields(contract.response),
  };
}

export function toSharedContract(contract: ApiContract): SharedApiContract {
  const convertFields = (dict: Record<string, ContractField>) => {
    const out: Record<string, { type: string; required: boolean; nullable?: boolean; deprecated?: boolean }> = {};
    for (const [k, v] of Object.entries(dict)) {
      const entry: { type: string; required: boolean; nullable?: boolean; deprecated?: boolean } = {
        type: v.type,
        required: v.required,
      };
      if (v.nullable !== undefined) entry.nullable = v.nullable;
      if (v.deprecated !== undefined) entry.deprecated = v.deprecated;
      out[k] = entry;
    }
    return out;
  };
  return {
    id: contract.id,
    serviceId: contract.serviceId,
    endpoint: contract.endpoint,
    method: contract.method,
    version: contract.version,
    request: convertFields(contract.request),
    response: convertFields(contract.response),
  };
}

export function toSharedEvidence(ev: Evidence): SharedEvidenceRef {
  const configured = ev.source === "CONTRACT" || ev.source === "DEMO";
  return {
    id: ev.id,
    source: ev.source,
    sourceId: configured ? `${ev.source}:${ev.id}` : ev.sourceId,
    version: ev.version ?? "unversioned",
    title: ev.title,
    ...((ev.source === "TEAMWORK_GRAPH" || (ev.source === "JIRA" && ev.id.startsWith("jira-link:"))) && {
      retrievedAt: ev.retrievedAt,
      ...(ev.url && { href: ev.url }),
    }),
  };
}

export function toSharedFinding(f: Finding): SharedFinding {
  return {
    id: f.id,
    fingerprint: f.fingerprint,
    type: f.type,
    severity: toSharedSeverity(f.severity),
    confidence: f.confidence,
    serviceId: f.serviceId,
    ...(f.consumerId !== undefined ? { consumerId: f.consumerId } : {}),
    ...(f.field !== undefined ? { field: f.field } : {}),
    evidenceIds: [...f.evidenceIds],
    recommendation: f.recommendation,
  };
}

export function toSharedAnalysisResult(result: AnalysisResult): SharedAnalysisResult {
  const breakdown: Record<string, number | null> = {};
  for (const [k, v] of Object.entries(result.risk.breakdown)) {
    breakdown[k] = v ?? null;
  }
  for (const missingKey of result.risk.missing) {
    breakdown[missingKey] = null;
  }
  return {
    risk: {
      score: result.risk.score,
      level: result.risk.level,
      breakdown,
      evaluatedWeight: result.risk.evaluatedWeight,
    },
    recommendation: result.risk.recommendation,
    summary: `${result.summary.confirmedBreaks} confirmed break(s), ${result.summary.potentialImpacts} potential downstream impact(s), ${result.summary.decisionViolations} decision violation(s) across ${result.summary.affectedServices} affected service(s).`,
    coverage: {
      complete: result.coverage.complete,
      missingSources: [...result.coverage.missingSources],
      warnings: [...result.coverage.warnings],
    },
    findings: result.findings.map(toSharedFinding),
    evidence: result.evidence.map(toSharedEvidence),
  };
}

export function toSharedSnapshot(
  analysis: AnalysisResult,
  snapshot: AnalysisContext,
  freshness: "CURRENT" | "STALE" = "CURRENT",
): SharedSnapshot {
  const result = toSharedAnalysisResult(analysis);
  const revisions = new Map(result.evidence.map(({ sourceId, version }) => [sourceId, version]));
  revisions.set(snapshot.issue.key, snapshot.issue.updatedAt);
  return {
    analysisId: analysis.analysisId || null,
    issue: {
      id: snapshot.issue.id,
      key: snapshot.issue.key,
      version: snapshot.issue.updatedAt,
    },
    proposal: {
      issueKey: snapshot.issue.key,
      baseline: toSharedContract(snapshot.existingContract),
      proposed: toSharedContract(snapshot.proposedContract),
    },
    sourceRevisions: [...revisions].map(([sourceId, version]) => ({ sourceId, version })),
    freshness,
    result,
  };
}

export function toSharedTaskPreview(preview: MitigationTaskPreview): SharedTaskPreview {
  return {
    title: preview.title,
    destination: preview.destinationProjectKey,
    findingIds: [...preview.findingIds],
    ...(preview.consumerId !== undefined ? { owner: preview.consumerId } : {}),
  };
}

/** Bridge Member 1's TeamworkGraphProvider into Member 2's context.service interface. */
export function adaptMember1GraphProvider(
  provider: SharedTeamworkGraphProvider,
): BackendTeamworkGraphProvider {
  async function getRelatedWork(issueKey: string) {
    const result = await provider.getRelatedWorkItems(issueKey);
    return { complete: result.complete, warnings: result.warnings, retrievedAt: result.retrievedAt, items: result.items.map(item => ({
      key: item.ari, title: `${item.relationship}: ${item.title}`,
      ...(item.issueKey && { url: `/browse/${encodeURIComponent(item.issueKey)}` }),
    })) };
  }
  return {
    getRelatedWork,
    async getRelatedWorkItems(issueKey: string): Promise<RelatedWorkItem[]> { return (await getRelatedWork(issueKey)).items; },
    async getDevelopmentArtifacts(): Promise<[]> {
      return [];
    },
  };
}

/**
 * Implements Member 1's read-only `BackendPort` using Member 2's authorized services.
 * Never persists or writes Jira issues.
 */
export function createMember1BackendPort(deps: {
  jira: JiraClient;
  storage: StorageRepository;
  contextService: ContextService;
  analysisService: AnalysisService;
  mitigationService: MitigationService;
  now?: () => string;
}): BackendPort {
  const getNow = deps.now ?? nowIso;

  return {
    async getJiraIssue(issueKey: string): Promise<AuthorizedIssue> {
      const issue = await deps.jira.getJiraIssue(issueKey);
      return { id: issue.id, key: issue.key, version: issue.updatedAt };
    },

    async getJiraIssueLinks(issueKey) {
      const issue = await deps.jira.getJiraIssue(issueKey);
      if (issue.key !== issueKey) throw new AppError("ACCESS_DENIED", "Issue unavailable.");
      const links = issue.links.filter(link => link.key !== issue.key && link.type.trim());
      const keys = [...new Set(links.map(link => link.key))];
      const visibleIssues = await deps.jira.getLinkedIssues(keys.slice(0, 25));
      const visibleByKey = new Map(visibleIssues.map(item => [item.key, item]));
      const items = new Map<string, JiraRelatedWork>();
      for (const link of links) {
        const linked = visibleByKey.get(link.key);
        if (!linked) continue;
        const relationship = link.type.trim().slice(0, 128);
        items.set(JSON.stringify([linked.key, relationship, link.direction]), {
          issueKey: linked.key, title: linked.summary.trim().slice(0, 240) || linked.key,
          relationship, direction: link.direction, source: "JIRA",
        });
      }
      return { items: [...items.values()].slice(0, 75), truncated: keys.length > 25 || items.size > 75 };
    },

    async getLatestAuthorizedAnalysis(issueKey: string): Promise<SharedSnapshot | null> {
      const projectKey = extractProjectKey(issueKey);
      const latestId = await deps.storage.getLatestAnalysisId(projectKey, issueKey);
      if (!latestId) return null;
      const { analysis, snapshot } = await deps.analysisService.getAuthorizedBundle(latestId, true);
      if (!snapshot) return null;
      return toSharedSnapshot(analysis, snapshot);
    },

    async getAuthorizedSnapshot(analysisId: string): Promise<SharedSnapshot> {
      const { analysis, snapshot } = await deps.analysisService.getAuthorizedBundle(analysisId, true);
      if (!snapshot) {
        throw new AppError("ANALYSIS_NOT_FOUND", `Snapshot for '${analysisId}' is unavailable.`);
      }
      return toSharedSnapshot(analysis, snapshot);
    },

    async getCurrentProposal(issueKey: string): Promise<SharedProposal | null> {
      const projectKey = extractProjectKey(issueKey);
      const latestId = await deps.storage.getLatestAnalysisId(projectKey, issueKey);
      if (!latestId) return null;
      const { snapshot } = await deps.analysisService.getAuthorizedBundle(latestId);
      if (!snapshot) return null;
      return {
        issueKey,
        baseline: toSharedContract(snapshot.existingContract),
        proposed: toSharedContract(snapshot.proposedContract),
      };
    },

    async analyzeReadOnly(proposal: SharedProposal, graph: RelatedWorkResult): Promise<SharedSnapshot> {
      const proposed = fromSharedContract(proposal.proposed);
      const createdAt = getNow();
      const context = await deps.contextService.collectAnalysisContext({
        issueKey: proposal.issueKey,
        proposedContract: proposed,
        retrievedAt: createdAt,
      });

      // Attach graph relationships from Member 1's single lookup as context evidence
      for (const item of graph.items) {
        context.evidence.push({
          id: graphEvidenceId(item.ari, item.relationship),
          source: "TEAMWORK_GRAPH",
          sourceId: item.ari,
          title: `${item.relationship}: ${item.title}`,
          retrievedAt: graph.retrievedAt,
          ...(item.issueKey && { url: `/browse/${encodeURIComponent(item.issueKey)}` }),
        });
      }
      if (!graph.complete) {
        context.warnings.push(...graph.warnings);
        context.unavailableSources.push("TEAMWORK_GRAPH");
      } else {
        context.unavailableSources = context.unavailableSources.filter(source => source !== "TEAMWORK_GRAPH");
        context.warnings = context.warnings.filter(warning => warning !== "Teamwork Graph provider is not configured (optional source).");
      }

      const result = runAnalysisEngines(context, { analysisId: "", now: createdAt });
      return toSharedSnapshot(result, context);
    },

    async getAuthorizedEvidence(analysisId: string, findingId: string): Promise<SharedEvidenceResult> {
      const { analysis } = await deps.analysisService.getAuthorizedBundle(analysisId, true);
      const finding = analysis.findings.find((f) => f.id === findingId);
      if (!finding) {
        throw new AppError("INVALID_INPUT", `Finding '${findingId}' not found.`);
      }
      const evIds = new Set(finding.evidenceIds);
      const sources = analysis.evidence.filter((e) => evIds.has(e.id)).map(toSharedEvidence);
      return {
        finding: toSharedFinding(finding),
        sources,
        coverage: {
          complete: analysis.coverage.complete,
          missingSources: [...analysis.coverage.missingSources],
          warnings: [...analysis.coverage.warnings],
        },
      };
    },

    async simulateReadOnly(snapshot: SharedSnapshot, candidate: SharedApiContract): Promise<SharedComparison> {
      if (!snapshot.analysisId) {
        throw new AppError("INVALID_INPUT", "Saved analysisId is required for simulation.");
      }
      const { analysis, snapshot: storedCtx } = await deps.analysisService.getAuthorizedBundle(
        snapshot.analysisId,
        true,
      );
      if (!storedCtx) {
        throw new AppError("INSUFFICIENT_CONTEXT", "Snapshot unavailable for simulation.");
      }
      const sim = runSimulation({
        baseContext: storedCtx,
        beforeResult: analysis,
        proposedContract: fromSharedContract(candidate),
        scenarioName: "Agent simulation",
        simulationId: `SIM-RO-${analysis.analysisId}`,
        now: getNow(),
      });
      return {
        before: toSharedAnalysisResult(analysis),
        after: toSharedAnalysisResult(sim.afterResult),
        resolved: sim.resolved.map(toSharedFinding),
        remaining: sim.remaining.map(toSharedFinding),
        introduced: sim.introduced.map(toSharedFinding),
        comparableCoverage: sim.comparableCoverage,
        riskReduction: sim.riskReduction,
      };
    },

    async prepareReadOnly(snapshot: SharedSnapshot, candidate?: SharedApiContract): Promise<readonly SharedTaskPreview[]> {
      if (!snapshot.analysisId) {
        throw new AppError("INVALID_INPUT", "Saved analysisId is required for mitigation preview.");
      }
      const projectKey = extractProjectKey(snapshot.issue.key);
      const previews = await deps.mitigationService.prepareMitigation({
        analysisId: snapshot.analysisId,
        destinationProjectKey: projectKey,
        ...(candidate && { candidate: fromSharedContract(candidate) }),
      });
      return previews.map(toSharedTaskPreview);
    },
  };
}
