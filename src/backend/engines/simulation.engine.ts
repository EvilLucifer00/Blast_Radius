import { AppError } from "../shared/errors";
import type {
  AnalysisContext,
  AnalysisResult,
  ApiContract,
  Finding,
  SimulationComparison,
} from "../shared/types";
import { runAnalysisEngines } from "./pipeline";

export interface FindingComparison {
  resolved: Finding[];
  introduced: Finding[];
  remaining: Finding[];
}

export function compareFindings(before: readonly Finding[], after: readonly Finding[]): FindingComparison {
  const beforeMap = new Map<string, Finding>();
  for (const f of before) beforeMap.set(f.fingerprint, f);

  const afterMap = new Map<string, Finding>();
  for (const f of after) afterMap.set(f.fingerprint, f);

  const resolved: Finding[] = [];
  const remaining: Finding[] = [];
  const introduced: Finding[] = [];

  for (const [fp, finding] of beforeMap.entries()) {
    if (afterMap.has(fp)) {
      remaining.push(afterMap.get(fp)!);
    } else {
      resolved.push(finding);
    }
  }

  for (const [fp, finding] of afterMap.entries()) {
    if (!beforeMap.has(fp)) {
      introduced.push(finding);
    }
  }

  const byFp = (a: Finding, b: Finding) => a.fingerprint.localeCompare(b.fingerprint);
  resolved.sort(byFp);
  remaining.sort(byFp);
  introduced.sort(byFp);

  return { resolved, introduced, remaining };
}

/**
 * Pure simulation: clones stored context, replaces proposed contract (same id and serviceId),
 * reruns the exact same pipeline, and compares findings by fingerprint. Never mutates inputs.
 */
export function runSimulation(params: {
  baseContext: AnalysisContext;
  beforeResult: AnalysisResult;
  proposedContract: ApiContract;
  scenarioName: string;
  simulationId: string;
  now: string;
}): SimulationComparison {
  const { baseContext, beforeResult, proposedContract, scenarioName, simulationId, now } = params;

  if (proposedContract.id !== baseContext.existingContract.id) {
    throw new AppError(
      "INVALID_CONTRACT",
      `Simulated contract id '${proposedContract.id}' must match baseline '${baseContext.existingContract.id}'.`,
    );
  }
  if (proposedContract.serviceId !== baseContext.existingContract.serviceId) {
    throw new AppError(
      "INVALID_CONTRACT",
      `Simulated contract serviceId '${proposedContract.serviceId}' must match baseline '${baseContext.existingContract.serviceId}'.`,
    );
  }

  const clonedContext = structuredClone(baseContext);
  clonedContext.proposedContract = structuredClone(proposedContract);

  const afterResult = runAnalysisEngines(clonedContext, {
    analysisId: simulationId,
    now,
  });

  const diff = compareFindings(beforeResult.findings, afterResult.findings);

  const comparableCoverage =
    beforeResult.risk.evaluatedWeight === afterResult.risk.evaluatedWeight &&
    beforeResult.risk.missing.join(",") === afterResult.risk.missing.join(",");

  const riskReduction =
    beforeResult.risk.score !== null && afterResult.risk.score !== null
      ? beforeResult.risk.score - afterResult.risk.score
      : null;

  return {
    simulationId,
    analysisId: beforeResult.analysisId,
    scenarioName,
    createdAt: now,
    before: {
      score: beforeResult.risk.score,
      level: beforeResult.risk.level,
      recommendation: beforeResult.risk.recommendation,
      summary: beforeResult.summary,
      coverageComplete: beforeResult.coverage.complete,
    },
    after: {
      score: afterResult.risk.score,
      level: afterResult.risk.level,
      recommendation: afterResult.risk.recommendation,
      summary: afterResult.summary,
      coverageComplete: afterResult.coverage.complete,
    },
    comparableCoverage,
    riskReduction,
    resolved: diff.resolved,
    introduced: diff.introduced,
    remaining: diff.remaining,
    proposedContract: structuredClone(proposedContract),
    afterResult,
  };
}
