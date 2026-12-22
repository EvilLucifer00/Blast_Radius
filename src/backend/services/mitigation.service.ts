import type { CreateIssueTypeMeta, JiraClient } from "../integrations/jira.client";
import type { StorageRepository } from "../repositories/storage.repository";
import { AppError, toSafeError } from "../shared/errors";
import type {
  AnalysisResult,
  ApiContract,
  Finding,
  MitigationRecord,
  MitigationTaskPreview,
  MitigationTaskResult,
  Severity,
} from "../shared/types";
import { buildOperationId, nowIso } from "../utils/helpers";
import { parseProjectKey } from "../validators/schemas";
import type { AnalysisService } from "./analysis.service";
import { runSimulation } from "../engines/simulation.engine";

const SEVERITY_PRIORITY_MAP: Record<Severity, string> = {
  CRITICAL: "Highest",
  HIGH: "High",
  MEDIUM: "Medium",
  LOW: "Low",
};

const SYSTEM_SUPPLIED_FIELD_KEYS = new Set([
  "project",
  "issuetype",
  "summary",
  "description",
  "labels",
  "priority",
]);

function buildPreviews(
  analysis: AnalysisResult,
  destinationProjectKey: string,
): MitigationTaskPreview[] {
  const decisionViolations = analysis.findings.filter((f) => f.type === "DECISION_VIOLATION");
  const previews: MitigationTaskPreview[] = [];

  for (const finding of analysis.findings) {
    if (finding.type === "CONTRACT_BREAK") {
      const coveredDecisions = decisionViolations.filter(
        (d) => d.serviceId === finding.serviceId && (d.field === undefined || d.field === finding.field),
      );
      const findingIds = [...new Set([finding.id, ...coveredDecisions.map((d) => d.id)])].sort();
      const evidenceIds = [
        ...new Set([...finding.evidenceIds, ...coveredDecisions.flatMap((d) => d.evidenceIds)]),
      ].sort();

      const operationId = buildOperationId(
        analysis.issueKey,
        finding.fingerprint,
        destinationProjectKey,
        "CONTRACT_BREAK",
      );
      const target = finding.consumerId ?? finding.serviceId;
      const fieldSuffix = finding.field ? ` (${finding.field})` : "";
      const decisionNote =
        coveredDecisions.length > 0
          ? `\nCovered decision violations: ${coveredDecisions.map((d) => d.title).join("; ")}`
          : "";

      const preview: MitigationTaskPreview = {
        taskRef: operationId,
        operationId,
        fingerprint: finding.fingerprint,
        type: "CONTRACT_BREAK",
        title: `[BlastRadius] Mitigate break for ${target}${fieldSuffix}`,
        description: [
          `Source issue: ${analysis.issueKey}`,
          `Analysis ID: ${analysis.analysisId}`,
          `Finding: ${finding.description}`,
          `Recommendation: ${finding.recommendation}`,
          `Confidence: ${finding.confidence}`,
          `Evidence IDs: ${evidenceIds.join(", ") || "none"}`,
        ].join("\n") + decisionNote,
        sourceIssueKey: analysis.issueKey,
        destinationProjectKey,
        priority: finding.severity,
        findingIds,
        evidenceIds,
        serviceId: finding.serviceId,
      };
      if (finding.consumerId) preview.consumerId = finding.consumerId;
      previews.push(preview);
    } else if (finding.type === "STALE_TEST") {
      const operationId = buildOperationId(
        analysis.issueKey,
        finding.fingerprint,
        destinationProjectKey,
        "STALE_TEST",
      );
      const evidenceIds = [...new Set(finding.evidenceIds)].sort();
      previews.push({
        taskRef: operationId,
        operationId,
        fingerprint: finding.fingerprint,
        type: "STALE_TEST",
        title: `[BlastRadius] Refresh stale test evidence (${finding.title})`,
        description: [
          `Source issue: ${analysis.issueKey}`,
          `Analysis ID: ${analysis.analysisId}`,
          `Finding: ${finding.description}`,
          `Recommendation: ${finding.recommendation}`,
          `Evidence IDs: ${evidenceIds.join(", ") || "none"}`,
        ].join("\n"),
        sourceIssueKey: analysis.issueKey,
        destinationProjectKey,
        priority: finding.severity,
        findingIds: [finding.id],
        evidenceIds,
        serviceId: finding.serviceId,
      });
    }
  }

  return previews.sort((a, b) => a.fingerprint.localeCompare(b.fingerprint));
}

function chooseIssueType(meta: readonly CreateIssueTypeMeta[]): CreateIssueTypeMeta {
  const taskType = meta.find((m) => m.name.toLowerCase() === "task");
  const chosen = taskType ?? meta[0];
  if (!chosen) {
    throw new AppError("INSUFFICIENT_CONTEXT", "Destination project has no creatable issue types.", false);
  }
  const unfillable = chosen.fields.filter(
    (f) => f.required && !f.hasDefaultValue && !SYSTEM_SUPPLIED_FIELD_KEYS.has(f.key),
  );
  if (unfillable.length > 0) {
    throw new AppError(
      "INSUFFICIENT_CONTEXT",
      `Destination issue type '${chosen.name}' requires unsupported fields: ${unfillable.map((f) => f.name).join(", ")}.`,
      false,
    );
  }
  return chosen;
}

function resolvePriorityName(meta: CreateIssueTypeMeta, severity: Severity): string | undefined {
  const priorityField = meta.fields.find((f) => f.key === "priority");
  if (!priorityField?.allowedValues || priorityField.allowedValues.length === 0) {
    return undefined;
  }
  const preferred = SEVERITY_PRIORITY_MAP[severity];
  const exact = priorityField.allowedValues.find(
    (v) => v.name && v.name.toLowerCase() === preferred.toLowerCase(),
  );
  return exact?.name;
}

export interface MitigationService {
  prepareMitigation(input: {
    analysisId: string;
    destinationProjectKey: string;
    candidate?: ApiContract;
  }): Promise<MitigationTaskPreview[]>;
  createMitigationTasks(input: {
    analysisId: string;
    destinationProjectKey: string;
    taskRefs: readonly string[];
    candidate?: ApiContract;
  }): Promise<MitigationTaskResult[]>;
}

export function createMitigationService(params: {
  analysisService: AnalysisService;
  jira: JiraClient;
  storage: StorageRepository;
  now?: () => string;
}): MitigationService {
  const { analysisService, jira, storage } = params;
  const getNow = params.now ?? nowIso;

  async function prepareMitigation(input: {
    analysisId: string;
    destinationProjectKey: string;
    candidate?: ApiContract;
  }): Promise<MitigationTaskPreview[]> {
    const destinationProjectKey = parseProjectKey(input.destinationProjectKey);
    const { analysis, snapshot } = await analysisService.getAuthorizedBundle(input.analysisId, true);
    if (!snapshot) {
      throw new AppError(
        "INSUFFICIENT_CONTEXT",
        `Stored snapshot for analysis '${analysis.analysisId}' is unavailable for mitigation preview.`,
        false,
      );
    }

    const selected = input.candidate ? runSimulation({ baseContext: snapshot, beforeResult: analysis,
      proposedContract: input.candidate, scenarioName: "Mitigation alternative", simulationId: "preview", now: analysis.createdAt,
    }).afterResult : analysis;
    return buildPreviews({ ...selected, analysisId: analysis.analysisId }, destinationProjectKey);
  }

  async function createMitigationTasks(input: {
    analysisId: string;
    destinationProjectKey: string;
    taskRefs: readonly string[];
    candidate?: ApiContract;
  }): Promise<MitigationTaskResult[]> {
    const destinationProjectKey = parseProjectKey(input.destinationProjectKey);
    const { analysis, snapshot, projectKey } = await analysisService.getAuthorizedBundle(input.analysisId, true);
    if (!snapshot) {
      throw new AppError(
        "INSUFFICIENT_CONTEXT",
        `Stored snapshot for analysis '${analysis.analysisId}' is unavailable for mitigation.`,
        false,
      );
    }

    // Rebuild task previews exclusively on server from stored analysis
    const selected = input.candidate ? runSimulation({ baseContext: snapshot, beforeResult: analysis,
      proposedContract: input.candidate, scenarioName: "Mitigation alternative", simulationId: "preview", now: analysis.createdAt,
    }).afterResult : analysis;
    const previews = buildPreviews({ ...selected, analysisId: analysis.analysisId }, destinationProjectKey);
    const previewByRef = new Map(previews.map((p) => [p.taskRef, p]));

    // Validate requested refs before calling create metadata
    const requestedRefs = [...new Set(input.taskRefs)];
    for (const ref of requestedRefs) {
      if (!previewByRef.has(ref)) {
        throw new AppError(
          "INVALID_INPUT",
          `Unknown mitigation taskRef '${ref}' for analysis '${analysis.analysisId}'.`,
          false,
        );
      }
    }

    // Read create metadata and link types once
    const createMeta = await jira.getCreateIssueMetadata(destinationProjectKey);
    const issueType = chooseIssueType(createMeta);
    const linkTypes = await jira.getIssueLinkTypes();
    const linkTypeName =
      linkTypes.find((lt) => lt.name.toLowerCase() === "relates")?.name ??
      linkTypes[0]?.name ??
      "Relates";

    const results: MitigationTaskResult[] = [];

    for (const ref of requestedRefs) {
      const preview = previewByRef.get(ref)!;
      const label = `br-op-${preview.operationId}`;
      const existing = await storage.getMitigation(projectKey, preview.operationId);

      // Already linked — idempotent no-op
      if (existing?.state === "LINKED" && existing.createdIssueKey) {
        results.push({
          taskRef: ref,
          operationId: preview.operationId,
          state: "LINKED",
          issueKey: existing.createdIssueKey,
          alreadyExisted: true,
        });
        continue;
      }

      // Already created, only link failed previously — retry link ONLY
      if (existing?.state === "CREATED" && existing.createdIssueKey) {
        try {
          await jira.linkIssues({
            typeName: linkTypeName,
            inwardIssueKey: analysis.issueKey,
            outwardIssueKey: existing.createdIssueKey,
          });
          const updated: MitigationRecord = {
            ...existing,
            state: "LINKED",
            updatedAt: getNow(),
          };
          delete updated.lastError;
          await storage.updateMitigation(projectKey, updated);
          results.push({
            taskRef: ref,
            operationId: preview.operationId,
            state: "LINKED",
            issueKey: existing.createdIssueKey,
            alreadyExisted: true,
          });
        } catch (err) {
          const safe = toSafeError(err);
          await storage.updateMitigation(projectKey, {
            ...existing,
            updatedAt: getNow(),
            lastError: safe.message,
          });
          results.push({
            taskRef: ref,
            operationId: preview.operationId,
            state: "CREATED",
            issueKey: existing.createdIssueKey,
            alreadyExisted: true,
            error: safe,
          });
        }
        continue;
      }

      // Previously uncertain or currently creating — never recreate automatically
      if (existing && (existing.state === "UNCERTAIN" || existing.state === "CREATING")) {
        // Check label search once in case indexing caught up
        const found = await jira.searchIssues(`labels = "${label}"`, ["summary", "labels"], 1);
        const match = found[0];
        if (match) {
          const createdRecord: MitigationRecord = {
            ...existing,
            state: "CREATED",
            createdIssueKey: match.key,
            updatedAt: getNow(),
          };
          await storage.updateMitigation(projectKey, createdRecord);
          try {
            await jira.linkIssues({
              typeName: linkTypeName,
              inwardIssueKey: analysis.issueKey,
              outwardIssueKey: match.key,
            });
            await storage.updateMitigation(projectKey, {
              ...createdRecord,
              state: "LINKED",
              updatedAt: getNow(),
            });
            results.push({
              taskRef: ref,
              operationId: preview.operationId,
              state: "LINKED",
              issueKey: match.key,
              alreadyExisted: true,
            });
          } catch (linkErr) {
            results.push({
              taskRef: ref,
              operationId: preview.operationId,
              state: "CREATED",
              issueKey: match.key,
              alreadyExisted: true,
              error: toSafeError(linkErr),
            });
          }
          continue;
        }

        results.push({
          taskRef: ref,
          operationId: preview.operationId,
          state: existing.state,
          alreadyExisted: true,
          error: {
            code: "MITIGATION_PENDING",
            message: "Previous creation attempt is pending or uncertain. Verify in Jira before retrying.",
            retryable: false,
          },
        });
        continue;
      }

      // Atomic reservation with FAIL_IF_EXISTS
      const pendingRecord: MitigationRecord = {
        operationId: preview.operationId,
        analysisId: analysis.analysisId,
        sourceIssueKey: analysis.issueKey,
        destinationProjectKey,
        fingerprint: preview.fingerprint,
        type: preview.type,
        state: "PENDING",
        label,
        updatedAt: getNow(),
      };
      const reserved = await storage.reserveMitigation(projectKey, pendingRecord);
      if (!reserved) {
        results.push({
          taskRef: ref,
          operationId: preview.operationId,
          state: "PENDING",
          alreadyExisted: true,
          error: {
            code: "MITIGATION_PENDING",
            message: "Mitigation task reservation already exists for this operation.",
            retryable: false,
          },
        });
        continue;
      }

      // Transition PENDING -> CREATING
      const creatingRecord: MitigationRecord = {
        ...pendingRecord,
        state: "CREATING",
        updatedAt: getNow(),
      };
      await storage.updateMitigation(projectKey, creatingRecord);

      let createdKey: string;
      try {
        const priorityName = resolvePriorityName(issueType, preview.priority);
        const created = await jira.createIssue({
          projectKey: destinationProjectKey,
          issueTypeName: issueType.name,
          summary: preview.title,
          descriptionText: preview.description,
          labels: [label, "blastradius"],
          ...(priorityName ? { priorityName } : {}),
        });
        createdKey = created.key;
      } catch (createErr) {
        // On uncertain/timeout create, search by label once before reporting UNCERTAIN
        let recoveredKey: string | undefined;
        try {
          const found = await jira.searchIssues(`labels = "${label}"`, ["summary", "labels"], 1);
          recoveredKey = found[0]?.key;
        } catch {
          recoveredKey = undefined;
        }

        if (!recoveredKey) {
          const safe = toSafeError(createErr);
          await storage.updateMitigation(projectKey, {
            ...creatingRecord,
            state: "UNCERTAIN",
            updatedAt: getNow(),
            lastError: safe.message,
          });
          results.push({
            taskRef: ref,
            operationId: preview.operationId,
            state: "UNCERTAIN",
            alreadyExisted: false,
            error: safe,
          });
          continue;
        }
        createdKey = recoveredKey;
      }

      // Persist CREATED state immediately with issue key
      const createdRecord: MitigationRecord = {
        ...creatingRecord,
        state: "CREATED",
        createdIssueKey: createdKey,
        updatedAt: getNow(),
      };
      await storage.updateMitigation(projectKey, createdRecord);

      // Link to source issue
      try {
        await jira.linkIssues({
          typeName: linkTypeName,
          inwardIssueKey: analysis.issueKey,
          outwardIssueKey: createdKey,
        });
        await storage.updateMitigation(projectKey, {
          ...createdRecord,
          state: "LINKED",
          updatedAt: getNow(),
        });
        results.push({
          taskRef: ref,
          operationId: preview.operationId,
          state: "LINKED",
          issueKey: createdKey,
          alreadyExisted: false,
        });
      } catch (linkErr) {
        const safe = toSafeError(linkErr);
        await storage.updateMitigation(projectKey, {
          ...createdRecord,
          updatedAt: getNow(),
          lastError: safe.message,
        });
        results.push({
          taskRef: ref,
          operationId: preview.operationId,
          state: "CREATED",
          issueKey: createdKey,
          alreadyExisted: false,
          error: safe,
        });
      }
    }

    return results;
  }

  return { prepareMitigation, createMitigationTasks };
}

/** Expose finding count helper without exporting unused internals. */
export type _MitigationFindingRef = Pick<Finding, "id" | "fingerprint">;
