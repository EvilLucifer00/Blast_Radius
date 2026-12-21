import { describe, expect, it, vi } from "vitest";
import { contextKey, sourceTarget } from "../../src/frontend/api";
import { forgeClient, forgeRuntime } from "../../src/frontend/forgeClient";
import { mockKey, mockRuntime } from "../../src/frontend/mockClient";
import { graphLayout, graphView } from "../../src/frontend/graph";
import { proposalRows, toProposal } from "../../src/frontend/proposal";

const coverage = { complete: true, missingSources: [], warnings: [] };
async function snapshot() {
  const snapshot = await mockRuntime().client.getLatestAnalysis(mockKey);
  if (!snapshot.ok || !snapshot.data) throw new Error("Expected a test snapshot");
  return snapshot.data;
}
async function wire(score: number | null = 0) {
  const base = await snapshot();
  return {
    status: "OK", coverage, truncated: false, data: {
      analysisId: base.analysisId, issue: { id: "11", key: mockKey, version: "7" },
      proposal: base.proposal, freshness: "CURRENT", sourceRevisions: [],
      result: { risk: { score, level: "UNMAPPED", breakdown: { compatibility: 0 } }, recommendation: "Keep both fields",
        summary: "Check consumer requirements", coverage, findings: [], evidence: [] },
    },
  };
}
describe("Forge resolver mapping", () => {
  it.each([0, null])("preserves the backend risk value %s", async score => {
    const invoke = vi.fn().mockResolvedValue(await wire(score));
    const result = await forgeClient(invoke).getLatestAnalysis(mockKey);
    expect(invoke).toHaveBeenCalledWith("getLatestAnalysis", { issueKey: mockKey });
    expect(result).toMatchObject({ ok: true, data: { risk: { score, level: "UNMAPPED" }, recommendation: "Keep both fields" } });
  });
  it("validates nested snapshots and matches the requested issue", async () => {
    const payload = await wire();
    for (const untrusted of [null, { ...payload, data: { ...payload.data, freshness: "unexpected" } }, await wire(101),
      { ...payload, data: { ...payload.data, issue: { ...payload.data.issue, key: "OTHER-1" } } }]) {
      expect(await forgeClient(vi.fn().mockResolvedValue(untrusted)).getLatestAnalysis(mockKey)).toMatchObject({
        ok: false, error: { code: "MALFORMED_RESPONSE" },
      });
    }
    expect(await forgeClient(vi.fn().mockResolvedValue({ ...payload, data: null })).getLatestAnalysis(mockKey)).toEqual({ ok: true, data: null });
  });
  it("sends the shared proposal shape and does not replace bridge errors with mock data", async () => {
    const invoke = vi.fn().mockRejectedValue(new Error("private raw exception"));
    const { proposal } = await snapshot();
    expect(await forgeClient(invoke).analyzeChange(proposal)).toMatchObject({ ok: false, error: { code: "INTEGRATION_UNAVAILABLE" } });
    expect(invoke).toHaveBeenCalledExactlyOnceWith("analyzeChange", { proposal });
  });
  it("sanitizes backend errors and never calls the live commit", async () => {
    const invoke = vi.fn().mockResolvedValue({ status: "ERROR", code: "PRIVATE", message: "secret", retryable: false, requestId: "req-1" });
    const client = forgeClient(invoke);
    const error = await client.getLatestAnalysis(mockKey);
    expect(error).toMatchObject({ error: { code: "INTERNAL_ERROR", requestId: "req-1", retryable: false } });
    expect(JSON.stringify(error)).not.toContain("secret");
    expect(await client.createMitigationTasks({ previewId: "token", selectedTaskIds: ["task"], idempotencyKey: "key" })).toMatchObject({ ok: false });
    expect(invoke).toHaveBeenCalledTimes(1);
  });
  it.each(["RESTORE_REMOVED_FIELDS", "RESTORE_ORIGINAL_TYPES", "RESTORE_BASELINE"] as const)("forwards scenario %s", async scenario => {
    const payload = await wire();
    const { result } = payload.data;
    const invoke = vi.fn().mockResolvedValue({ ...payload, data: { mode: "SIMULATION", comparison: {
      before: result, after: result, resolved: [], remaining: [], introduced: [], comparableCoverage: false, riskReduction: null,
    } } });
    expect(await forgeClient(invoke).simulateChange({ analysisId: "saved", scenario })).toMatchObject({ ok: true, data: { analysisId: "saved", scenario, riskReduction: null } });
    expect(invoke).toHaveBeenCalledExactlyOnceWith("simulateChange", { analysisId: "saved", scenario });
  });
  it("keeps the shared preview read-only", async () => {
    const invoke = vi.fn().mockResolvedValue({ status: "OK", data: {
      approvalRequired: true, createdIssues: [], tasks: [{ title: "Refresh fixture", destination: "TEST", findingIds: ["finding"] }],
    }, coverage, truncated: false });
    expect(await forgeClient(invoke).prepareMitigation({ analysisId: "saved", scenario: "RESTORE_BASELINE" })).toMatchObject({
      ok: true, data: { eligible: false, tasks: [{ title: "Refresh fixture" }] },
    });
    expect(invoke).toHaveBeenCalledExactlyOnceWith("prepareMitigation", { analysisId: "saved", scenario: "RESTORE_BASELINE" });
  });
});
describe("Host bridge", () => {
  it("extracts valid issue context and validates same-site source targets", () => {
    expect(contextKey({ extension: { issue: { key: "PAY-24" } } })).toBe("PAY-24");
    expect(contextKey({ extension: { issue: { key: "../SECRET" } } })).toBeNull();
    expect(contextKey(null)).toBeNull();
    const source = { id: "id", source: "CONFLUENCE", title: "Decision" } as const;
    expect(sourceTarget({ ...source, href: "/wiki/spaces/PAY/pages/23/ADR-17" })).toBe("/wiki/spaces/PAY/pages/23/ADR-17");
    for (const href of ["//example.org", "javascript:alert(1)", "/wiki/spaces/../pages/23", "/wiki/spaces/PAY/pages/23?redirect=https://example.org"]) {
      expect(sourceTarget({ ...source, href })).toBeNull();
    }
    expect(sourceTarget({ id: "1", source: "JIRA", title: "Issue", ref: "PAY-24" })).toBe("/browse/PAY-24");
  });
  it("checks native Rovo availability and opens Radius using just IDs", async () => {
    const rovo = { isEnabled: vi.fn().mockResolvedValueOnce(false).mockRejectedValueOnce(new Error()).mockResolvedValue(true), open: vi.fn() };
    const router = { open: vi.fn() };
    const bridge = { rovo, router } as unknown as typeof import("@forge/bridge");
    const { host } = forgeRuntime(bridge);
    await expect(host.radius("PAY-24")).resolves.toBe("unavailable");
    await expect(host.radius("PAY-24")).resolves.toBe("unavailable");
    await expect(host.radius("PAY-24", undefined, "finding")).resolves.toBe("unavailable");
    expect(rovo.open).not.toHaveBeenCalled();
    await expect(host.radius("PAY-24", "saved", "finding")).resolves.toBe("opened");
    expect(rovo.open).toHaveBeenCalledExactlyOnceWith({ type: "forge", agentName: "Radius", agentKey: "radius-agent",
      prompt: "Investigate Jira issue PAY-24. Use BlastRadius analysis saved. Explain finding finding with source evidence." });
    await host.navigate("/browse/PAY-24");
    expect(router.open).toHaveBeenCalledWith("/browse/PAY-24");
    await expect(mockRuntime().host.radius(mockKey)).resolves.toBe("unavailable");
  });
});
describe("Proposal and graph", () => {
  it("rejects duplicate and reserved names, unsupported field types and mismatched operations", async () => {
    const { proposal } = await snapshot();
    const draft = proposalRows(proposal.proposed);
    expect(toProposal(proposal, draft).proposal).toEqual(proposal);
    const original = structuredClone(proposal);
    for (const name of ["__proto__", "prototype", "constructor", "currency"]) {
      const rows = structuredClone(draft);
      rows.response[0]!.name = name;
      expect(toProposal(proposal, rows).proposal).toBeUndefined();
    }
    draft.response[0] = { ...draft.response[0]!, type: "unsupported" };
    expect(toProposal(proposal, draft).error).toMatch(/type/);
    expect(toProposal({ ...proposal, proposed: { ...proposal.proposed, method: "GET" } }, draft).error).toMatch(/method/);
    expect(proposal).toEqual(original);
  });
  it("preserves direction and stable IDs, flags invalid edges, and lays out cycles and disconnected nodes", async () => {
    const { graph } = await snapshot();
    if (!graph) throw new Error("Expected graph fixture");
    const cycle = { id: "cycle", source: "finpay", target: "checkout", relation: "CONSUMES", evidenceIds: [] };
    const result = graphView({ ...graph, edges: [...graph.edges, cycle, { ...cycle, id: "dangling", target: "missing" }] },
      "finpay", "removed-amount-checkout", "All", new Set(["removed-amount-checkout"]));
    expect(result.invalid).toBe(1);
    expect(result.drawn).toContainEqual(cycle);
    expect(result.drawn).toContainEqual(expect.objectContaining({ id: "consumes-checkout", source: "checkout", target: "finpay" }));
    expect(result.drawn).toContainEqual(expect.objectContaining({ id: "related", relation: "BLOCKS" }));
    expect(result.selection?.nodeIds).toEqual(["checkout", "finpay"]);
    const ids = [...result.nodes.keys(), "disconnected"];
    const positions = graphLayout(ids, result.drawn, "finpay").positions;
    expect(positions.size).toBe(ids.length);
    expect(graphLayout(ids, result.drawn, "finpay").positions).toEqual(positions);
  });
  it("caps the rendered graph while retaining the retrieved list and selected path", async () => {
    const { graph } = await snapshot();
    if (!graph) throw new Error("Expected graph fixture");
    const extra = Array.from({ length: 100 }, (_, index) => ({ id: "other-" + index, label: "Other", kind: "JIRA", findingIds: [] }));
    const result = graphView({ ...graph, nodes: [...graph.nodes, ...extra] }, "finpay", "removed-amount-checkout", "All", new Set());
    expect(result.rendered).toHaveLength(80);
    expect(result.rendered.map(node => node.id)).toContain("checkout");
    expect(result.nodes.size).toBe(100 + graph.nodes.length);
  });
});
describe("Development workflow fixtures", () => {
  it("retains both fields and keeps strict consumers in the backend-shaped comparison", async () => {
    const { client } = mockRuntime({ mode: "strict" });
    const review = await client.getLatestAnalysis(mockKey);
    if (!review.ok || !review.data?.analysisId) throw new Error("Expected saved review");
    const input = { analysisId: review.data.analysisId, scenario: "RESTORE_REMOVED_FIELDS" } as const;
    const result = await client.simulateChange(input);
    if (!result.ok) throw new Error("Expected comparison");
    expect(Object.keys(result.data.candidate?.response ?? {})).toEqual(expect.arrayContaining(["amount", "total_amount"]));
    expect(result.data.resolved).toHaveLength(3);
    expect(result.data.remaining.map(item => item.id)).toContain("strict-schema");
    expect(review.data.proposal.proposed.response).not.toHaveProperty("amount");
    expect(await client.prepareMitigation({ ...input, simulationId: "wrong" })).toMatchObject({ ok: false, error: { code: "STALE_ANALYSIS" } });
  });
  it("reports distinct success, failure and unknown outcomes with idempotent mock replay", async () => {
    const { client } = mockRuntime({ partial: true });
    const original = await snapshot();
    const preview = await client.prepareMitigation({ analysisId: original.analysisId! });
    if (!preview.ok || !preview.data.previewId) throw new Error("Expected preview");
    const request = { previewId: preview.data.previewId, selectedTaskIds: ["fixture", "decision", "consumer"], idempotencyKey: "key" };
    const result = await client.createMitigationTasks(request);
    expect(result).toMatchObject({ ok: true, data: {
      created: [{ taskId: "fixture", issueKey: "MOCKTASK-1" }], failed: [{ taskId: "decision" }], unknown: [{ taskId: "consumer" }],
    } });
    expect(await client.createMitigationTasks(request)).toEqual(result);
    expect(await client.createMitigationTasks({ ...request, idempotencyKey: "another" })).toMatchObject({ ok: false });
  });
});
