import type { ApiContract, Finding, RelatedWorkResult, Snapshot } from "../../../src/shared/models";

export const testIssue = { id: "71001", key: "FINPAY-1", version: "issue-v3" };
const response = {
  payment_id: { type: "string", required: true },
  currency: { type: "string", required: true },
  status: { type: "string", required: true },
} as const;

export const baseline: ApiContract = {
  id: "payments", serviceId: "finpay", endpoint: "/api/v1/payments", method: "POST", version: "1",
  request: {}, response: { ...response, amount: { type: "number", required: true } },
};
export const proposed: ApiContract = {
  ...baseline, version: "2", response: { ...response, total_amount: { type: "number", required: true } },
};

export const consumers = [
  { id: "Checkout", fields: ["payment_id", "amount"], tolerateAdditions: true },
  { id: "Refund", fields: ["payment_id", "amount"], tolerateAdditions: true },
  { id: "Mobile", fields: ["amount", "currency"], tolerateAdditions: true },
  { id: "Billing", fields: ["payment_id", "status"], tolerateAdditions: true },
  { id: "Reporting", fields: ["currency", "status"], tolerateAdditions: true },
  { id: "Indirect", fields: [], tolerateAdditions: true },
] as const;

export const policy = { decision: "ADR-017", minimumCycles: 2, recordedCycles: [0, null] } as const;
export const qa = { reference: "QA-112", testedVersion: baseline.version } as const;
export const coverage = { complete: true, warnings: [], missingSources: [] } as const;
export const emptyGraph: RelatedWorkResult = {
  items: [], complete: true, truncated: false, warnings: [], retrievedAt: "2026-01-01T00:00:00Z",
};

export const snapshot: Snapshot = {
  analysisId: "analysis-1", issue: testIssue, proposal: { issueKey: testIssue.key, baseline, proposed },
  sourceRevisions: [
    { sourceId: "CONSUMER-1", version: "1" }, { sourceId: policy.decision, version: "1" },
    { sourceId: qa.reference, version: qa.testedVersion },
  ],
  freshness: "CURRENT",
  result: {
    risk: { score: null, level: "unknown", breakdown: {} }, recommendation: "Restore amount.",
    summary: "Three declared consumers require amount.", coverage,
    findings: consumers.filter(c => c.fields.some(field => field === "amount")).map((c): Finding => ({
      id: `break-${c.id}`, fingerprint: "removed-amount", type: "CONTRACT_FIELD", severity: "high",
      confidence: "confirmed", serviceId: "finpay", consumerId: c.id, field: "amount",
      evidenceIds: ["requirement-1"], recommendation: "Restore amount for this consumer.",
    })),
    evidence: [{ id: "requirement-1", source: "CONFLUENCE", sourceId: "CONSUMER-1", version: "1", title: "Amount requirement" }],
  },
};

export function freeze<T>(value: T): T {
  if (typeof value === "object" && value !== null) {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}
freeze(snapshot);
