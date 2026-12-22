import type { Evidence, Finding } from "../shared/types";

export interface EvidenceValidationResult {
  evidence: Evidence[];
  findings: Finding[];
  warnings: string[];
}

/** Deduplicate evidence by ID and downgrade any CONFIRMED finding with unresolved evidence IDs to POTENTIAL. */
export function validateEvidence(
  rawEvidence: readonly Evidence[],
  rawFindings: readonly Finding[],
): EvidenceValidationResult {
  const evidenceById = new Map<string, Evidence>();
  for (const item of rawEvidence) {
    if (!evidenceById.has(item.id)) {
      evidenceById.set(item.id, item);
    }
  }

  const warnings: string[] = [];
  const findings = rawFindings.map((finding): Finding => {
    const resolvedIds = [...new Set(finding.evidenceIds)].sort((a, b) => a.localeCompare(b));
    const unresolved = resolvedIds.filter((id) => !evidenceById.has(id));
    if (finding.confidence === "CONFIRMED" && (resolvedIds.length === 0 || unresolved.length > 0)) {
      warnings.push(
        `Downgraded finding '${finding.id}' from CONFIRMED to POTENTIAL due to unresolved evidence: ${unresolved.length > 0 ? unresolved.join(", ") : "none"}.`,
      );
      return {
        ...finding,
        evidenceIds: resolvedIds,
        confidence: "POTENTIAL",
      };
    }
    return {
      ...finding,
      evidenceIds: resolvedIds,
    };
  });

  const evidence = [...evidenceById.values()].sort((a, b) => a.id.localeCompare(b.id));
  return {
    evidence,
    findings,
    warnings: [...new Set(warnings)].sort((a, b) => a.localeCompare(b)),
  };
}
