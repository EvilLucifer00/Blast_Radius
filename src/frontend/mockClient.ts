import { failure, success } from "./api";
import type { Candidate, Client, Comparison, Creation, Evidence, Finding, Host, ImpactGraph, Preview, Review } from "./api";
import type { ApiContract, Coverage, Proposal, Scenario } from "../shared/models";

export const mockKey = "MOCKPAY-142";
const baseline: ApiContract = {
  id: "finpay-contract", serviceId: "finpay", endpoint: "/api/v1/payments", method: "POST", version: "v1",
  request: { currency: { type: "string", required: true } },
  response: {
    payment_id: { type: "string", required: true }, amount: { type: "number", required: true },
    currency: { type: "string", required: true }, status: { type: "string", required: true },
  },
};
const { amount, ...retained } = baseline.response;
const proposed: ApiContract = { ...baseline, version: "v2 draft", response: { ...retained, total_amount: { type: "number", required: true } } };
const draft: Proposal = { issueKey: mockKey, baseline, proposed };
const consumers = [["checkout", "Checkout"], ["refund", "Refund"], ["mobile", "Mobile"]] as const;
const confirmed: Finding[] = consumers.map(([id, label]) => ({
  id: "removed-amount-" + id, fingerprint: "removed-amount-" + id, type: "CONTRACT_FIELD", severity: "HIGH",
  title: label + " requires amount", description: "The declared response contract requires the amount field.",
  confidence: "CONFIRMED", serviceId: "finpay", consumerId: id, field: "amount",
  evidenceIds: ["contract-" + id], recommendation: "Preserve amount while consumers migrate.",
}));
const decision: Finding = {
  id: "deprecation", fingerprint: "deprecation", type: "DECISION", severity: "MEDIUM", confidence: "CONFIRMED",
  serviceId: "finpay", title: "Deprecation review required", description: "The record contains zero completed deprecation cycles.",
  evidenceIds: ["decision"], recommendation: "Confirm migration and deprecation dates with owners.",
};
const test: Finding = {
  id: "old-fixture", fingerprint: "old-fixture", type: "TEST_COVERAGE", severity: "MEDIUM", confidence: "UNKNOWN",
  serviceId: "finpay", title: "Regression fixture covers v1", evidenceIds: ["fixture"], recommendation: "Update the versioned fixture for the alternative.",
};
const strict: Finding = {
  id: "strict-schema", fingerprint: "strict-schema", type: "CONTRACT_FIELD", severity: "HIGH", confidence: "CONFIRMED",
  serviceId: "finpay", consumerId: "ledger", field: "total_amount", title: "Ledger rejects additional fields",
  evidenceIds: ["ledger"], recommendation: "Keep the exact response schema or version the endpoint.",
};
const evidence: Evidence[] = [
  ...consumers.map(([id, label]): Evidence => ({
    id: "contract-" + id, source: "CONTRACT", title: label + " response requirements", version: "v1",
    excerpt: "amount: required number", retrievedAt: "2026-12-21T10:00:00Z",
  })),
  {
    id: "decision", source: "CONFLUENCE", title: "API field deprecation policy", ref: "ADR-017", version: "3",
    href: "/wiki/spaces/MOCK/pages/17", evaluation: "VIOLATED", excerpt: "Complete two deprecation cycles before removing a field.",
    explanation: "Recorded review: zero completed cycles.", retrievedAt: "2026-12-21T10:00:00Z",
  },
  { id: "fixture", source: "TEST", title: "Payment response fixture", ref: "QA-112", version: "v1", freshness: "Older than candidate", excerpt: "Declared fixture coverage for v1." },
  { id: "work", source: "JIRA", title: "Track checkout migration", ref: "MOCKPAY-143" },
  { id: "ledger", source: "CONTRACT", title: "Ledger exact-schema requirement", excerpt: "Additional fields are rejected." },
];
const graph: ImpactGraph = {
  nodes: [
    { id: "finpay", label: "FinPay API", kind: "SERVICE", findingIds: [] },
    ...consumers.map(([id, label]) => ({ id, label, kind: "SERVICE", findingIds: ["removed-amount-" + id] })),
    ...["Billing", "Reporting", "Indirect service"].map(label => ({ id: label, label, kind: "SERVICE", findingIds: [] })),
    { id: "work", label: "Checkout migration", kind: "JIRA", findingIds: [] },
  ],
  edges: [
    ...[...consumers.map(([id]) => id), "Billing", "Reporting"].map(id => ({
      id: "consumes-" + id, source: id, target: "finpay", relation: "CONSUMES",
      evidenceIds: evidence.some(item => item.id === "contract-" + id) ? ["contract-" + id] : [],
    })),
    { id: "indirect", source: "Indirect service", target: "checkout", relation: "CONSUMES", evidenceIds: [] },
    { id: "related", source: "work", target: "checkout", relation: "BLOCKS", evidenceIds: ["work"] },
  ],
  paths: consumers.map(([id]) => ({ nodeIds: [id, "finpay"], edgeIds: ["consumes-" + id], findingIds: ["removed-amount-" + id] })),
};
const coverage: Coverage = { complete: false, missingSources: ["Indirect service requirements"], warnings: ["Regression fixture covers the baseline version."] };
const syntheticReview: Review = {
  analysisId: "finpay-dev-only-sentinel-v1", issueKey: mockKey, proposal: draft, freshness: "CURRENT",
  generatedAt: "2026-12-21T10:00:00Z", revision: "7", sourceRevisions: [{ sourceId: "payment-contract", version: "v1" }],
  risk: { score: 67, level: "HIGH", breakdown: { compatibility: 45, decision: 12, testCoverage: 10 } },
  summary: "The proposal removes amount from the payments response used by three confirmed consumers.",
  recommendation: "Restore amount during the migration and update regression coverage.",
  coverage, findings: [...confirmed, decision, test], evidence: evidence.filter(item => item.id !== "ledger"), graph,
};
const restore: ApiContract = { ...proposed, response: { ...proposed.response, amount: amount! } };
const variants: Record<Scenario, Omit<Comparison, "analysisId" | "scenario" | "before">> = {
  RESTORE_REMOVED_FIELDS: {
    simulationId: "local-restore-fields", candidate: restore,
    after: { risk: { score: 22, level: "MEDIUM", breakdown: { decision: 12, testCoverage: 10 } }, coverage },
    resolved: confirmed, remaining: [decision, test], introduced: [], comparableCoverage: true, riskReduction: 45,
  },
  RESTORE_ORIGINAL_TYPES: {
    simulationId: "local-restore-types", candidate: proposed, after: syntheticReview,
    resolved: [], remaining: syntheticReview.findings, introduced: [], comparableCoverage: true, riskReduction: 0,
  },
  RESTORE_BASELINE: {
    simulationId: "local-restore-baseline", candidate: baseline,
    after: { risk: { score: null, level: "NOT_EVALUATED", breakdown: {} }, coverage: { ...coverage, missingSources: ["Alternative test coverage"] } },
    resolved: [...confirmed, decision], remaining: [test], introduced: [], comparableCoverage: false, riskReduction: null,
  },
};

export function mockRuntime(options: { mode?: "strict" | "empty" | "error"; partial?: boolean } = {}): { client: Client; host: Host } {
  const sample = structuredClone(syntheticReview);
  if (options.mode === "strict") {
    sample.findings = [...sample.findings, strict];
    sample.evidence = [...sample.evidence, evidence.find(item => item.id === "ledger")!];
  }
  let active = sample;
  const previews = new Map<string, Preview>();
  const outcomes = new Map<string, Creation>();
  let nextPreview = 0;
  let locked = false;
  const clone = <T,>(value: T) => success(structuredClone(value));
  const client: Client = {
    async getIssueContext(key) {
      return key === mockKey ? clone({ issueKey: mockKey, title: "FinPay payments response migration", proposal: draft, canEdit: true, canCreate: true })
        : failure("RESOURCE_UNAVAILABLE");
    },
    async getLatestAnalysis(key) {
      if (key !== mockKey) return failure("RESOURCE_UNAVAILABLE");
      return clone(options.mode === "empty" ? null : sample);
    },
    async analyzeChange(proposal) {
      if (options.mode === "error") return failure("RATE_LIMITED");
      if (proposal.issueKey !== mockKey) return failure("RESOURCE_UNAVAILABLE");
      if (JSON.stringify(proposal) !== JSON.stringify(draft)) return failure("INTEGRATION_UNAVAILABLE", false);
      previews.clear();
      active = structuredClone(sample);
      return clone(active);
    },
    async getEvidence({ analysisId, findingId }) {
      const finding = active.findings.find(item => item.id === findingId);
      return analysisId !== active.analysisId || !finding ? failure("RESOURCE_UNAVAILABLE") : clone({
        sources: active.evidence.filter(source => finding.evidenceIds.includes(source.id)), coverage,
        ...(finding.consumerId && finding.field === "amount" ? { expected: "amount: required number", proposed: "amount omitted" } : {}),
      });
    },
    async simulateChange({ analysisId, scenario }) {
      if (analysisId !== active.analysisId) return failure("STALE_ANALYSIS");
      const variant = variants[scenario];
      return clone({
        ...variant, analysisId, scenario, before: active,
        ...(options.mode === "strict" ? {
          remaining: scenario === "RESTORE_BASELINE" ? variant.remaining : [...variant.remaining, strict],
          resolved: scenario === "RESTORE_BASELINE" ? [...variant.resolved, strict] : variant.resolved,
          comparableCoverage: false, riskReduction: null,
        } : {}),
      });
    },
    async prepareMitigation(candidate: Candidate) {
      if (candidate.analysisId !== active.analysisId ||
        (candidate.scenario && variants[candidate.scenario].simulationId !== candidate.simulationId)) return failure("STALE_ANALYSIS");
      const batch: Preview = {
        previewId: "local-preview-" + ++nextPreview, candidate, eligible: !locked,
        tasks: [
          { id: "fixture", title: "Update FinPay response fixture", destination: "MOCKQA", findingIds: [test.id], description: "Cover the selected response contract." },
          { id: "decision", title: "Review deprecation milestones", destination: "MOCKPAY", findingIds: [decision.id] },
          ...(!candidate.scenario ? [{ id: "consumer", title: "Coordinate Checkout compatibility", destination: "MOCKPAY", findingIds: [confirmed[0]!.id] }] : []),
        ],
      };
      previews.set(batch.previewId!, batch);
      return clone(batch);
    },
    async createMitigationTasks({ previewId, selectedTaskIds, idempotencyKey }) {
      const previous = outcomes.get(idempotencyKey);
      if (previous) return clone(previous);
      const batch = previews.get(previewId);
      if (locked || !batch || !selectedTaskIds.length || new Set(selectedTaskIds).size !== selectedTaskIds.length ||
        selectedTaskIds.some(id => !batch.tasks.some(task => task.id === id))) return failure("STALE_ANALYSIS");
      locked = true;
      const outcome: Creation = { created: [], failed: [], unknown: [] };
      selectedTaskIds.forEach((taskId, index) => {
        if (options.partial && index === 1) outcome.failed.push({ taskId, message: "Synthetic project permission denied." });
        else if (options.partial && index === 2) outcome.unknown.push({ taskId, message: "Synthetic outcome unknown. Check existing tasks." });
        else outcome.created.push({ taskId, issueKey: "MOCKTASK-" + (index + 1) });
      });
      outcomes.set(idempotencyKey, outcome);
      return clone(outcome);
    },
  };
  return { client, host: { mock: true, mockNotice: "Local mock data — not connected to Jira", async issue() { return mockKey; }, async theme() {}, async navigate() {}, async radius() { return "unavailable"; } } };
}
