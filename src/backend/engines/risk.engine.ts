import {
  CRITICALITY_WEIGHTS,
  ESSENTIAL_SOURCES,
  FACTOR_KEYS,
  RISK_THRESHOLDS,
  RISK_WEIGHTS,
} from "../config/risk.config";
import type {
  FactorKey,
  Finding,
  Recommendation,
  RiskResult,
  Service,
  Severity,
} from "../shared/types";

export interface RiskInputs {
  contractFactor: number | null;
  dependencyFactor: number | null;
  decisionFactor: number | null;
  incidentFactor: number | null;
  testingFactor: number | null;
  conflictFactor: number | null;
  findings: readonly Finding[];
  unavailableSources: readonly string[];
}

export function computeDependencyFactor(
  services: readonly Service[],
  sourceServiceId: string,
  affectedServiceIds: ReadonlySet<string>,
): number {
  let totalWeight = 0;
  let affectedWeight = 0;
  for (const svc of services) {
    if (svc.id === sourceServiceId) continue;
    const weight = CRITICALITY_WEIGHTS[svc.criticality];
    totalWeight += weight;
    if (affectedServiceIds.has(svc.id)) {
      affectedWeight += weight;
    }
  }
  if (totalWeight === 0) return 0;
  return affectedWeight / totalWeight;
}

export function calculateRisk(inputs: RiskInputs): RiskResult {
  const values: Record<FactorKey, number | null> = {
    contract: inputs.contractFactor,
    dependency: inputs.dependencyFactor,
    decision: inputs.decisionFactor,
    incident: inputs.incidentFactor,
    testing: inputs.testingFactor,
    conflict: inputs.conflictFactor,
  };

  const breakdown: Partial<Record<FactorKey, number>> = {};
  const missing: FactorKey[] = [];
  let evaluatedWeight = 0;
  let weightedSum = 0;

  for (const key of FACTOR_KEYS) {
    const val = values[key];
    if (val === null) {
      missing.push(key);
    } else {
      const clamped = Math.max(0, Math.min(1, val));
      breakdown[key] = clamped;
      const weight = RISK_WEIGHTS[key];
      evaluatedWeight += weight;
      weightedSum += weight * clamped;
    }
  }

  const score = evaluatedWeight > 0 ? Math.round(weightedSum) : null;
  const level: Severity | "UNKNOWN" =
    score === null
      ? "UNKNOWN"
      : score >= RISK_THRESHOLDS.CRITICAL
        ? "CRITICAL"
        : score >= RISK_THRESHOLDS.HIGH
          ? "HIGH"
          : score >= RISK_THRESHOLDS.MEDIUM
            ? "MEDIUM"
            : "LOW";

  const hasConfirmedCritical = inputs.findings.some(
    (f) => f.confidence === "CONFIRMED" && f.severity === "CRITICAL",
  );
  const hasEssentialUnavailable = inputs.unavailableSources.some((src) =>
    ESSENTIAL_SOURCES.has(src.toUpperCase()),
  );
  const hasNullEssentialFactor =
    values.contract === null || values.dependency === null || values.decision === null;

  let recommendation: Recommendation;
  if (hasConfirmedCritical) {
    recommendation = "HOLD_FOR_REVIEW";
  } else if (hasNullEssentialFactor || hasEssentialUnavailable) {
    recommendation = "ADDITIONAL_VERIFICATION";
  } else if (score !== null && score >= RISK_THRESHOLDS.HIGH) {
    recommendation = "MITIGATION_RECOMMENDED";
  } else if (inputs.findings.length > 0) {
    recommendation = "CONDITIONAL_REVIEW";
  } else {
    recommendation = "NO_KNOWN_REGRESSION";
  }

  return {
    score,
    level,
    recommendation,
    breakdown,
    evaluatedWeight,
    missing,
  };
}
