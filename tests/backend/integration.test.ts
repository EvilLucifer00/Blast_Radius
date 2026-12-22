import { describe, expect, it, vi } from "vitest";
import { composeBackend } from "../../src/backend/index";
import { adaptMember1GraphProvider } from "../../src/backend/adapters/member1.adapter";
import { createActions } from "../../src/agents/createActions";
import { createTeamworkGraphProvider } from "../../src/integrations/teamwork-graph/provider";
import { unsupportedRelationshipQuery } from "../../src/integrations/teamwork-graph/types";
import { forgeClient } from "../../src/frontend/forgeClient";
import { adfToText, extractAdfCodeBlocks, textToAdf } from "../../src/backend/integrations/adf";
import { createConfluenceClient } from "../../src/backend/integrations/confluence.client";
import { createHttpClient } from "../../src/backend/integrations/http";
import type { HttpResponse, HttpTransport } from "../../src/backend/integrations/http";
import { createJiraClient } from "../../src/backend/integrations/jira.client";
import { createInMemoryKvs } from "../../src/backend/repositories/kvs.interface";
import { createStorageRepository } from "../../src/backend/repositories/storage.repository";
import { createNoopLogger } from "../../src/backend/utils/logger";
import {
  createPaymentContext,
  DEMO_NOW,
  scenarioAContract,
  scenarioBContract,
} from "./fixtures/paymentDemo";

function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}): HttpResponse {
  const lower = new Map(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  const raw = typeof body === "string" ? body : JSON.stringify(body);
  return {
    status,
    headers: { get: (name) => lower.get(name.toLowerCase()) ?? null },
    json: async () => JSON.parse(raw) as unknown,
    text: async () => raw,
  };
}

function makeJiraIssuePayload(overrides: Record<string, unknown> = {}) {
  return {
    id: "10142",
    key: "PAY-142",
    fields: {
      summary: "Replace amount with total_amount",
      description: textToAdf("Update payment response schema."),
      issuetype: { name: "Story" },
      status: { name: "In Progress" },
      project: { key: "PAY" },
      components: [{ name: "payment-api" }],
      labels: [],
      issuelinks: [
        {
          type: { name: "Blocks", inward: "is blocked by", outward: "blocks" },
          outwardIssue: { key: "PAY-200" },
        },
      ],
      fixVersions: [{ name: "2.0" }],
      updated: "2026-12-22T03:00:00.000Z",
      ...overrides,
    },
  };
}

const defaultCreateMeta = {
  issueTypes: [{ id: "10001", name: "Task" }],
};
const defaultTaskFields = {
  fields: [
    { fieldId: "summary", name: "Summary", required: true, hasDefaultValue: false },
    {
      fieldId: "priority",
      name: "Priority",
      required: false,
      hasDefaultValue: true,
      allowedValues: [{ name: "Highest" }, { name: "High" }, { name: "Medium" }, { name: "Low" }],
    },
  ],
};

describe("ADF helpers and Confluence extraction", () => {
  it("round-trips text to ADF and extracts codeBlocks", () => {
    const adf = textToAdf("Line 1\nLine 2");
    expect(adfToText(adf).trim()).toBe("Line 1\nLine 2");

    const doc = {
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: "Intro" }] },
        { type: "codeBlock", content: [{ type: "text", text: '{"kind":"contract"}' }] },
        { type: "codeBlock", content: [{ type: "text", text: "not json" }] },
      ],
    };
    expect(extractAdfCodeBlocks(doc)).toEqual(['{"kind":"contract"}', "not json"]);
  });

  it("extracts valid contract/consumer/decision blocks and warns on invalid ones", async () => {
    const adfDoc = {
      type: "doc",
      content: [
        {
          type: "codeBlock",
          content: [
            {
              type: "text",
              text: JSON.stringify({
                kind: "contract",
                id: "payment-api-v1",
                serviceId: "payment-service",
                version: "1.0",
                endpoint: "/payments",
                method: "POST",
                request: {},
                response: { amount: { type: "number", required: true } },
              }),
            },
          ],
        },
        {
          type: "codeBlock",
          content: [
            {
              type: "text",
              text: JSON.stringify({
                kind: "consumer",
                id: "consumer-1",
                consumerId: "checkout-service",
                providerContractId: "payment-api-v1",
                expectedResponseFields: { amount: "number" },
                allowsAdditionalFields: true,
                evidenceIds: [],
              }),
            },
          ],
        },
        {
          type: "codeBlock",
          content: [
            {
              type: "text",
              text: JSON.stringify({
                kind: "decision",
                id: "ADR-017",
                title: "Compat",
                status: "ACTIVE",
                ruleType: "BACKWARD_COMPATIBILITY",
                applicableServiceIds: ["payment-service"],
                minimumDeprecationCycles: 2,
                severity: "HIGH",
                sourcePageId: "17",
                sourceVersion: 3,
              }),
            },
          ],
        },
        {
          type: "codeBlock",
          content: [{ type: "text", text: JSON.stringify({ kind: "contract", bad: true }) }],
        },
        {
          type: "codeBlock",
          content: [{ type: "text", text: "plain snippet" }],
        },
      ],
    };

    const transport: HttpTransport = async () =>
      jsonResponse(200, {
        id: "17",
        title: "API Docs",
        version: { number: 3 },
        body: { atlas_doc_format: { value: JSON.stringify(adfDoc) } },
        _links: { webui: "/spaces/ENG/pages/17" },
      });

    const client = createConfluenceClient(createHttpClient({ transport }));
    const page = await client.getPage("17", DEMO_NOW);
    expect(page).not.toBeNull();
    expect(page!.contracts).toHaveLength(1);
    expect(page!.consumers).toHaveLength(1);
    expect(page!.decisions).toHaveLength(1);
    expect(page!.warnings).toHaveLength(1);
    expect(page!.evidence.version).toBe("3");
  });
});

describe("HTTP wrapper and Jira pagination", () => {
  it("maps 403 to ACCESS_DENIED, retries 429 with Retry-After, and never retries POST create", async () => {
    const denied = createHttpClient({ transport: async () => jsonResponse(403, {}) });
    await expect(denied.requestJson("/test")).rejects.toMatchObject({ code: "ACCESS_DENIED" });

    let attempts = 0;
    const sleeps: number[] = [];
    const rateLimited = createHttpClient({
      transport: async () => {
        attempts += 1;
        return attempts === 1
          ? jsonResponse(429, {}, { "retry-after": "0" })
          : jsonResponse(200, { ok: true });
      },
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });
    const ok = await rateLimited.requestJson("/test");
    expect(ok.data).toEqual({ ok: true });
    expect(attempts).toBe(2);
    expect(sleeps).toHaveLength(1);

    let postAttempts = 0;
    const noRetryPost = createHttpClient({
      transport: async () => {
        postAttempts += 1;
        return jsonResponse(503, {});
      },
    });
    await expect(noRetryPost.requestJson("/rest/api/3/issue", { method: "POST" })).rejects.toMatchObject({
      code: "INTERNAL_ERROR",
    });
    expect(postAttempts).toBe(1);
  });

  it("paginates JQL search using nextPageToken and batches getLinkedIssues", async () => {
    const seenBodies: unknown[] = [];
    const transport: HttpTransport = async (_path, init) => {
      const body = JSON.parse(init?.body ?? "{}") as { nextPageToken?: string; jql?: string };
      seenBodies.push(body);
      if (!body.nextPageToken) {
        return jsonResponse(200, {
          issues: [makeJiraIssuePayload()],
          nextPageToken: "tok-2",
          isLast: false,
        });
      }
      return jsonResponse(200, {
        issues: [{ ...makeJiraIssuePayload(), key: "PAY-143", id: "10143" }],
        isLast: true,
      });
    };

    const jira = createJiraClient(createHttpClient({ transport }));
    const results = await jira.searchIssues("project = PAY");
    expect(results.map((r) => r.key)).toEqual(["PAY-142", "PAY-143"]);
    expect(seenBodies).toHaveLength(2);

    await jira.getLinkedIssues(["PAY-200", "PAY-142", "PAY-200"]);
    expect((seenBodies[2] as { jql: string }).jql).toBe("key in (PAY-142, PAY-200)");
  });
});

describe("storage size overflow protection", () => {
  it("strips descriptionText above 200 KiB and declines persistence if still oversized", async () => {
    const repo = createStorageRepository(createInMemoryKvs());
    const ctx = createPaymentContext(scenarioAContract);
    ctx.issue.descriptionText = "x".repeat(205 * 1024);

    const res = {
      analysisId: "AN-PAY-142-abc-1234",
      issueKey: "PAY-142",
      serviceId: "payment-service",
      createdAt: DEMO_NOW,
      status: "PARTIAL" as const,
      risk: {
        score: 75,
        level: "CRITICAL" as const,
        recommendation: "HOLD_FOR_REVIEW" as const,
        breakdown: {},
        evaluatedWeight: 80,
        missing: [],
      },
      summary: {
        affectedServices: 0,
        affectedTeams: 0,
        confirmedBreaks: 0,
        potentialImpacts: 0,
        decisionViolations: 0,
      },
      graph: { nodes: [], edges: [] },
      findings: [],
      evidence: [],
      appliedExceptions: [],
      coverage: { complete: false, missingSources: [], warnings: [] },
    };

    const strippedOutcome = await repo.saveAnalysis("PAY", res, ctx);
    expect(strippedOutcome.persisted).toBe(true);
    expect(strippedOutcome.warnings[0]).toMatch(/omitted/);
    const loadedSnap = await repo.getSnapshot("PAY", res.analysisId);
    expect(loadedSnap?.issue.descriptionText).toBe("");

    // Oversized result itself should decline persistence safely
    const hugeRes = {
      ...res,
      analysisId: "AN-PAY-142-abc-9999",
      coverage: { complete: false, missingSources: [], warnings: ["w".repeat(210 * 1024)] },
    };
    const hugeOutcome = await repo.saveAnalysis("PAY", hugeRes, createPaymentContext(scenarioAContract));
    expect(hugeOutcome.persisted).toBe(false);
    expect(hugeOutcome.warnings[0]).toMatch(/not saved/);
  });
});

describe("end-to-end resolvers, authorization, simulation, mitigation, and actions", () => {
  function setupBackend(options?: {
    admin?: boolean;
    confluenceStatus?: number;
    confluencePageVersion?: number;
    issueUpdatedAt?: string;
    createFailMode?: "timeout-found" | "timeout-missing" | "none";
    linkFailOnce?: boolean;
    extraRequiredField?: boolean;
    panelAccountId?: string;
    graph?: boolean;
    customGraph?: Parameters<typeof adaptMember1GraphProvider>[0];
  }) {
    const kvs = createInMemoryKvs();
    const createdIssues: { key: string; body: Record<string, unknown> }[] = [];
    const createdLinks: unknown[] = [];
    let linkFailed = false;
    let createCounter = 300;
    let issueUpdatedAt = options?.issueUpdatedAt ?? "2026-12-22T03:00:00.000Z";
    let confluenceVersion = options?.confluencePageVersion ?? 3;
    let confluenceStatus = options?.confluenceStatus ?? 200;
    let relatedVisible = true;

    const jiraTransport: HttpTransport = async (path, init) => {
      if (path.includes("/mypermissions")) {
        return jsonResponse(200, {
          permissions: { ADMINISTER_PROJECTS: { havePermission: options?.admin ?? true }, CREATE_ISSUES: { havePermission: true } },
        });
      }
      if (path.startsWith("/rest/api/3/issue/PAY-142")) {
        return jsonResponse(200, makeJiraIssuePayload({ updated: issueUpdatedAt }));
      }
      if (path.startsWith("/rest/api/3/issue/10043?")) {
        return relatedVisible ? jsonResponse(200, { ...makeJiraIssuePayload(), id: "10043", key: "PAY-143" }) : jsonResponse(403, {});
      }
      if (path.startsWith("/rest/api/3/issue/PAY-200?")) {
        return relatedVisible ? jsonResponse(200, { ...makeJiraIssuePayload({ summary: "Refund follow-up" }), id: "10200", key: "PAY-200" }) : jsonResponse(403, {});
      }
      const created = /^\/rest\/api\/3\/issue\/(PAY-\d+)\?/.exec(path)?.[1];
      if (created && createdIssues.some(issue => issue.key === created)) {
        return jsonResponse(200, { ...makeJiraIssuePayload(), key: created });
      }
      if (path.includes("/createmeta/PAY/issuetypes/10001")) {
        return jsonResponse(
          200,
          options?.extraRequiredField
            ? {
                fields: [
                  ...defaultTaskFields.fields,
                  { fieldId: "customfield_999", name: "Component Owner", required: true, hasDefaultValue: false },
                ],
              }
            : defaultTaskFields,
        );
      }
      if (path.includes("/createmeta/PAY/issuetypes")) {
        return jsonResponse(200, defaultCreateMeta);
      }
      if (path === "/rest/api/3/issueLinkType") {
        return jsonResponse(200, {
          issueLinkTypes: [{ id: "1", name: "Relates", inward: "relates to", outward: "relates to" }],
        });
      }
      if (path === "/rest/api/3/issue" && init?.method === "POST") {
        if (options?.createFailMode === "timeout-found") {
          createCounter += 1;
          const body = JSON.parse(init.body ?? "{}") as { fields: Record<string, unknown> };
          createdIssues.push({ key: `PAY-${createCounter}`, body: body.fields });
          throw new Error("Socket timed out");
        }
        if (options?.createFailMode === "timeout-missing") {
          throw new Error("Socket timed out");
        }
        createCounter += 1;
        const body = JSON.parse(init.body ?? "{}") as { fields: Record<string, unknown> };
        const key = `PAY-${createCounter}`;
        createdIssues.push({ key, body: body.fields });
        return jsonResponse(201, { id: String(createCounter), key });
      }
      if (path === "/rest/api/3/search/jql" && init?.method === "POST") {
        const body = JSON.parse(init.body ?? "{}") as { jql?: string };
        if (body.jql === "key in (PAY-200)") {
          return jsonResponse(200, { issues: relatedVisible ? [{
            ...makeJiraIssuePayload({ summary: "Refund follow-up" }), id: "10200", key: "PAY-200",
          }] : [], isLast: true });
        }
        const labelMatch = /labels = "([^"]+)"/.exec(body.jql ?? "");
        const targetLabel = labelMatch?.[1];
        const hits = createdIssues
          .filter((i) => Array.isArray(i.body["labels"]) && (i.body["labels"] as string[]).includes(targetLabel ?? ""))
          .map((i) => makeJiraIssuePayload({ key: i.key, labels: i.body["labels"] }));
        return jsonResponse(
          200,
          { issues: hits.map((h, idx) => ({ ...h, key: createdIssues[idx]!.key })), isLast: true },
        );
      }
      if (path === "/rest/api/3/issueLink" && init?.method === "POST") {
        if (options?.linkFailOnce && !linkFailed) {
          linkFailed = true;
          return jsonResponse(500, { message: "link failed" });
        }
        createdLinks.push(JSON.parse(init.body ?? "{}"));
        return jsonResponse(201, {});
      }
      return jsonResponse(404, {});
    };

    const confluenceTransport: HttpTransport = async () => {
      if (confluenceStatus !== 200) {
        return jsonResponse(confluenceStatus, {});
      }
      return jsonResponse(200, {
        id: "17",
        title: "ADR-017",
        version: { number: confluenceVersion },
        body: { atlas_doc_format: { value: JSON.stringify({ type: "doc", content: [] }) } },
      });
    };

    const graph = { async getRelatedWorkItems() { return {
      items: [{ ari: "ari:cloud:jira:site:issue/10043", title: "Follow-up issue", relationship: "BLOCKS" as const, source: "TEAMWORK_GRAPH" as const }],
      complete: true, warnings: [], truncated: false, retrievedAt: DEMO_NOW,
    }; } };
    const backendOptions = {
      kvs,
      jiraTransport,
      confluenceTransport,
      logger: createNoopLogger(),
      now: () => DEMO_NOW,
      ...(options?.customGraph
        ? { teamworkGraph: adaptMember1GraphProvider(options.customGraph) }
        : options?.graph && { teamworkGraph: adaptMember1GraphProvider(graph) }),
    };
    const backend = composeBackend({ ...backendOptions, ...(options?.panelAccountId && { panelAccountId: options.panelAccountId }) });

    return {
      backend,
      createdIssues,
      createdLinks,
      graph,
      panelFor: (accountId: string) => composeBackend({ ...backendOptions, panelAccountId: accountId }).issuePanelHandlers,
      hideRelatedIssue: () => { relatedVisible = false; },
      setIssueUpdatedAt: (ts: string) => {
        issueUpdatedAt = ts;
      },
      setConfluenceStatus: (s: number) => {
        confluenceStatus = s;
      },
      setConfluenceVersion: (v: number) => {
        confluenceVersion = v;
      },
    };
  }

  it("returns viewer-visible Jira link direction when the signed Graph query is unimplemented", async () => {
    const env = setupBackend();
    const backend = env.backend.member1BackendPort;
    let permittedGraph = false;
    const graph = createTeamworkGraphProvider({
      cloudId: "demo-cloud", issues: backend,
      transport: async () => ({
        status: 200,
        json: async () => ({
          data: { jiraWorkItemHierarchy: null },
          errors: permittedGraph ? [
            { message: "Not implemented", extensions: { statusCode: 400 } },
            { extensions: { statusCode: 500 } },
          ] : [{ message: "Forbidden", extensions: { statusCode: 403 } }],
        }),
      }),
    });
    const actions = createActions({ backend, graph, logger: { record: vi.fn() } });
    const inputs = { issueKey: "PAY-142" };
    expect(await actions["discover-related-work"](inputs)).toMatchObject({
      status: "PARTIAL", data: { items: [], totalRetrieved: 0 },
    });
    permittedGraph = true;
    expect(await actions["discover-related-work"](inputs)).toMatchObject({
      status: "PARTIAL",
      coverage: { complete: false, missingSources: ["TEAMWORK_GRAPH"] },
      data: { totalRetrieved: 1, items: [{
        issueKey: "PAY-200", title: "Refund follow-up", source: "JIRA", relationship: "blocks", direction: "outward",
      }] },
    });
    env.hideRelatedIssue();
    expect(await actions["discover-related-work"](inputs)).toMatchObject({
      status: "PARTIAL", data: { items: [], totalRetrieved: 0 },
    });
  });

  it("falls back to viewer-visible Jira links in analysis context and re-authorizes them on later reads", async () => {
    const env = setupBackend({
      customGraph: {
        async getRelatedWorkItems() {
          return {
            items: [],
            complete: false,
            warnings: [unsupportedRelationshipQuery],
            truncated: false,
            retrievedAt: DEMO_NOW,
          };
        },
      },
    });
    await env.backend.resolvers.loadDemo({ projectKey: "PAY" });
    const client = forgeClient((key, input) => env.backend.issuePanelHandlers[key](input));
    const context = await client.getIssueContext("PAY-142");
    if (!context.ok || !context.data.proposal) throw new Error("Expected editable authorized baseline");
    const review = await client.analyzeChange({ ...context.data.proposal, proposed: scenarioAContract });
    if (!review.ok || !review.data.analysisId) throw new Error(JSON.stringify(review));
    expect(review.data.coverage.complete).toBe(false);
    expect(review.data.coverage.missingSources).toContain("TEAMWORK_GRAPH");
    expect(review.data.coverage.warnings).toContain("Related work was checked in Jira issue links.");
    expect(review.data.evidence).toContainEqual(expect.objectContaining({
      id: expect.stringMatching(/^jira-link:/),
      source: "JIRA",
      title: "Outward (blocks): Refund follow-up",
    }));

    const actions = createActions({ backend: env.backend.member1BackendPort, graph: env.graph, logger: { record() {} } });
    const analysisId = review.data.analysisId;
    expect(await actions["investigate-change"]({ issueKey: "PAY-142", analysisId })).toMatchObject({
      data: { analysisId },
    });
    env.hideRelatedIssue();
    expect(await actions["investigate-change"]({ issueKey: "PAY-142", analysisId })).toMatchObject({
      code: "RESOURCE_UNAVAILABLE",
    });
  });

  it("denies loadDemo and saveConfiguration for non-admins", async () => {
    const { backend } = setupBackend({ admin: false });
    const res = await backend.resolvers.loadDemo({ projectKey: "PAY" });
    expect(res.success).toBe(false);
    if (!res.success) expect(res.error.code).toBe("ACCESS_DENIED");
  });

  it("handles full flow: loadDemo -> analyze -> simulate -> unauthorized read -> history", async () => {
    const env = setupBackend();
    const loaded = await env.backend.resolvers.loadDemo({ projectKey: "PAY" });
    expect(loaded.success).toBe(true);
    if (!loaded.success) return;

    // Include a Confluence page so the analysis cites Confluence evidence
    await env.backend.resolvers.saveConfiguration({
      config: { ...loaded.data, decisionPageIds: ["17"] },
    });

    const analyzed = await env.backend.resolvers.analyzeChange({
      issueKey: "PAY-142",
      proposedContract: scenarioAContract,
    });
    expect(analyzed.success).toBe(true);
    if (!analyzed.success) return;
    expect(analyzed.data.risk.score).toBe(75);
    const analysisId = analyzed.data.analysisId;

    const sim = await env.backend.resolvers.simulateChange({
      analysisId,
      scenarioName: "Keep both fields",
      proposedContract: scenarioBContract,
    });
    expect(sim.success).toBe(true);
    if (sim.success) {
      expect(sim.data.riskReduction).toBe(65);
      expect(sim.data.resolved).toHaveLength(7);
    }
    expect(env.createdIssues).toHaveLength(0);

    const history = await env.backend.resolvers.getHistory({ issueKey: "PAY-142" });
    expect(history.success).toBe(true);
    if (history.success) {
      expect(history.data.items).toHaveLength(1);
    }

    // Revoke Confluence access on cited page -> cached read must fail with ACCESS_DENIED
    env.setConfluenceStatus(403);
    const denied = await env.backend.resolvers.getAnalysis({ analysisId });
    expect(denied.success).toBe(false);
    if (!denied.success) expect(denied.error.code).toBe("ACCESS_DENIED");
  });

  it("handles unavailable Confluence using inline fallback and records warning", async () => {
    const env = setupBackend({ confluenceStatus: 503 });
    const demoRes = await env.backend.resolvers.loadDemo({ projectKey: "PAY" });
    expect(demoRes.success).toBe(true);
    if (!demoRes.success) return;

    await env.backend.resolvers.saveConfiguration({
      config: { ...demoRes.data, decisionPageIds: ["17"] },
    });

    const analyzed = await env.backend.resolvers.analyzeChange({
      issueKey: "PAY-142",
      proposedContract: scenarioAContract,
    });
    expect(analyzed.success).toBe(true);
    if (analyzed.success) {
      expect(analyzed.data.coverage.missingSources).toContain("CONFLUENCE");
      expect(analyzed.data.coverage.complete).toBe(false);
    }
  });

  it("blocks mitigation on STALE_ANALYSIS and prevents duplicates, supports link-only retry, and handles uncertain create", async () => {
    const env = setupBackend({ linkFailOnce: true });
    await env.backend.resolvers.loadDemo({ projectKey: "PAY" });
    const analyzed = await env.backend.resolvers.analyzeChange({
      issueKey: "PAY-142",
      proposedContract: scenarioAContract,
    });
    expect(analyzed.success).toBe(true);
    if (!analyzed.success) return;
    const analysisId = analyzed.data.analysisId;

    const previews = await env.backend.resolvers.prepareMitigation({
      analysisId,
      destinationProjectKey: "PAY",
    });
    expect(previews.success).toBe(true);
    if (!previews.success) return;
    // 3 CONTRACT_BREAK (covering decision violation) + 1 STALE_TEST = 4 previews
    expect(previews.data).toHaveLength(4);

    const firstRef = previews.data[0]!.taskRef;

    // First create succeeds, link fails -> state CREATED with issueKey
    const attempt1 = await env.backend.resolvers.createMitigationTasks({
      analysisId,
      destinationProjectKey: "PAY",
      taskRefs: [firstRef],
    });
    expect(attempt1.success).toBe(true);
    if (!attempt1.success) return;
    expect(attempt1.data[0]?.state).toBe("CREATED");
    expect(attempt1.data[0]?.issueKey).toBe("PAY-301");
    expect(env.createdIssues).toHaveLength(1);

    // Retry -> retries link ONLY, does NOT create a second Jira issue!
    const attempt2 = await env.backend.resolvers.createMitigationTasks({
      analysisId,
      destinationProjectKey: "PAY",
      taskRefs: [firstRef],
    });
    expect(attempt2.success).toBe(true);
    if (!attempt2.success) return;
    expect(attempt2.data[0]?.state).toBe("LINKED");
    expect(attempt2.data[0]?.issueKey).toBe("PAY-301");
    expect(attempt2.data[0]?.alreadyExisted).toBe(true);
    expect(env.createdIssues).toHaveLength(1);

    // Repeat call -> idempotent LINKED, still only 1 issue
    const attempt3 = await env.backend.resolvers.createMitigationTasks({
      analysisId,
      destinationProjectKey: "PAY",
      taskRefs: [firstRef],
    });
    expect(attempt3.success).toBe(true);
    if (attempt3.success) expect(attempt3.data[0]?.state).toBe("LINKED");
    expect(env.createdIssues).toHaveLength(1);

    // Stale issue update -> STALE_ANALYSIS
    env.setIssueUpdatedAt("2026-12-22T09:00:00.000Z");
    const staleRes = await env.backend.resolvers.prepareMitigation({
      analysisId,
      destinationProjectKey: "PAY",
    });
    expect(staleRes.success).toBe(false);
    if (!staleRes.success) expect(staleRes.error.code).toBe("STALE_ANALYSIS");

    // Uncertain create (times out and label search returns nothing)
    const uncertainEnv = setupBackend({ createFailMode: "timeout-missing" });
    await uncertainEnv.backend.resolvers.loadDemo({ projectKey: "PAY" });
    const uAn = await uncertainEnv.backend.resolvers.analyzeChange({
      issueKey: "PAY-142",
      proposedContract: scenarioAContract,
    });
    if (!uAn.success) throw new Error("expected success");
    const uPrev = await uncertainEnv.backend.resolvers.prepareMitigation({
      analysisId: uAn.data.analysisId,
      destinationProjectKey: "PAY",
    });
    if (!uPrev.success) throw new Error("expected success");
    const uCreate = await uncertainEnv.backend.resolvers.createMitigationTasks({
      analysisId: uAn.data.analysisId,
      destinationProjectKey: "PAY",
      taskRefs: [uPrev.data[0]!.taskRef],
    });
    expect(uCreate.success).toBe(true);
    if (uCreate.success) expect(uCreate.data[0]?.state).toBe("UNCERTAIN");

    // Unfillable required field in destination project metadata
    const unfillableEnv = setupBackend({ extraRequiredField: true });
    await unfillableEnv.backend.resolvers.loadDemo({ projectKey: "PAY" });
    const fAn = await unfillableEnv.backend.resolvers.analyzeChange({
      issueKey: "PAY-142",
      proposedContract: scenarioAContract,
    });
    if (!fAn.success) throw new Error("expected success");
    const fPrev = await unfillableEnv.backend.resolvers.prepareMitigation({
      analysisId: fAn.data.analysisId,
      destinationProjectKey: "PAY",
    });
    if (!fPrev.success) throw new Error("expected success");
    const fCreate = await unfillableEnv.backend.resolvers.createMitigationTasks({
      analysisId: fAn.data.analysisId,
      destinationProjectKey: "PAY",
      taskRefs: [fPrev.data[0]!.taskRef],
    });
    expect(fCreate.success).toBe(false);
    if (!fCreate.success) expect(fCreate.error.code).toBe("INSUFFICIENT_CONTEXT");
  });

  it("supports Member 1 read-only actions and IssuePanelApi adapter", async () => {
    const env = setupBackend();
    await env.backend.resolvers.loadDemo({ projectKey: "PAY" });

    const impact = await env.backend.actions.analyzeImpact({
      issueKey: "PAY-142",
      proposedContractJson: JSON.stringify(scenarioAContract),
    });
    expect(impact.success).toBe(true);
    if (!impact.success) return;
    expect(impact.data.findings.length).toBeLessThanOrEqual(10);

    const plan = await env.backend.actions.generateMitigationPlan({
      analysisId: impact.data.analysisId,
      destinationProjectKey: "PAY",
    });
    expect(plan.success).toBe(true);
    if (plan.success) {
      expect(plan.data.approvalRequired).toBe(true);
      expect(plan.data.createdIssues).toEqual([]);
    }
    expect(env.createdIssues).toHaveLength(0);

    // IssuePanelApi compatibility check
    const latest = await env.backend.issuePanelHandlers.getLatestAnalysis({ issueKey: "PAY-142" });
    expect(latest.status === "OK" || latest.status === "PARTIAL").toBe(true);
    if (latest.status === "OK" || latest.status === "PARTIAL") {
      expect(latest.data?.analysisId).toBe(impact.data.analysisId);
    }

    const sim = await env.backend.issuePanelHandlers.simulateChange({
      analysisId: impact.data.analysisId,
      scenario: "RESTORE_REMOVED_FIELDS",
    });
    expect(sim.status === "OK" || sim.status === "PARTIAL").toBe(true);
    if (sim.status === "OK" || sim.status === "PARTIAL") {
      expect(sim.data.mode).toBe("SIMULATION");
      expect(sim.data.comparison.riskReduction).toBe(65);
    }

    const commit = await env.backend.issuePanelHandlers.commitMitigation({
      selectedTaskIds: [],
      approvalId: "test",
    });
    expect(commit.status).toBe("ERROR");
  });

  it("passes a panel snapshot through Radius and rechecks related Jira evidence on later reads", async () => {
    const env = setupBackend({ graph: true });
    await env.backend.resolvers.loadDemo({ projectKey: "PAY" });
    const client = forgeClient((key, input) => env.backend.issuePanelHandlers[key](input));
    const context = await client.getIssueContext("PAY-142");
    if (!context.ok || !context.data.proposal) throw new Error("Expected editable authorized baseline");
    const review = await client.analyzeChange({ ...context.data.proposal, proposed: scenarioAContract });
    if (!review.ok || !review.data.analysisId) throw new Error(JSON.stringify(review));
    expect(review.data.graph?.edges.length).toBeGreaterThan(0);
    expect(review.data.evidence).toContainEqual(expect.objectContaining({ source: "TEAMWORK_GRAPH", title: "BLOCKS: Follow-up issue" }));
    const finding = review.data.findings.find(item => item.type === "CONTRACT_BREAK")!;
    expect(await client.getEvidence({ analysisId: review.data.analysisId, findingId: finding.id })).toMatchObject({ ok: true });
    const actions = createActions({ backend: env.backend.member1BackendPort, graph: env.graph, logger: { record() {} } });
    const analysisId = review.data.analysisId;
    expect(await actions["investigate-change"]({ issueKey: "PAY-142", analysisId })).toMatchObject({ data: { analysisId } });
    expect(await actions["simulate-change"]({ analysisId, scenario: "RESTORE_REMOVED_FIELDS" })).toHaveProperty("data");
    expect(await actions["prepare-mitigation"]({ analysisId, scenario: "RESTORE_REMOVED_FIELDS" })).toMatchObject({ data: { createdIssues: [] } });
    expect(env.createdIssues).toHaveLength(0);
    env.hideRelatedIssue();
    expect(await actions["investigate-change"]({ issueKey: "PAY-142", analysisId })).toMatchObject({ code: "RESOURCE_UNAVAILABLE" });
  });

  it("binds approval to the viewer and selected tasks and creates at most one Jira task on concurrent confirmation", async () => {
    const env = setupBackend({ panelAccountId: "reviewer" });
    await env.backend.resolvers.loadDemo({ projectKey: "PAY" });
    const handlers = env.backend.issuePanelHandlers;
    const client = forgeClient((key, input) => handlers[key](input));
    const context = await client.getIssueContext("PAY-142");
    if (!context.ok || !context.data.proposal) throw new Error("Expected an authorized baseline");
    const review = await client.analyzeChange({ ...context.data.proposal, proposed: scenarioAContract });
    if (!review.ok || !review.data.analysisId) throw new Error("Expected saved review");
    const preview = await client.prepareMitigation({ analysisId: review.data.analysisId, scenario: "RESTORE_REMOVED_FIELDS" });
    if (!preview.ok || !preview.data.previewId || !preview.data.tasks[0]?.id) throw new Error(JSON.stringify(preview));
    const { previewId, tasks } = preview.data;
    const selectedTaskIds = [tasks[0]!.id!];
    expect(await env.panelFor("different-reviewer").commitMitigation({ approvalId: previewId, selectedTaskIds })).toMatchObject({ code: "RESOURCE_UNAVAILABLE" });
    expect(await handlers.commitMitigation({ approvalId: previewId, selectedTaskIds: ["unapproved"] })).toMatchObject({ code: "INVALID_INPUT" });
    expect(env.createdIssues).toHaveLength(0);
    const request = { previewId, selectedTaskIds, idempotencyKey: "fixture" };
    const results = await Promise.all([client.createMitigationTasks(request), client.createMitigationTasks(request)]);
    expect(results).toContainEqual(expect.objectContaining({ ok: true, data: expect.objectContaining({ created: [{ taskId: selectedTaskIds[0], issueKey: "PAY-301" }] }) }));
    expect(results.filter(result => result.ok)).toHaveLength(1);
    expect(env.createdIssues).toHaveLength(1);
  });
});
