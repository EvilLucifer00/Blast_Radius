import { SEVERITY_SCORES } from "../config/risk.config";
import type {
  ApiContract,
  ArchitectureDecision,
  DecisionException,
  Finding,
  TestEvidence,
} from "../shared/types";
import type { ContractDiffEntry } from "./contract.engine";

export interface DecisionEvaluationResult {
  findings: Finding[];
  appliedExceptions: string[];
  warnings: string[];
  decisionFactor: number | null;
}

export function evaluateDecisions(params: {
  sourceServiceId: string;
  existing: ApiContract;
  diffs: readonly ContractDiffEntry[];
  decisions: readonly ArchitectureDecision[];
  exceptions: readonly DecisionException[];
  currentRelease?: number;
  now: string;
}): DecisionEvaluationResult {
  const { sourceServiceId, existing, diffs, decisions, exceptions, currentRelease, now } = params;
  const nowMs = Date.parse(now);
  const findings: Finding[] = [];
  const appliedExceptions: string[] = [];
  const warnings: string[] = [];

  const activeDecisions = [...decisions]
    .filter((d) => d.status === "ACTIVE" && d.applicableServiceIds.includes(sourceServiceId))
    .sort((a, b) => a.id.localeCompare(b.id));

  const removedResponseFields = diffs
    .filter((d) => d.section === "response" && d.kind === "FIELD_REMOVED" && d.field)
    .map((d) => d.field!)
    .sort((a, b) => a.localeCompare(b));

  for (const decision of activeDecisions) {
    if (decision.ruleType !== "BACKWARD_COMPATIBILITY") {
      // P0 only evaluates BACKWARD_COMPATIBILITY; P1 handles IDEMPOTENCY_REQUIRED / TESTING_REQUIRED
      continue;
    }

    for (const field of removedResponseFields) {
      const oldField = existing.response[field];
      const isDeprecated = Boolean(oldField?.deprecated);
      const minCycles = decision.minimumDeprecationCycles ?? 0;

      if (isDeprecated) {
        if (currentRelease === undefined || oldField?.deprecatedSinceRelease === undefined) {
          const matchingEx = findValidException(exceptions, decision.id, sourceServiceId, nowMs);
          if (matchingEx) {
            appliedExceptions.push(matchingEx.id);
            continue;
          }
          const fingerprint = `DECISION_VIOLATION:${existing.id}:${sourceServiceId}:${field}`;
          findings.push({
            id: fingerprint,
            fingerprint,
            type: "DECISION_VIOLATION",
            severity: decision.severity,
            confidence: "UNKNOWN",
            title: `Unknown deprecation history for ${field} (${decision.id})`,
            description: `Response field '${field}' is marked deprecated, but release cycle history is incomplete to verify minimum ${minCycles} cycle(s) required by '${decision.id}'.`,
            serviceId: sourceServiceId,
            field,
            evidenceIds: [`decision:${decision.id}`],
            recommendation: `Provide currentRelease and deprecatedSinceRelease metadata for '${field}' or obtain an approved exception.`,
            status: "OPEN",
          });
          warnings.push(`Missing release history to evaluate deprecation cycles for '${field}' under '${decision.id}'.`);
          continue;
        }

        const elapsed = currentRelease - oldField.deprecatedSinceRelease;
        if (elapsed >= minCycles) {
          continue; // Satisfied deprecation cycle requirement
        }
      }

      const matchingEx = findValidException(exceptions, decision.id, sourceServiceId, nowMs);
      if (matchingEx) {
        appliedExceptions.push(matchingEx.id);
        continue;
      }

      const fingerprint = `DECISION_VIOLATION:${existing.id}:${sourceServiceId}:${field}`;
      findings.push({
        id: fingerprint,
        fingerprint,
        type: "DECISION_VIOLATION",
        severity: decision.severity,
        confidence: "CONFIRMED",
        title: `Decision ${decision.id} violated by removing ${field}`,
        description: isDeprecated
          ? `Response field '${field}' has not completed the ${minCycles} deprecation cycle(s) required by '${decision.title}'.`
          : `Response field '${field}' was removed without deprecation, violating '${decision.title}'.`,
        serviceId: sourceServiceId,
        field,
        evidenceIds: [`decision:${decision.id}`],
        recommendation: `Deprecate '${field}' for at least ${minCycles} cycle(s) or obtain an unexpired exception to '${decision.id}'.`,
        status: "OPEN",
      });
    }
  }

  let hasUnknownOnly = false;
  let highestConfirmed = 0;
  let hasConfirmed = false;

  for (const finding of findings) {
    if (finding.confidence === "CONFIRMED") {
      hasConfirmed = true;
      highestConfirmed = Math.max(highestConfirmed, SEVERITY_SCORES[finding.severity]);
    } else if (finding.confidence === "UNKNOWN") {
      hasUnknownOnly = true;
    }
  }

  const decisionFactor = hasConfirmed ? highestConfirmed : hasUnknownOnly ? null : 0;

  return {
    findings,
    appliedExceptions: [...new Set(appliedExceptions)].sort((a, b) => a.localeCompare(b)),
    warnings: [...new Set(warnings)].sort((a, b) => a.localeCompare(b)),
    decisionFactor,
  };
}

function findValidException(
  exceptions: readonly DecisionException[],
  decisionId: string,
  serviceId: string,
  nowMs: number,
): DecisionException | undefined {
  return [...exceptions]
    .sort((a, b) => a.id.localeCompare(b.id))
    .find((ex) => {
      if (ex.decisionId !== decisionId || ex.serviceId !== serviceId) return false;
      const expiryMs = Date.parse(ex.expiresAt);
      return !Number.isNaN(expiryMs) && !Number.isNaN(nowMs) && expiryMs > nowMs;
    });
}

export interface TestingEvaluationResult {
  findings: Finding[];
  warnings: string[];
  testingFactor: number;
}

export function evaluateTestingEvidence(params: {
  sourceServiceId: string;
  proposed: ApiContract;
  hasContractChanges: boolean;
  testEvidence: readonly TestEvidence[];
}): TestingEvaluationResult {
  const { sourceServiceId, proposed, hasContractChanges, testEvidence } = params;
  if (!hasContractChanges) {
    return { findings: [], warnings: [], testingFactor: 0 };
  }

  const relevant = [...testEvidence]
    .filter((rec) => rec.contractId === proposed.id)
    .sort((a, b) => a.id.localeCompare(b.id));

  if (relevant.length === 0) {
    return {
      findings: [
        {
          id: `STALE_TEST:${proposed.id}:${sourceServiceId}:missing`,
          fingerprint: `STALE_TEST:${proposed.id}:${sourceServiceId}:missing`,
          type: "STALE_TEST",
          severity: "MEDIUM",
          confidence: "UNKNOWN",
          title: `Missing test evidence for ${proposed.id}`,
          description: `No test evidence record exists for changed contract '${proposed.id}' (version ${proposed.version}).`,
          serviceId: sourceServiceId,
          evidenceIds: [`contract:${proposed.id}`],
          recommendation: `Add contract test evidence covering version '${proposed.version}'.`,
          status: "OPEN",
        },
      ],
      warnings: [`No test evidence found for changed contract '${proposed.id}'.`],
      testingFactor: 1,
    };
  }

  const findings: Finding[] = [];
  let staleCount = 0;

  for (const rec of relevant) {
    if (rec.testedVersion !== proposed.version) {
      staleCount += 1;
      const fingerprint = `STALE_TEST:${proposed.id}:${sourceServiceId}:${rec.id}`;
      findings.push({
        id: fingerprint,
        fingerprint,
        type: "STALE_TEST",
        severity: "MEDIUM",
        confidence: "CONFIRMED",
        title: `Stale test evidence (${rec.id}) covers ${rec.testedVersion}`,
        description: `Test evidence '${rec.id}' verifies version '${rec.testedVersion}', not proposed version '${proposed.version}'.`,
        serviceId: sourceServiceId,
        evidenceIds: [...new Set(rec.evidenceIds)].sort((a, b) => a.localeCompare(b)),
        recommendation: `Re-run test suite '${rec.id}' against contract version '${proposed.version}'.`,
        status: "OPEN",
      });
    }
  }

  return {
    findings,
    warnings: [],
    testingFactor: staleCount / relevant.length,
  };
}
