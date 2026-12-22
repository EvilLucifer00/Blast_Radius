import { buildPaymentDemoConfig } from "../../../src/backend/config/demo.config";
import type { AnalysisContext, ApiContract, Evidence, JiraIssue } from "../../../src/backend/shared/types";

export const DEMO_NOW = "2026-12-22T04:00:00.000Z";

export const demoIssue: JiraIssue = {
  id: "10142",
  key: "PAY-142",
  summary: "Replace amount with total_amount in payment API",
  descriptionText: "Change POST /payments response schema to version 2.0.",
  issueType: "Story",
  status: "In Progress",
  projectKey: "PAY",
  components: ["payment-api"],
  labels: [],
  links: [],
  fixVersions: ["2.0"],
  updatedAt: "2026-12-22T03:00:00.000Z",
};

export const demoEvidence: Evidence[] = [
  { id: "contract:payment-api-v1", source: "CONTRACT", sourceId: "payment-api-v1", title: "Payment API v1", retrievedAt: DEMO_NOW },
  { id: "ev-consumer-checkout", source: "CONTRACT", sourceId: "consumer-checkout", title: "Checkout Consumer Contract", retrievedAt: DEMO_NOW },
  { id: "ev-consumer-refund", source: "CONTRACT", sourceId: "consumer-refund", title: "Refund Consumer Contract", retrievedAt: DEMO_NOW },
  { id: "ev-consumer-mobile", source: "CONTRACT", sourceId: "consumer-mobile", title: "Mobile Consumer Contract", retrievedAt: DEMO_NOW },
  { id: "ev-dep-checkout", source: "DEMO", sourceId: "dep-checkout-payment", title: "Checkout depends on Payment", retrievedAt: DEMO_NOW },
  { id: "ev-dep-refund", source: "DEMO", sourceId: "dep-refund-payment", title: "Refund depends on Payment", retrievedAt: DEMO_NOW },
  { id: "ev-dep-mobile", source: "DEMO", sourceId: "dep-mobile-payment", title: "Mobile depends on Payment", retrievedAt: DEMO_NOW },
  { id: "ev-dep-order", source: "DEMO", sourceId: "dep-order-checkout", title: "Order depends on Checkout", retrievedAt: DEMO_NOW },
  { id: "ev-dep-invoice", source: "DEMO", sourceId: "dep-invoice-refund", title: "Invoice depends on Refund", retrievedAt: DEMO_NOW },
  { id: "ev-dep-notification", source: "DEMO", sourceId: "dep-notification-order", title: "Notification depends on Order", retrievedAt: DEMO_NOW },
  { id: "decision:ADR-017", source: "CONFLUENCE", sourceId: "ADR-017", title: "ADR-017 Backward Compatibility Policy", version: "3", retrievedAt: DEMO_NOW },
  { id: "ev-test-payment-v1", source: "DEMO", sourceId: "test-payment-v1", title: "Payment API v1 Contract Tests", version: "1.0", retrievedAt: DEMO_NOW },
];

export const scenarioAContract: ApiContract = {
  id: "payment-api-v1",
  serviceId: "payment-service",
  version: "2.0",
  endpoint: "/payments",
  method: "POST",
  request: {},
  response: {
    payment_id: { type: "string", required: true },
    total_amount: { type: "number", required: true },
    status: { type: "string", required: true },
  },
};

export const scenarioBContract: ApiContract = {
  id: "payment-api-v1",
  serviceId: "payment-service",
  version: "2.0",
  endpoint: "/payments",
  method: "POST",
  request: {},
  response: {
    payment_id: { type: "string", required: true },
    amount: { type: "number", required: true },
    total_amount: { type: "number", required: true },
    status: { type: "string", required: true },
  },
};

export function createPaymentContext(proposedContract: ApiContract): AnalysisContext {
  const cfg = buildPaymentDemoConfig("PAY");
  const sourceService = cfg.services.find((s) => s.id === "payment-service")!;
  const existingContract = cfg.inlineContracts![0]!;
  return {
    issue: structuredClone(demoIssue),
    sourceService: structuredClone(sourceService),
    services: structuredClone(cfg.services),
    dependencies: structuredClone(cfg.dependencies),
    existingContract: structuredClone(existingContract),
    proposedContract: structuredClone(proposedContract),
    consumers: structuredClone(cfg.inlineConsumers ?? []),
    decisions: structuredClone(cfg.inlineDecisions ?? []),
    exceptions: structuredClone(cfg.exceptions),
    testEvidence: structuredClone(cfg.testEvidence),
    evidence: structuredClone(demoEvidence),
    currentRelease: cfg.currentRelease!,
    unavailableSources: [],
    warnings: [],
  };
}
