import { runAnalysisEngines } from "../engines/pipeline";
import type { StorageRepository } from "../repositories/storage.repository";
import { AppError } from "../shared/errors";
import type {
  AnalysisContext,
  AnalysisResult,
  Evidence,
  GraphDTO,
  HistoryItem,
} from "../shared/types";
import {
  createAnalysisId,
  extractProjectKey,
  nowIso,
  parseIssueKeyFromAnalysisId,
  sha256Hex,
} from "../utils/helpers";
import { parseApiContract, parseIssueKey, parseKvsId } from "../validators/schemas";
import type { AuthorizationService } from "./authorization.service";
import type { ContextService } from "./context.service";

export interface AuthorizedAnalysisBundle {
  analysis: AnalysisResult;
  snapshot: AnalysisContext | null;
  projectKey: string;
  issueKey: string;
}

export interface AnalysisService {
  analyzeChange(input: { issueKey: string; proposedContract: unknown }): Promise<AnalysisResult>;
  getAnalysis(analysisId: string): Promise<AnalysisResult>;
  getAuthorizedBundle(analysisId: string, requireFresh?: boolean): Promise<AuthorizedAnalysisBundle>;
  getImpactGraph(analysisId: string): Promise<GraphDTO>;
  getFindingEvidence(analysisId: string, findingId: string): Promise<Evidence[]>;
  getHistory(issueKey: string, cursor?: string): Promise<{ items: HistoryItem[]; nextCursor: string | null }>;
  revalidateChange(analysisId: string): Promise<AnalysisResult>;
}

export function createAnalysisService(params: {
  contextService: ContextService;
  storage: StorageRepository;
  auth: AuthorizationService;
  now?: () => string;
}): AnalysisService {
  const { contextService, storage, auth } = params;
  const getNow = params.now ?? nowIso;

  async function analyzeChange(input: { issueKey: string; proposedContract: unknown }): Promise<AnalysisResult> {
    const issueKey = parseIssueKey(input.issueKey);
    const proposedContract = parseApiContract(input.proposedContract);
    const projectKey = extractProjectKey(issueKey);
    const createdAt = getNow();
    const analysisId = createAnalysisId(issueKey, Date.parse(createdAt));

    const context = await contextService.collectAnalysisContext({
      issueKey,
      proposedContract,
      retrievedAt: createdAt,
    });

    const result = runAnalysisEngines(context, { analysisId, now: createdAt });
    const persisted = await storage.saveAnalysis(projectKey, result, context);

    if (!persisted.persisted || persisted.warnings.length > 0) {
      return {
        ...result,
        coverage: {
          ...result.coverage,
          warnings: [...new Set([...result.coverage.warnings, ...persisted.warnings])].sort((a, b) =>
            a.localeCompare(b),
          ),
        },
      };
    }

    return result;
  }

  async function getAuthorizedBundle(rawAnalysisId: string, requireFresh = false): Promise<AuthorizedAnalysisBundle> {
    const analysisId = parseKvsId(rawAnalysisId, "analysisId");
    const parsed = parseIssueKeyFromAnalysisId(analysisId);
    if (!parsed) {
      throw new AppError("ANALYSIS_NOT_FOUND", `Analysis '${analysisId}' was not found.`, false);
    }

    // Confirm user can read the source Jira issue BEFORE returning stored data
    await auth.assertCanReadIssue(parsed.issueKey);

    const analysis = await storage.getAnalysis(parsed.projectKey, parsed.issueKey, analysisId);
    if (!analysis) {
      throw new AppError("ANALYSIS_NOT_FOUND", `Analysis '${analysisId}' was not found.`, false);
    }

    // Confirm user can read every Confluence page cited as evidence
    await Promise.all([auth.assertCanReadEvidencePages(analysis.evidence), auth.assertCanReadGraphEvidence(analysis.evidence)]);

    const snapshot = await storage.getSnapshot(parsed.projectKey, analysisId);
    if (requireFresh && snapshot) {
      await auth.assertFreshSources(parsed.issueKey, snapshot.issue.updatedAt, analysis.evidence);
      if (snapshot.configurationRevision) {
        const current = await storage.getConfig(parsed.projectKey);
        if (!current || sha256Hex(JSON.stringify(current)) !== snapshot.configurationRevision) {
          throw new AppError("STALE_ANALYSIS", "The project configuration changed. Run analysis again.");
        }
      }
    }
    return {
      analysis,
      snapshot,
      projectKey: parsed.projectKey,
      issueKey: parsed.issueKey,
    };
  }

  async function getAnalysis(analysisId: string): Promise<AnalysisResult> {
    return (await getAuthorizedBundle(analysisId)).analysis;
  }

  async function getImpactGraph(analysisId: string): Promise<GraphDTO> {
    return (await getAuthorizedBundle(analysisId)).analysis.graph;
  }

  async function getFindingEvidence(analysisId: string, rawFindingId: string): Promise<Evidence[]> {
    const findingId = parseKvsId(rawFindingId, "findingId");
    const { analysis } = await getAuthorizedBundle(analysisId);
    const finding = analysis.findings.find((f) => f.id === findingId);
    if (!finding) {
      throw new AppError("INVALID_INPUT", `Finding '${findingId}' not found in analysis '${analysisId}'.`, false);
    }
    const idSet = new Set(finding.evidenceIds);
    return analysis.evidence.filter((e) => idSet.has(e.id));
  }

  async function getHistory(
    rawIssueKey: string,
    cursor?: string,
  ): Promise<{ items: HistoryItem[]; nextCursor: string | null }> {
    const issueKey = parseIssueKey(rawIssueKey);
    await auth.assertCanReadIssue(issueKey);
    const projectKey = extractProjectKey(issueKey);
    return storage.listHistory(projectKey, issueKey, cursor);
  }

  async function revalidateChange(analysisId: string): Promise<AnalysisResult> {
    const { snapshot, issueKey } = await getAuthorizedBundle(analysisId);
    if (!snapshot) {
      throw new AppError(
        "INSUFFICIENT_CONTEXT",
        `Snapshot for analysis '${analysisId}' is unavailable for revalidation.`,
        false,
      );
    }
    return analyzeChange({
      issueKey,
      proposedContract: snapshot.proposedContract,
    });
  }

  return {
    analyzeChange,
    getAnalysis,
    getAuthorizedBundle,
    getImpactGraph,
    getFindingEvidence,
    getHistory,
    revalidateChange,
  };
}
