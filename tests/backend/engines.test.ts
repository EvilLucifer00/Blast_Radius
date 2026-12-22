import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { diffContracts, evaluateContracts } from "../../src/backend/engines/contract.engine";
import { evaluateDecisions, evaluateTestingEvidence } from "../../src/backend/engines/decision.engine";
import { validateEvidence } from "../../src/backend/engines/evidence.engine";
import {
  buildDependencyGraph,
  detectCycles,
  traverseDependents,
} from "../../src/backend/engines/graph.engine";
import { runAnalysisEngines } from "../../src/backend/engines/pipeline";
import { calculateRisk } from "../../src/backend/engines/risk.engine";
import { compareFindings, runSimulation } from "../../src/backend/engines/simulation.engine";
import type { ApiContract, ConsumerContract, Dependency, Service } from "../../src/backend/shared/types";
import { parseApiContract } from "../../src/backend/validators/schemas";
import {
  createPaymentContext,
  DEMO_NOW,
  scenarioAContract,
  scenarioBContract,
} from "./fixtures/paymentDemo";

describe("backend pure engines architectural guard", () => {
  it("contains no Forge, network, Date.now, or Math.random imports in engines/", () => {
    const enginesDir = join(process.cwd(), "src/backend/engines");
    const files = readdirSync(enginesDir).filter((f) => f.endsWith(".ts"));
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const source = readFileSync(join(enginesDir, file), "utf8");
      expect(source).not.toMatch(/@forge\//);
      expect(source).not.toMatch(/\bDate\.now\s*\(/);
      expect(source).not.toMatch(/\bMath\.random\s*\(/);
      expect(source).not.toMatch(/\bfetch\s*\(/);
    }
  });
});

describe("golden scenarios A and B", () => {
  it("matches golden Scenario A exactly", () => {
    const ctx = createPaymentContext(scenarioAContract);
    const result = runAnalysisEngines(ctx, { analysisId: "AN-PAY-142-test-a", now: DEMO_NOW });

    const byType = (type: string) => result.findings.filter((f) => f.type === type).length;
    expect(byType("CONTRACT_BREAK")).toBe(3);
    expect(byType("DEPENDENCY_IMPACT")).toBe(3);
    expect(byType("DECISION_VIOLATION")).toBe(1);
    expect(byType("STALE_TEST")).toBe(1);
    expect(result.findings).toHaveLength(8);

    expect(result.summary).toEqual({
      affectedServices: 6,
      affectedTeams: 5,
      confirmedBreaks: 3,
      potentialImpacts: 3,
      decisionViolations: 1,
    });

    expect(result.risk.score).toBe(75);
    expect(result.risk.level).toBe("CRITICAL");
    expect(result.risk.recommendation).toBe("HOLD_FOR_REVIEW");
    expect(result.risk.evaluatedWeight).toBe(80);
    expect(result.risk.missing).toEqual(["incident", "conflict"]);
    expect(result.coverage.complete).toBe(false);
    expect(result.status).toBe("PARTIAL");

    // Transitive impacts must never be CONFIRMED
    for (const f of result.findings.filter((item) => item.type === "DEPENDENCY_IMPACT")) {
      expect(f.confidence).toBe("POTENTIAL");
    }

    // Determinism: running twice produces identical output
    const second = runAnalysisEngines(ctx, { analysisId: "AN-PAY-142-test-a", now: DEMO_NOW });
    expect(second).toEqual(result);
  });

  it("matches golden Scenario B and A->B simulation exactly", () => {
    const ctxA = createPaymentContext(scenarioAContract);
    const snapshotBefore = structuredClone(ctxA);
    const resA = runAnalysisEngines(ctxA, { analysisId: "AN-PAY-142-test-a", now: DEMO_NOW });

    const ctxB = createPaymentContext(scenarioBContract);
    const resB = runAnalysisEngines(ctxB, { analysisId: "AN-PAY-142-test-b", now: DEMO_NOW });

    expect(resB.findings).toHaveLength(1);
    expect(resB.findings[0]?.type).toBe("STALE_TEST");
    expect(resB.risk.score).toBe(10);
    expect(resB.risk.level).toBe("LOW");
    expect(resB.risk.recommendation).toBe("CONDITIONAL_REVIEW");
    expect(resB.summary.affectedServices).toBe(0);

    const sim = runSimulation({
      baseContext: ctxA,
      beforeResult: resA,
      proposedContract: scenarioBContract,
      scenarioName: "Keep amount and add total_amount",
      simulationId: "SIM-1",
      now: DEMO_NOW,
    });

    expect(sim.riskReduction).toBe(65);
    expect(sim.resolved).toHaveLength(7);
    expect(sim.remaining).toHaveLength(1);
    expect(sim.introduced).toHaveLength(0);
    expect(sim.comparableCoverage).toBe(true);

    // Input immutability
    expect(ctxA).toEqual(snapshotBefore);
  });

  it("same-contract simulation shows no change and rejects mismatched contract id", () => {
    const ctxA = createPaymentContext(scenarioAContract);
    const resA = runAnalysisEngines(ctxA, { analysisId: "AN-PAY-142-test-a", now: DEMO_NOW });
    const sim = runSimulation({
      baseContext: ctxA,
      beforeResult: resA,
      proposedContract: scenarioAContract,
      scenarioName: "No-op",
      simulationId: "SIM-noop",
      now: DEMO_NOW,
    });
    expect(sim.riskReduction).toBe(0);
    expect(sim.resolved).toHaveLength(0);
    expect(sim.introduced).toHaveLength(0);
    expect(sim.remaining).toHaveLength(resA.findings.length);

    expect(() =>
      runSimulation({
        baseContext: ctxA,
        beforeResult: resA,
        proposedContract: { ...scenarioAContract, id: "different-api" },
        scenarioName: "Invalid",
        simulationId: "SIM-bad",
        now: DEMO_NOW,
      }),
    ).toThrow("must match baseline");
  });
});

describe("graph engine", () => {
  const mkSvc = (id: string): Service => ({
    id,
    name: id,
    criticality: "MEDIUM",
    contractIds: [],
  });
  const mkDep = (id: string, consumerId: string, providerId: string): Dependency => ({
    id,
    consumerId,
    providerId,
    relation: "DEPENDS_ON",
    requiredFields: [],
    evidenceIds: [],
    confidence: "CONFIRMED",
  });

  it("rejects unknown endpoints and handles cycles without looping", () => {
    const services = [mkSvc("a"), mkSvc("b"), mkSvc("c"), mkSvc("isolated")];
    const deps = [
      mkDep("d1", "b", "a"),
      mkDep("d2", "c", "b"),
      mkDep("d3", "a", "c"),
      mkDep("bad", "ghost", "a"),
    ];
    const graph = buildDependencyGraph(services, deps);
    expect(graph.warnings).toHaveLength(1);

    const cycles = detectCycles(graph);
    expect(cycles.hasCycles).toBe(true);
    expect(cycles.warnings.length).toBeGreaterThan(0);

    const traversal = traverseDependents(graph, ["a"]);
    expect(traversal.depths.get("a")).toBe(0);
    expect(traversal.depths.get("b")).toBe(1);
    expect(traversal.depths.get("c")).toBe(2);
    expect(traversal.depths.has("isolated")).toBe(false);
  });

  it("counts diamond paths once and marks depth overflow as truncated", () => {
    const services = ["s0", "s1", "s2", "s3", "s4", "s5", "s6"].map(mkSvc);
    const deps = [
      mkDep("e1", "s1", "s0"),
      mkDep("e2", "s2", "s0"),
      mkDep("e3", "s3", "s1"),
      mkDep("e4", "s3", "s2"),
      mkDep("e5", "s4", "s3"),
      mkDep("e6", "s5", "s4"),
      mkDep("e7", "s6", "s5"),
    ];
    const graph = buildDependencyGraph(services, deps);
    const traversal = traverseDependents(graph, ["s0"], { maxDepth: 3 });
    expect(traversal.depths.get("s3")).toBe(2);
    expect(traversal.paths.get("s3")).toEqual(["s0", "s1", "s3"]);
    expect(traversal.depths.has("s5")).toBe(false);
    expect(traversal.truncated).toBe(true);
    expect(traversal.warnings.length).toBeGreaterThan(0);
  });
});

describe("contract engine", () => {
  const base: ApiContract = {
    id: "api-1",
    serviceId: "svc-a",
    version: "1.0",
    endpoint: "/items",
    method: "POST",
    request: {
      name: { type: "string", required: true },
      count: { type: "number", required: false },
    },
    response: {
      id: { type: "string", required: true },
      price: { type: "number", required: true },
      alreadyBroken: { type: "string", required: false },
    },
  };

  it("validates nested contract fields as INVALID_CONTRACT", () => {
    expect(() =>
      parseApiContract({
        ...base,
        response: {
          nested: { type: "object", required: true, properties: { a: { type: "string" } } },
        },
      }),
    ).toThrow(/Nested or unsupported/);
  });

  it("treats integer as satisfying number, not vice versa", () => {
    const servicesById = new Map<string, Service>([
      ["c1", { id: "c1", name: "c1", criticality: "HIGH", contractIds: [] }],
    ]);
    const consumer: ConsumerContract = {
      id: "cc1",
      consumerId: "c1",
      providerContractId: "api-1",
      expectedResponseFields: { id: "string", price: "number" },
      allowsAdditionalFields: true,
      evidenceIds: [],
    };
    const intProposed: ApiContract = {
      ...base,
      version: "2.0",
      response: { ...base.response, price: { type: "integer", required: true } },
    };
    const okEval = evaluateContracts({
      existing: base,
      proposed: intProposed,
      consumers: [consumer],
      servicesById,
      directDependents: [],
      contractEvidenceIds: [],
    });
    expect(okEval.findings).toHaveLength(0);

    const numToIntConsumer: ConsumerContract = {
      ...consumer,
      expectedResponseFields: { id: "string", price: "integer" },
    };
    const failEval = evaluateContracts({
      existing: { ...base, response: { ...base.response, price: { type: "integer", required: true } } },
      proposed: base,
      consumers: [numToIntConsumer],
      servicesById,
      directDependents: [],
      contractEvidenceIds: [],
    });
    expect(failEval.findings).toHaveLength(1);
    expect(failEval.findings[0]?.confidence).toBe("CONFIRMED");
  });

  it("ignores pre-existing breakage and warns instead of reporting regression", () => {
    const servicesById = new Map<string, Service>([
      ["c1", { id: "c1", name: "c1", criticality: "HIGH", contractIds: [] }],
    ]);
    const consumer: ConsumerContract = {
      id: "cc1",
      consumerId: "c1",
      providerContractId: "api-1",
      expectedResponseFields: { id: "string", alreadyBroken: "string" },
      allowsAdditionalFields: true,
      evidenceIds: [],
    };
    const proposed: ApiContract = {
      ...base,
      version: "2.0",
      response: { ...base.response, extraOptional: { type: "boolean", required: false } },
    };
    const evalRes = evaluateContracts({
      existing: base,
      proposed,
      consumers: [consumer],
      servicesById,
      directDependents: [],
      contractEvidenceIds: [],
    });
    expect(evalRes.findings).toHaveLength(0);
    expect(evalRes.warnings.some((w) => w.includes("Pre-existing"))).toBe(true);
  });

  it("evaluates request changes matrix, strict consumer, endpoint change, and consumerless dependent", () => {
    const servicesById = new Map<string, Service>([
      ["c1", { id: "c1", name: "c1", criticality: "HIGH", contractIds: [] }],
      ["c2", { id: "c2", name: "c2", criticality: "MEDIUM", contractIds: [] }],
      ["c3", { id: "c3", name: "c3", criticality: "LOW", contractIds: [] }],
    ]);
    const consumers: ConsumerContract[] = [
      {
        id: "cc1",
        consumerId: "c1",
        providerContractId: "api-1",
        expectedResponseFields: { id: "string" },
        sentRequestFields: ["name"], // missing newly required 'tenant'
        allowsAdditionalFields: false, // strict
        evidenceIds: [],
      },
      {
        id: "cc2",
        consumerId: "c2",
        providerContractId: "api-1",
        expectedResponseFields: { id: "string" },
        // sentRequestFields omitted -> unknown -> POTENTIAL
        allowsAdditionalFields: true,
        evidenceIds: [],
      },
    ];
    const proposed: ApiContract = {
      ...base,
      endpoint: "/v2/items",
      version: "2.0",
      request: {
        ...base.request,
        tenant: { type: "string", required: true },
        name: { type: "integer", required: true },
      },
      response: {
        ...base.response,
        addedStrict: { type: "string", required: false },
      },
    };
    const evalRes = evaluateContracts({
      existing: base,
      proposed,
      consumers,
      servicesById,
      directDependents: [
        {
          id: "d3",
          consumerId: "c3",
          providerId: "svc-a",
          relation: "DEPENDS_ON",
          requiredFields: [],
          evidenceIds: [],
          confidence: "INFERRED",
        },
      ],
      contractEvidenceIds: [],
    });

    const find = (consumerId: string, field?: string) =>
      evalRes.findings.find((f) => f.consumerId === consumerId && f.field === field);

    expect(find("c1", "endpoint")?.confidence).toBe("CONFIRMED");
    expect(find("c1", "tenant")?.confidence).toBe("CONFIRMED");
    expect(find("c1", "name")?.confidence).toBe("CONFIRMED");
    expect(find("c1", "addedStrict")?.confidence).toBe("CONFIRMED");
    expect(find("c2", "tenant")?.confidence).toBe("POTENTIAL");
    expect(find("c2", "name")?.confidence).toBe("POTENTIAL");
    expect(find("c3")?.confidence).toBe("UNKNOWN");

    // Verify contractFactor is null when dependents exist with no consumer contracts and risky change
    const noContractEval = evaluateContracts({
      existing: base,
      proposed,
      consumers: [],
      servicesById,
      directDependents: [
        {
          id: "d3",
          consumerId: "c3",
          providerId: "svc-a",
          relation: "DEPENDS_ON",
          requiredFields: [],
          evidenceIds: [],
          confidence: "INFERRED",
        },
      ],
      contractEvidenceIds: [],
    });
    expect(noContractEval.contractFactor).toBeNull();
  });
});

describe("decisions, testing evidence, evidence validation, and risk", () => {
  const base: ApiContract = {
    id: "api-1",
    serviceId: "svc-a",
    version: "1.0",
    endpoint: "/x",
    method: "GET",
    request: {},
    response: {
      oldField: { type: "string", required: true, deprecated: true, deprecatedSinceRelease: 5 },
      undeprecated: { type: "string", required: true },
    },
  };
  const proposed: ApiContract = {
    ...base,
    version: "2.0",
    response: {},
  };

  it("ignores superseded decisions, enforces cycles, and applies unexpired exceptions only", () => {
    const diffs = diffContracts(base, proposed);
    const resSuperseded = evaluateDecisions({
      sourceServiceId: "svc-a",
      existing: base,
      diffs,
      decisions: [
        {
          id: "ADR-old",
          title: "Old",
          status: "SUPERSEDED",
          ruleType: "BACKWARD_COMPATIBILITY",
          applicableServiceIds: ["svc-a"],
          minimumDeprecationCycles: 2,
          severity: "CRITICAL",
          sourcePageId: "1",
          sourceVersion: 1,
        },
      ],
      exceptions: [],
      currentRelease: 5,
      now: DEMO_NOW,
    });
    expect(resSuperseded.findings).toHaveLength(0);
    expect(resSuperseded.decisionFactor).toBe(0);

    // At release 7, oldField elapsed 2 cycles (ok), undeprecated violated
    const resActive = evaluateDecisions({
      sourceServiceId: "svc-a",
      existing: base,
      diffs,
      decisions: [
        {
          id: "ADR-1",
          title: "Compat",
          status: "ACTIVE",
          ruleType: "BACKWARD_COMPATIBILITY",
          applicableServiceIds: ["svc-a"],
          minimumDeprecationCycles: 2,
          severity: "HIGH",
          sourcePageId: "2",
          sourceVersion: 1,
        },
      ],
      exceptions: [
        { id: "ex-expired", decisionId: "ADR-1", serviceId: "svc-a", expiresAt: "2020-01-01T00:00:00Z", evidenceIds: [] },
      ],
      currentRelease: 7,
      now: DEMO_NOW,
    });
    expect(resActive.findings).toHaveLength(1);
    expect(resActive.findings[0]?.field).toBe("undeprecated");
    expect(resActive.appliedExceptions).toEqual([]);

    // Unexpired exception suppresses violation
    const resWithEx = evaluateDecisions({
      sourceServiceId: "svc-a",
      existing: base,
      diffs,
      decisions: [
        {
          id: "ADR-1",
          title: "Compat",
          status: "ACTIVE",
          ruleType: "BACKWARD_COMPATIBILITY",
          applicableServiceIds: ["svc-a"],
          minimumDeprecationCycles: 2,
          severity: "HIGH",
          sourcePageId: "2",
          sourceVersion: 1,
        },
      ],
      exceptions: [
        { id: "ex-valid", decisionId: "ADR-1", serviceId: "svc-a", expiresAt: "2030-01-01T00:00:00Z", evidenceIds: [] },
      ],
      currentRelease: 7,
      now: DEMO_NOW,
    });
    expect(resWithEx.findings).toHaveLength(0);
    expect(resWithEx.appliedExceptions).toEqual(["ex-valid"]);

    // Missing currentRelease produces UNKNOWN decision finding
    const resMissingRel = evaluateDecisions({
      sourceServiceId: "svc-a",
      existing: { ...base, response: { oldField: base.response["oldField"]! } },
      diffs: diffContracts(
        { ...base, response: { oldField: base.response["oldField"]! } },
        proposed,
      ),
      decisions: [
        {
          id: "ADR-1",
          title: "Compat",
          status: "ACTIVE",
          ruleType: "BACKWARD_COMPATIBILITY",
          applicableServiceIds: ["svc-a"],
          minimumDeprecationCycles: 2,
          severity: "HIGH",
          sourcePageId: "2",
          sourceVersion: 1,
        },
      ],
      exceptions: [],
      now: DEMO_NOW,
    });
    expect(resMissingRel.findings[0]?.confidence).toBe("UNKNOWN");
    expect(resMissingRel.decisionFactor).toBeNull();
  });

  it("handles testing evidence states and downgrades unverified CONFIRMED findings", () => {
    expect(
      evaluateTestingEvidence({
        sourceServiceId: "svc-a",
        proposed,
        hasContractChanges: false,
        testEvidence: [],
      }).testingFactor,
    ).toBe(0);

    const missing = evaluateTestingEvidence({
      sourceServiceId: "svc-a",
      proposed,
      hasContractChanges: true,
      testEvidence: [],
    });
    expect(missing.testingFactor).toBe(1);
    expect(missing.findings[0]?.confidence).toBe("UNKNOWN");

    const validated = validateEvidence(
      [{ id: "ev-1", source: "CONTRACT", sourceId: "c", title: "C", retrievedAt: DEMO_NOW }],
      [
        {
          id: "f1",
          fingerprint: "fp1",
          type: "CONTRACT_BREAK",
          severity: "HIGH",
          confidence: "CONFIRMED",
          title: "T",
          description: "D",
          serviceId: "s",
          evidenceIds: ["ev-missing"],
          recommendation: "R",
          status: "OPEN",
        },
      ],
    );
    expect(validated.findings[0]?.confidence).toBe("POTENTIAL");
    expect(validated.warnings).toHaveLength(1);
  });

  it("computes unknown score and recommendation precedence", () => {
    const unknownRisk = calculateRisk({
      contractFactor: null,
      dependencyFactor: null,
      decisionFactor: null,
      incidentFactor: null,
      testingFactor: null,
      conflictFactor: null,
      findings: [],
      unavailableSources: ["CONFLUENCE"],
    });
    expect(unknownRisk.score).toBeNull();
    expect(unknownRisk.level).toBe("UNKNOWN");
    expect(unknownRisk.recommendation).toBe("ADDITIONAL_VERIFICATION");

    const cmp = compareFindings([], []);
    expect(cmp).toEqual({ resolved: [], introduced: [], remaining: [] });
  });
});
