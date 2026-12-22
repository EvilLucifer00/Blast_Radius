import type {
  ApiContract,
  Confidence,
  ConsumerContract,
  ContractField,
  Dependency,
  FieldType,
  Finding,
  Service,
} from "../shared/types";

export type ContractDiffKind =
  | "FIELD_REMOVED"
  | "FIELD_ADDED"
  | "TYPE_CHANGED"
  | "REQUIRED_CHANGED"
  | "NULLABLE_CHANGED"
  | "ENDPOINT_CHANGED";

export interface ContractDiffEntry {
  section: "request" | "response" | "endpoint";
  kind: ContractDiffKind;
  field?: string;
  before?: string;
  after?: string;
}

export interface ContractEvaluationResult {
  diffs: ContractDiffEntry[];
  hasChanges: boolean;
  hasRiskyChange: boolean;
  findings: Finding[];
  warnings: string[];
  evaluatedConsumers: number;
  brokenConsumerIds: Set<string>;
  confirmedBrokenConsumerIds: Set<string>;
  consumerImpactByService: Map<string, "CONFIRMED_BREAK" | "POTENTIAL" | "UNKNOWN">;
  /** null when direct dependents exist with no consumer contracts and the change is risky. */
  contractFactor: number | null;
}

interface ConsumerFailure {
  key: string;
  field: string;
  reason: string;
  confidence: Confidence;
  section: "response" | "request" | "endpoint";
}

function isTypeCompatible(provided: FieldType, expected: FieldType): boolean {
  if (provided === expected) return true;
  // integer satisfies number, not the reverse
  if (expected === "number" && provided === "integer") return true;
  return false;
}

function diffSection(
  section: "request" | "response",
  oldFields: Record<string, ContractField>,
  newFields: Record<string, ContractField>,
): ContractDiffEntry[] {
  const entries: ContractDiffEntry[] = [];
  const allKeys = [...new Set([...Object.keys(oldFields), ...Object.keys(newFields)])].sort((a, b) =>
    a.localeCompare(b),
  );

  for (const field of allKeys) {
    const hadOld = Object.hasOwn(oldFields, field);
    const hasNew = Object.hasOwn(newFields, field);

    if (hadOld && !hasNew) {
      entries.push({ section, kind: "FIELD_REMOVED", field, before: oldFields[field]!.type });
      continue;
    }
    if (!hadOld && hasNew) {
      entries.push({ section, kind: "FIELD_ADDED", field, after: newFields[field]!.type });
      continue;
    }

    const oldField = oldFields[field]!;
    const newField = newFields[field]!;

    if (oldField.type !== newField.type) {
      entries.push({
        section,
        kind: "TYPE_CHANGED",
        field,
        before: oldField.type,
        after: newField.type,
      });
    }
    if (oldField.required !== newField.required) {
      entries.push({
        section,
        kind: "REQUIRED_CHANGED",
        field,
        before: String(oldField.required),
        after: String(newField.required),
      });
    }
    if (Boolean(oldField.nullable) !== Boolean(newField.nullable)) {
      entries.push({
        section,
        kind: "NULLABLE_CHANGED",
        field,
        before: String(Boolean(oldField.nullable)),
        after: String(Boolean(newField.nullable)),
      });
    }
  }

  return entries;
}

export function diffContracts(existing: ApiContract, proposed: ApiContract): ContractDiffEntry[] {
  const entries: ContractDiffEntry[] = [];
  if (existing.endpoint !== proposed.endpoint || existing.method !== proposed.method) {
    entries.push({
      section: "endpoint",
      kind: "ENDPOINT_CHANGED",
      before: `${existing.method} ${existing.endpoint}`,
      after: `${proposed.method} ${proposed.endpoint}`,
    });
  }
  entries.push(...diffSection("request", existing.request, proposed.request));
  entries.push(...diffSection("response", existing.response, proposed.response));
  return entries;
}

function checkResponseAgainstConsumer(
  contract: ApiContract,
  consumer: ConsumerContract,
): ConsumerFailure[] {
  const failures: ConsumerFailure[] = [];

  const expectedNames = Object.keys(consumer.expectedResponseFields).sort((a, b) => a.localeCompare(b));
  for (const field of expectedNames) {
    const expectedType = consumer.expectedResponseFields[field]!;
    if (!Object.hasOwn(contract.response, field)) {
      failures.push({
        key: `resp:missing:${field}`,
        field,
        reason: `Expected response field '${field}' is missing.`,
        confidence: "CONFIRMED",
        section: "response",
      });
      continue;
    }

    const actual = contract.response[field]!;
    if (!isTypeCompatible(actual.type, expectedType)) {
      failures.push({
        key: `resp:type:${field}:${actual.type}`,
        field,
        reason: `Response field '${field}' type '${actual.type}' is incompatible with expected '${expectedType}'.`,
        confidence: "CONFIRMED",
        section: "response",
      });
    }
    if (!actual.required) {
      failures.push({
        key: `resp:optional:${field}`,
        field,
        reason: `Expected response field '${field}' is no longer required.`,
        confidence: "CONFIRMED",
        section: "response",
      });
    }
    if (actual.nullable) {
      failures.push({
        key: `resp:nullable:${field}`,
        field,
        reason: `Expected response field '${field}' is now nullable.`,
        confidence: "CONFIRMED",
        section: "response",
      });
    }
  }

  if (!consumer.allowsAdditionalFields) {
    const actualNames = Object.keys(contract.response).sort((a, b) => a.localeCompare(b));
    for (const field of actualNames) {
      if (!Object.hasOwn(consumer.expectedResponseFields, field)) {
        failures.push({
          key: `resp:unexpected:${field}`,
          field,
          reason: `Strict consumer '${consumer.consumerId}' rejects unexpected response field '${field}'.`,
          confidence: "CONFIRMED",
          section: "response",
        });
      }
    }
  }

  return failures;
}

function checkRequestChangesForConsumer(
  diffs: readonly ContractDiffEntry[],
  consumer: ConsumerContract,
  existing: ApiContract,
  proposed: ApiContract,
): ConsumerFailure[] {
  const failures: ConsumerFailure[] = [];
  const knownSent = consumer.sentRequestFields !== undefined ? new Set(consumer.sentRequestFields) : null;

  for (const diff of diffs) {
    if (diff.section !== "request" || !diff.field) continue;
    const field = diff.field;

    const isNewlyRequired =
      (diff.kind === "FIELD_ADDED" && Boolean(proposed.request[field]?.required)) ||
      (diff.kind === "REQUIRED_CHANGED" && diff.before === "false" && diff.after === "true");

    if (isNewlyRequired) {
      if (knownSent === null) {
        failures.push({
          key: `req:required:${field}`,
          field,
          reason: `Request field '${field}' is newly required; consumer sentRequestFields are unknown.`,
          confidence: "POTENTIAL",
          section: "request",
        });
      } else if (!knownSent.has(field)) {
        failures.push({
          key: `req:required:${field}`,
          field,
          reason: `Request field '${field}' is newly required and is not sent by consumer '${consumer.consumerId}'.`,
          confidence: "CONFIRMED",
          section: "request",
        });
      }
    }

    if (diff.kind === "TYPE_CHANGED") {
      const oldType = existing.request[field]?.type;
      const newType = proposed.request[field]?.type;
      if (oldType && newType && !isTypeCompatible(oldType, newType)) {
        if (knownSent === null) {
          failures.push({
            key: `req:type:${field}`,
            field,
            reason: `Request field '${field}' changed from '${oldType}' to '${newType}'; consumer sentRequestFields are unknown.`,
            confidence: "POTENTIAL",
            section: "request",
          });
        } else if (knownSent.has(field)) {
          failures.push({
            key: `req:type:${field}`,
            field,
            reason: `Request field '${field}' changed from '${oldType}' to '${newType}' and is sent by consumer '${consumer.consumerId}'.`,
            confidence: "CONFIRMED",
            section: "request",
          });
        }
      }
    }
  }

  return failures;
}

function isRiskyDiff(diffs: readonly ContractDiffEntry[]): boolean {
  return diffs.some((diff) => {
    if (diff.kind === "ENDPOINT_CHANGED") return true;
    if (diff.kind === "FIELD_REMOVED") return true;
    if (diff.kind === "TYPE_CHANGED") return true;
    if (diff.kind === "REQUIRED_CHANGED") return true;
    if (diff.kind === "NULLABLE_CHANGED") return true;
    return false;
  });
}

export function evaluateContracts(params: {
  existing: ApiContract;
  proposed: ApiContract;
  consumers: readonly ConsumerContract[];
  servicesById: Map<string, Service>;
  directDependents: readonly Dependency[];
  contractEvidenceIds: readonly string[];
}): ContractEvaluationResult {
  const { existing, proposed, consumers, servicesById, directDependents, contractEvidenceIds } = params;
  const diffs = diffContracts(existing, proposed);
  const hasChanges = diffs.length > 0;
  const hasRiskyChange = isRiskyDiff(diffs);
  const endpointChanged = diffs.some((d) => d.kind === "ENDPOINT_CHANGED");

  const findings: Finding[] = [];
  const warnings: string[] = [];
  const brokenConsumerIds = new Set<string>();
  const confirmedBrokenConsumerIds = new Set<string>();
  const consumerImpactByService = new Map<string, "CONFIRMED_BREAK" | "POTENTIAL" | "UNKNOWN">();

  const matchingConsumers = [...consumers]
    .filter((c) => c.providerContractId === existing.id)
    .sort((a, b) => a.consumerId.localeCompare(b.consumerId) || a.id.localeCompare(b.id));

  const consumerIdsWithContract = new Set(matchingConsumers.map((c) => c.consumerId));

  for (const consumer of matchingConsumers) {
    const consumerService = servicesById.get(consumer.consumerId);
    const severity = consumerService?.criticality ?? "MEDIUM";
    const evidenceIds = [...new Set([...consumer.evidenceIds, ...contractEvidenceIds])].sort((a, b) =>
      a.localeCompare(b),
    );

    // Baseline vs candidate response failures
    const oldResponseFailures = checkResponseAgainstConsumer(existing, consumer);
    const newResponseFailures = checkResponseAgainstConsumer(proposed, consumer);
    const oldKeys = new Set(oldResponseFailures.map((f) => f.key));

    for (const oldFail of oldResponseFailures) {
      warnings.push(
        `Pre-existing contract mismatch for '${consumer.consumerId}' on '${oldFail.field}': ${oldFail.reason}`,
      );
    }

    const newRegressions = newResponseFailures.filter((f) => !oldKeys.has(f.key));
    const requestFailures = checkRequestChangesForConsumer(diffs, consumer, existing, proposed);
    const endpointFailures: ConsumerFailure[] = endpointChanged
      ? [
          {
            key: "endpoint",
            field: "endpoint",
            reason: `Endpoint changed from '${existing.method} ${existing.endpoint}' to '${proposed.method} ${proposed.endpoint}'.`,
            confidence: "CONFIRMED",
            section: "endpoint",
          },
        ]
      : [];

    // One CONTRACT_BREAK finding per consumer and field (prefer CONFIRMED over POTENTIAL if both occur for same field)
    const byField = new Map<string, ConsumerFailure>();
    for (const failure of [...endpointFailures, ...newRegressions, ...requestFailures]) {
      const prev = byField.get(failure.field);
      if (!prev || (prev.confidence !== "CONFIRMED" && failure.confidence === "CONFIRMED")) {
        byField.set(failure.field, failure);
      }
    }

    for (const field of [...byField.keys()].sort((a, b) => a.localeCompare(b))) {
      const failure = byField.get(field)!;
      const fingerprint = `CONTRACT_BREAK:${existing.id}:${consumer.consumerId}:${field}`;
      findings.push({
        id: fingerprint,
        fingerprint,
        type: "CONTRACT_BREAK",
        severity,
        confidence: failure.confidence,
        title: `Contract break for ${consumer.consumerId} on ${field}`,
        description: failure.reason,
        serviceId: existing.serviceId,
        consumerId: consumer.consumerId,
        field,
        evidenceIds,
        recommendation:
          failure.section === "endpoint"
            ? `Preserve '${existing.method} ${existing.endpoint}' or coordinate consumer migration.`
            : `Keep '${field}' compatible for '${consumer.consumerId}' during migration.`,
        status: "OPEN",
      });

      brokenConsumerIds.add(consumer.consumerId);
      const prevImpact = consumerImpactByService.get(consumer.consumerId);
      if (failure.confidence === "CONFIRMED") {
        confirmedBrokenConsumerIds.add(consumer.consumerId);
        consumerImpactByService.set(consumer.consumerId, "CONFIRMED_BREAK");
      } else if (prevImpact !== "CONFIRMED_BREAK") {
        consumerImpactByService.set(
          consumer.consumerId,
          failure.confidence === "POTENTIAL" ? "POTENTIAL" : "UNKNOWN",
        );
      }
    }
  }

  // Direct dependents without consumer contracts
  const unknownDependents = [...new Set(
    directDependents
      .filter((d) => !d.contractId || d.contractId === existing.id)
      .map((d) => d.consumerId)
      .filter((id) => !consumerIdsWithContract.has(id)),
  )].sort((a, b) => a.localeCompare(b));

  if (hasRiskyChange) {
    for (const dependentId of unknownDependents) {
      const service = servicesById.get(dependentId);
      const severity = service?.criticality ?? "MEDIUM";
      const fingerprint = `CONTRACT_BREAK:${existing.id}:${dependentId}`;
      const depEvidence = directDependents
        .filter((d) => d.consumerId === dependentId)
        .flatMap((d) => d.evidenceIds);
      const evidenceIds = [...new Set([...depEvidence, ...contractEvidenceIds])].sort((a, b) =>
        a.localeCompare(b),
      );
      findings.push({
        id: fingerprint,
        fingerprint,
        type: "CONTRACT_BREAK",
        severity,
        confidence: "UNKNOWN",
        title: `Unknown contract impact on ${dependentId}`,
        description: `Direct dependent '${dependentId}' has no declared consumer contract for '${existing.id}', and the proposed change is potentially breaking.`,
        serviceId: existing.serviceId,
        consumerId: dependentId,
        evidenceIds,
        recommendation: `Declare consumer expectations for '${dependentId}' and verify compatibility manually.`,
        status: "OPEN",
      });
      warnings.push(`Direct dependent '${dependentId}' lacks a consumer contract for '${existing.id}'.`);
      brokenConsumerIds.add(dependentId);
      if (!consumerImpactByService.has(dependentId)) {
        consumerImpactByService.set(dependentId, "UNKNOWN");
      }
    }
  }

  const evaluatedConsumers = matchingConsumers.length;
  let contractFactor: number | null;
  if (evaluatedConsumers === 0) {
    if (unknownDependents.length > 0 && hasRiskyChange) {
      contractFactor = null;
    } else {
      contractFactor = 0;
    }
  } else {
    contractFactor = confirmedBrokenConsumerIds.size / evaluatedConsumers;
  }

  return {
    diffs,
    hasChanges,
    hasRiskyChange,
    findings,
    warnings: [...new Set(warnings)].sort((a, b) => a.localeCompare(b)),
    evaluatedConsumers,
    brokenConsumerIds,
    confirmedBrokenConsumerIds,
    consumerImpactByService,
    contractFactor,
  };
}
