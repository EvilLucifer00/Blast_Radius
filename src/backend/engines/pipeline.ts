import type {
  AnalysisContext,
  AnalysisResult,
  Finding,
  GraphNodeDTO,
} from "../shared/types";
import { evaluateContracts } from "./contract.engine";
import { evaluateDecisions, evaluateTestingEvidence } from "./decision.engine";
import { validateEvidence } from "./evidence.engine";
import { buildDependencyGraph, buildGraphDTO, detectCycles, traverseDependents } from "./graph.engine";
import { calculateRisk, computeDependencyFactor } from "./risk.engine";

export interface PipelineMeta {
  analysisId: string;
  now: string;
}

const CONFIDENCE_RANK: Record<Finding["confidence"], number> = {
  CONFIRMED: 3,
  POTENTIAL: 2,
  UNKNOWN: 1,
};

function deduplicateFindingsByFingerprint(findings: readonly Finding[]): Finding[] {
  const byFingerprint = new Map<string, Finding>();
  for (const finding of findings) {
    const existing = byFingerprint.get(finding.fingerprint);
    if (!existing || CONFIDENCE_RANK[finding.confidence] > CONFIDENCE_RANK[existing.confidence]) {
      byFingerprint.set(finding.fingerprint, finding);
    }
  }
  return [...byFingerprint.values()].sort(
    (a, b) => a.fingerprint.localeCompare(b.fingerprint) || a.id.localeCompare(b.id),
  );
}

/**
 * Pure analysis pipeline: no network, no storage, no system clock, no randomness.
 */
export function runAnalysisEngines(context: AnalysisContext, meta: PipelineMeta): AnalysisResult {
  const warnings: string[] = [...context.warnings];
  const missingSources = [...new Set(context.unavailableSources)].sort((a, b) => a.localeCompare(b));

  // 1. Build dependency graph and check cycles
  const graph = buildDependencyGraph(context.services, context.dependencies);
  warnings.push(...graph.warnings);
  const cycles = detectCycles(graph);
  warnings.push(...cycles.warnings);

  // 2. Evaluate contract changes against baseline and candidate
  const directDependents = graph.dependents.get(context.sourceService.id) ?? [];
  const contractEvidenceIds = context.evidence
    .filter((e) => e.source === "CONTRACT" && e.sourceId === context.existingContract.id)
    .map((e) => e.id);

  const contractEval = evaluateContracts({
    existing: context.existingContract,
    proposed: context.proposedContract,
    consumers: context.consumers,
    servicesById: graph.nodes,
    directDependents,
    contractEvidenceIds,
  });
  warnings.push(...contractEval.warnings);

  // 3. Impact propagation starts ONLY at consumers with a CONTRACT_BREAK finding
  const brokenSeeds = [...contractEval.brokenConsumerIds].sort((a, b) => a.localeCompare(b));
  const impactTraversal = traverseDependents(graph, brokenSeeds);
  warnings.push(...impactTraversal.warnings);

  // Also compute full structural traversal from source for graph depth/path display when unaffected
  const fullTraversal = traverseDependents(graph, [context.sourceService.id]);

  const impactByService = new Map<string, GraphNodeDTO["impact"]>();
  const dependencyFindings: Finding[] = [];
  const affectedServiceIds = new Set<string>();

  for (const [serviceId, impact] of contractEval.consumerImpactByService.entries()) {
    impactByService.set(serviceId, impact);
    affectedServiceIds.add(serviceId);
  }

  for (const serviceId of [...impactTraversal.depths.keys()].sort((a, b) => a.localeCompare(b))) {
    if (serviceId === context.sourceService.id) continue;
    if (contractEval.brokenConsumerIds.has(serviceId)) continue;

    affectedServiceIds.add(serviceId);
    impactByService.set(serviceId, "POTENTIAL");

    const svc = graph.nodes.get(serviceId);
    const path = impactTraversal.paths.get(serviceId) ?? [];
    const upstreamId = path.length >= 2 ? path[path.length - 2] : undefined;
    const connectingDeps = upstreamId
      ? (graph.dependents.get(upstreamId) ?? []).filter((d) => d.consumerId === serviceId)
      : [];
    const depEvidence = connectingDeps.flatMap((d) => d.evidenceIds);
    const fingerprint = `DEPENDENCY_IMPACT:${context.existingContract.id}:${serviceId}`;

    dependencyFindings.push({
      id: fingerprint,
      fingerprint,
      type: "DEPENDENCY_IMPACT",
      severity: svc?.criticality ?? "MEDIUM",
      confidence: "POTENTIAL",
      title: `Potential downstream impact on ${serviceId}`,
      description: `Transitive dependency path from broken consumer(s): ${path.join(" -> ")}.`,
      serviceId: context.sourceService.id,
      consumerId: serviceId,
      evidenceIds: [...new Set(depEvidence)].sort((a, b) => a.localeCompare(b)),
      recommendation: `Verify downstream behavior in '${serviceId}' for indirect exposure.`,
      status: "OPEN",
    });
  }

  // Merge paths/depths: prefer impactTraversal when affected, otherwise fullTraversal for structure
  const displayDepths = new Map<string, number>();
  const displayPaths = new Map<string, string[]>();
  displayDepths.set(context.sourceService.id, 0);
  displayPaths.set(context.sourceService.id, [context.sourceService.id]);
  for (const [id, depth] of fullTraversal.depths.entries()) {
    displayDepths.set(id, depth);
  }
  for (const [id, path] of fullTraversal.paths.entries()) {
    displayPaths.set(id, path);
  }

  const graphDTO = buildGraphDTO(
    graph,
    context.sourceService.id,
    {
      depths: displayDepths,
      paths: displayPaths,
      visitedEdgeIds: fullTraversal.visitedEdgeIds,
      truncated: fullTraversal.truncated || impactTraversal.truncated,
      warnings: [],
    },
    impactByService,
  );

  // 4. Architecture decisions
  const decisionEval = evaluateDecisions({
    sourceServiceId: context.sourceService.id,
    existing: context.existingContract,
    diffs: contractEval.diffs,
    decisions: context.decisions,
    exceptions: context.exceptions,
    ...(context.currentRelease !== undefined ? { currentRelease: context.currentRelease } : {}),
    now: meta.now,
  });
  warnings.push(...decisionEval.warnings);

  // 5. Testing evidence
  const testingEval = evaluateTestingEvidence({
    sourceServiceId: context.sourceService.id,
    proposed: context.proposedContract,
    hasContractChanges: contractEval.hasChanges,
    testEvidence: context.testEvidence,
  });
  warnings.push(...testingEval.warnings);

  // 6. Validate evidence & deduplicate findings by fingerprint
  const combinedFindings = [
    ...contractEval.findings,
    ...dependencyFindings,
    ...decisionEval.findings,
    ...testingEval.findings,
  ];
  const validated = validateEvidence(context.evidence, combinedFindings);
  warnings.push(...validated.warnings);
  const findings = deduplicateFindingsByFingerprint(validated.findings);

  // 7. Risk calculation (P1 factors incident & conflict are null until implemented)
  const dependencyFactor = computeDependencyFactor(
    context.services,
    context.sourceService.id,
    affectedServiceIds,
  );

  const risk = calculateRisk({
    contractFactor: contractEval.contractFactor,
    dependencyFactor,
    decisionFactor: decisionEval.decisionFactor,
    incidentFactor: null,
    testingFactor: testingEval.testingFactor,
    conflictFactor: null,
    findings,
    unavailableSources: missingSources,
  });

  // 8. Summary metrics
  const affectedTeamsSet = new Set<string>();
  for (const svcId of affectedServiceIds) {
    const svc = graph.nodes.get(svcId);
    const team = svc?.teamId ?? svc?.teamName;
    if (team) affectedTeamsSet.add(team);
  }

  const confirmedBreaks = findings.filter(
    (f) => f.type === "CONTRACT_BREAK" && f.confidence === "CONFIRMED",
  ).length;
  const potentialImpacts = findings.filter((f) => f.type === "DEPENDENCY_IMPACT").length;
  const decisionViolations = findings.filter((f) => f.type === "DECISION_VIOLATION").length;

  const isTruncated = impactTraversal.truncated || fullTraversal.truncated;
  const hasNullFactor = risk.missing.length > 0;
  const coverageComplete = !hasNullFactor && missingSources.length === 0 && !isTruncated;

  return {
    analysisId: meta.analysisId,
    issueKey: context.issue.key,
    serviceId: context.sourceService.id,
    createdAt: meta.now,
    status: coverageComplete ? "COMPLETED" : "PARTIAL",
    risk,
    summary: {
      affectedServices: affectedServiceIds.size,
      affectedTeams: affectedTeamsSet.size,
      confirmedBreaks,
      potentialImpacts,
      decisionViolations,
    },
    graph: graphDTO,
    findings,
    evidence: validated.evidence,
    appliedExceptions: decisionEval.appliedExceptions,
    coverage: {
      complete: coverageComplete,
      missingSources,
      warnings: [...new Set(warnings)].sort((a, b) => a.localeCompare(b)),
    },
  };
}
