import { z } from "zod";
import { contextKey, failure, issueKeyPattern, opaqueIdPattern, success } from "./api";
import type { Client, Host, Review } from "./api";
import type { Coverage } from "../shared/models";
import { radiusAgent } from "../shared/api";
import type { FailureCode, IssuePanelApi } from "../shared/api";

const id = z.string().regex(opaqueIdPattern);
const issue = z.string().regex(issueKeyPattern);
const text = z.string().min(1);
const score = z.number().min(0).max(100).nullable();
const field = z.object({ type: text, required: z.boolean(), nullable: z.boolean().optional(), deprecated: z.boolean().optional() });
const dictionary = z.record(z.string(), field);
const contract = z.object({
  id: text, serviceId: text, endpoint: text, method: text, version: text, request: dictionary, response: dictionary,
});
const proposal = z.object({ issueKey: issue, baseline: contract, proposed: contract });
const coverage = z.object({ complete: z.boolean(), missingSources: z.array(text), warnings: z.array(text) });
const wireFinding = z.object({
  id, fingerprint: text, type: text, severity: z.enum(["critical", "high", "medium", "low"]),
  confidence: text, serviceId: text, consumerId: text.optional(), field: text.optional(),
  evidenceIds: z.array(id), recommendation: text,
});
const wireEvidence = z.object({
  id, source: z.enum(["JIRA", "CONFLUENCE", "TEAMWORK_GRAPH", "JSM", "CONTRACT", "DEMO"]), sourceId: text, version: text, title: text,
  retrievedAt: text.optional(), href: text.optional(),
});
const risk = z.object({
  score, level: text, breakdown: z.record(z.string(), z.number().nullable()), evaluatedWeight: z.number().optional(),
});
const review = z.object({ risk, recommendation: text, summary: text, coverage, findings: z.array(wireFinding), evidence: z.array(wireEvidence) });
const graph = z.object({
  nodes: z.array(z.object({ id, label: text, kind: text, findingIds: z.array(id) })),
  edges: z.array(z.object({ id, source: id, target: id, relation: text, evidenceIds: z.array(id) })),
  paths: z.array(z.object({ nodeIds: z.array(id), edgeIds: z.array(id), findingIds: z.array(id) })),
  truncated: z.boolean().optional(),
});
const snapshot = z.object({
  analysisId: id.nullable(), issue: z.object({ id: text, key: issue, version: text }),
  proposal, sourceRevisions: z.array(z.object({ sourceId: text, version: text })),
  freshness: z.enum(["CURRENT", "STALE"]), result: review, graph: graph.optional(), generatedAt: text.optional(),
});
const evidence = z.object({ finding: wireFinding, expected: text.optional(), proposed: text.optional(), sources: z.array(wireEvidence), coverage });
const comparison = z.object({ mode: z.literal("SIMULATION"), candidate: contract.optional(), comparison: z.object({
  before: review, after: review, resolved: z.array(wireFinding), remaining: z.array(wireFinding),
  introduced: z.array(wireFinding), comparableCoverage: z.boolean(), riskReduction: z.number().min(-100).max(100).nullable(),
}) });
const preview = z.object({
  approvalRequired: z.literal(true), createdIssues: z.tuple([]),
  tasks: z.array(z.object({ title: text, destination: text, findingIds: z.array(id), owner: text.optional(),
    id: id.optional(), description: text.optional() })),
  approval: z.object({ id: z.uuid(), expiresAt: z.iso.datetime() }).optional(),
});
const creation = z.object({
  created: z.array(z.object({ taskId: id, issueKey: issue })),
  failed: z.array(z.object({ taskId: id, message: text })),
  unknown: z.array(z.object({ taskId: id, message: text })),
});

const failureCodes = z.enum([
  "INVALID_INPUT", "PROPOSAL_REQUIRED", "SNAPSHOT_REQUIRED", "STALE_ANALYSIS", "RESOURCE_UNAVAILABLE",
  "RATE_LIMITED", "INTEGRATION_UNAVAILABLE", "INTERNAL_ERROR",
] satisfies FailureCode[]);
const errorEnvelope = z.object({
  status: z.enum(["ERROR", "INPUT_REQUIRED"]), code: z.string(), retryable: z.boolean(), requestId: id.optional(),
});
const findingFromWire = ({ consumerId, field: name, ...finding }: z.infer<typeof wireFinding>) => ({
  ...finding, title: finding.type.replaceAll("_", " "), severity: finding.severity.toUpperCase(),
  ...(consumerId === undefined ? {} : { consumerId }), ...(name === undefined ? {} : { field: name }),
});
const sourceFromWire = ({ sourceId, href, retrievedAt, ...source }: z.infer<typeof wireEvidence>) => ({
  ...source, ref: sourceId, ...(href && { href }), ...(retrievedAt && { retrievedAt }),
});

type WireInvoke = <K extends keyof IssuePanelApi>(key: K, input: IssuePanelApi[K]["input"]) => Promise<unknown>;
export function forgeClient(invoke: WireInvoke): Client {
  async function read<K extends keyof IssuePanelApi, T>(key: K, input: IssuePanelApi[K]["input"], schema: z.ZodType<T>) {
    let raw: unknown;
    try { raw = await invoke(key, input); }
    catch { return failure("INTEGRATION_UNAVAILABLE"); }
    const error = errorEnvelope.safeParse(raw);
    if (error.success) {
      const code = failureCodes.safeParse(error.data.code);
      return failure(code.success ? code.data : "INTERNAL_ERROR", error.data.retryable, error.data.requestId);
    }
    const result = z.object({
      status: z.enum(["OK", "PARTIAL"]), data: schema, coverage, truncated: z.boolean(),
    }).safeParse(raw);
    return result.success ? success(result.data) : failure("MALFORMED_RESPONSE");
  }
  function normalize(data: z.infer<typeof snapshot>, key: string, observed: Coverage, truncated: boolean): Review | null {
    if (data.issue.key !== key || data.proposal.issueKey !== key) return null;
    const { graph: impact, generatedAt } = data;
    const impactGraph = impact && { nodes: impact.nodes, edges: impact.edges, paths: impact.paths,
      ...(impact.truncated === undefined ? {} : { truncated: impact.truncated }) };
    return {
      ...data.result, risk: riskFromWire(data.result.risk),
      coverage: mergeCoverage(data.result.coverage, observed), analysisId: data.analysisId,
      issueKey: key, proposal: proposalFromWire(data.proposal), revision: data.issue.version,
      sourceRevisions: data.sourceRevisions, freshness: data.freshness, truncated,
      ...(impactGraph && { graph: impactGraph }), ...(generatedAt && { generatedAt }),
      findings: data.result.findings.map(findingFromWire), evidence: data.result.evidence.map(sourceFromWire),
    };
  }
  return {
    async getIssueContext(issueKey) {
      if (!issueKeyPattern.test(issueKey)) return failure("INVALID_INPUT");
      const result = await read("getIssueContext", { issueKey }, z.object({
        issueKey: issue, title: text, proposal: proposal.optional(), canEdit: z.boolean(), canCreate: z.boolean(), canConfigure: z.boolean().optional(),
      }));
      if (!result.ok) return result;
      const { proposal: draft, canConfigure, ...data } = result.data.data;
      if (data.issueKey !== issueKey || (draft && draft.issueKey !== issueKey)) return failure("MALFORMED_RESPONSE");
      return success({ ...data, ...(draft && { proposal: proposalFromWire(draft) }), ...(canConfigure && { canConfigure }) });
    },
    async saveProjectConfiguration(issueKey, config) {
      const result = await read("saveProjectConfiguration", { issueKey, config }, z.object({ projectKey: text }));
      return result.ok ? success(result.data.data) : result;
    },
    async getLatestAnalysis(issueKey) {
      const response = await read("getLatestAnalysis", { issueKey }, snapshot.nullable());
      if (!response.ok) return response;
      const { data, coverage: observed, truncated } = response.data;
      if (data === null) return success(null);
      const normalized = normalize(data, issueKey, observed, truncated);
      return normalized ? success(normalized) : failure("MALFORMED_RESPONSE");
    },
    async analyzeChange(draft) {
      const result = await read("analyzeChange", { proposal: draft }, snapshot);
      if (!result.ok) return result;
      const normalized = normalize(result.data.data, draft.issueKey, result.data.coverage, result.data.truncated);
      return normalized ? success(normalized) : failure("MALFORMED_RESPONSE");
    },
    async getEvidence(input) {
      const result = await read("getEvidence", input, evidence);
      if (!result.ok) return result;
      const { finding, expected, proposed, sources, coverage: observed } = result.data.data;
      return finding.id === input.findingId ? success({
        sources: sources.map(sourceFromWire), coverage: mergeCoverage(observed, result.data.coverage),
        ...(expected === undefined ? {} : { expected }), ...(proposed === undefined ? {} : { proposed }),
      }) : failure("MALFORMED_RESPONSE");
    },
    async simulateChange(input) {
      const result = await read("simulateChange", input, comparison);
      if (!result.ok) return result;
      const { before, after, resolved, remaining, introduced, comparableCoverage, riskReduction } = result.data.data.comparison;
      const candidate = result.data.data.candidate;
      return success({
        ...input, before: { risk: riskFromWire(before.risk), coverage: before.coverage },
        after: { risk: riskFromWire(after.risk), coverage: mergeCoverage(after.coverage, result.data.coverage) },
        resolved: resolved.map(findingFromWire), remaining: remaining.map(findingFromWire),
        introduced: introduced.map(findingFromWire), comparableCoverage, riskReduction,
        ...(candidate && { candidate: contractFromWire(candidate) }),
      });
    },
    async prepareMitigation(candidate) {
      if (candidate.simulationId) return failure("INTEGRATION_UNAVAILABLE", false);
      const { analysisId, scenario } = candidate;
      const result = await read("prepareMitigation", { analysisId, ...(scenario === undefined ? {} : { scenario }) }, preview);
      if (!result.ok) return result;
      const { approval, tasks } = result.data.data;
      if (approval && (tasks.some(task => !task.id) || new Set(tasks.map(task => task.id)).size !== tasks.length)) {
        return failure("MALFORMED_RESPONSE");
      }
      return success({ candidate, eligible: !!approval,
        ...(approval && { previewId: approval.id, expiresAt: approval.expiresAt }),
        tasks: tasks.map(({ id, description, owner, ...task }) => ({
          ...task, ...(id && { id }), ...(description && { description }), ...(owner && { owner }),
        })),
      });
    },
    async createMitigationTasks({ previewId, selectedTaskIds }) {
      if (!z.uuid().safeParse(previewId).success || !selectedTaskIds.length || new Set(selectedTaskIds).size !== selectedTaskIds.length ||
          selectedTaskIds.some(taskId => !/^[a-f0-9]{32}$/.test(taskId))) return failure("INVALID_INPUT", false);
      const result = await read("commitMitigation", { approvalId: previewId, selectedTaskIds }, creation);
      if (!result.ok) return result;
      const returned = [...result.data.data.created, ...result.data.data.failed, ...result.data.data.unknown];
      if (returned.some(task => !selectedTaskIds.includes(task.taskId)) ||
          selectedTaskIds.some(taskId => !returned.some(task => task.taskId === taskId))) return failure("MALFORMED_RESPONSE");
      return success(result.data.data);
    },
  };
}

function mergeCoverage(first: Coverage, second: Coverage): Coverage {
  return { complete: first.complete && second.complete, missingSources: [...new Set([...first.missingSources, ...second.missingSources])],
    warnings: [...new Set([...first.warnings, ...second.warnings])] };
}
function riskFromWire({ evaluatedWeight, ...value }: z.infer<typeof risk>) {
  return { ...value, ...(evaluatedWeight === undefined ? {} : { evaluatedWeight }) };
}
function contractFromWire(value: z.infer<typeof contract>) {
  const fields = (items: z.infer<typeof dictionary>) => Object.fromEntries(Object.entries(items).map(([name, { nullable, deprecated, ...item }]) => [
    name, { ...item, ...(nullable === undefined ? {} : { nullable }), ...(deprecated === undefined ? {} : { deprecated }) },
  ]));
  return { ...value, request: fields(value.request), response: fields(value.response) };
}
function proposalFromWire(value: z.infer<typeof proposal>) {
  return { issueKey: value.issueKey, baseline: contractFromWire(value.baseline), proposed: contractFromWire(value.proposed) };
}

export function forgeRuntime(bridge: typeof import("@forge/bridge")): { client: Client; host: Host } {
  const { view, rovo, router, invoke } = bridge;
  return {
    client: forgeClient((key, input) => invoke<unknown>(key, input)),
    host: {
      mock: false,
      async issue() { return contextKey(await view.getContext()); },
      async theme() { await view.theme.enable(); },
      async navigate(target) { await router.open(target); },
      async radius(issueKey, analysisId, findingId) {
        if (!issueKeyPattern.test(issueKey) || (analysisId !== undefined && !opaqueIdPattern.test(analysisId)) ||
          (findingId !== undefined && (!analysisId || !opaqueIdPattern.test(findingId)))) return "unavailable";
        try {
          if (!await rovo.isEnabled()) return "unavailable";
          const prompt = [
            "Investigate Jira issue " + issueKey + ".",
            analysisId ? "Use BlastRadius analysis " + analysisId + "." : "",
            findingId ? "Explain finding " + findingId + " with source evidence." : "Explain verified breaks, potential impact and missing evidence.",
          ].filter(Boolean).join(" ");
          await rovo.open({ type: "forge", agentName: radiusAgent.name, agentKey: radiusAgent.key, prompt });
          return "opened";
        } catch { return "unavailable"; }
      },
    },
  };
}
