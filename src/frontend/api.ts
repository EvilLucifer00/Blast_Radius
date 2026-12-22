import type { FailureCode, IssuePanelApi } from "../shared/api";
import type { ApiContract, Coverage, Proposal, Risk, Scenario } from "../shared/models";

export const scenarios = ["RESTORE_REMOVED_FIELDS", "RESTORE_ORIGINAL_TYPES", "RESTORE_BASELINE"] as const satisfies readonly Scenario[];
export const issueKeyPattern = /^[A-Z][A-Z0-9]{0,29}-[1-9][0-9]{0,15}$/;
export const opaqueIdPattern = /^[A-Za-z0-9][A-Za-z0-9_:.\-]{0,127}$/;

export type ErrorCode = FailureCode | "MALFORMED_RESPONSE";
const messages: Record<ErrorCode, string> = {
  INVALID_INPUT: "Check the proposal and try again.",
  PROPOSAL_REQUIRED: "An authorized baseline and proposal are required.",
  SNAPSHOT_REQUIRED: "Run impact analysis and save a review first.",
  STALE_ANALYSIS: "Source data changed. Re-run impact analysis.",
  RESOURCE_UNAVAILABLE: "This review or source is unavailable.",
  RATE_LIMITED: "Too many requests. Wait a moment before trying again.",
  INTEGRATION_UNAVAILABLE: "The BlastRadius issue panel resolver is unavailable.",
  INTERNAL_ERROR: "The operation could not be completed.",
  MALFORMED_RESPONSE: "The resolver returned an invalid response. Refresh or share the request reference with the app owner.",
};
export type Result<T> = { ok: true; data: T } | { ok: false; error: { code: ErrorCode; message: string; retryable: boolean; requestId?: string } };
export function failure(code: ErrorCode, retryable = true, requestId?: string): Result<never> {
  return { ok: false, error: { code, message: messages[code], retryable, ...(requestId && opaqueIdPattern.test(requestId) ? { requestId } : {}) } };
}
export function success<T>(data: T): Result<T> { return { ok: true, data }; }

export type Source = "JIRA" | "CONFLUENCE" | "TEAMWORK_GRAPH" | "CONTRACT" | "TEST" | "INCIDENT" | "BITBUCKET" | "JSM" | "DEMO";
export interface Evidence {
  id: string; source: Source; title: string; ref?: string; href?: string; version?: string;
  excerpt?: string; retrievedAt?: string; evaluation?: "VIOLATED" | "SATISFIED" | "UNKNOWN";
  freshness?: string; explanation?: string;
}
export interface Finding {
  id: string; fingerprint: string; title: string; description?: string; type: string;
  severity: string; confidence: string; serviceId: string; consumerId?: string; field?: string;
  evidenceIds: readonly string[]; recommendation: string;
}
export interface ImpactGraph {
  nodes: { id: string; label: string; kind: string; findingIds: readonly string[] }[];
  edges: { id: string; source: string; target: string; relation: string; evidenceIds: readonly string[] }[];
  paths: { nodeIds: readonly string[]; edgeIds: readonly string[]; findingIds: readonly string[] }[];
  truncated?: boolean;
}
export interface Review {
  analysisId: string | null; issueKey: string; proposal: Proposal; freshness: "CURRENT" | "STALE";
  generatedAt?: string; revision?: string;
  sourceRevisions: readonly { sourceId: string; version: string }[];
  risk: Risk; recommendation: string; summary: string; coverage: Coverage; truncated?: boolean;
  findings: readonly Finding[]; evidence: readonly Evidence[]; graph?: ImpactGraph;
}
export interface FindingEvidence { sources: readonly Evidence[]; coverage: Coverage; expected?: string; proposed?: string }
export interface Comparison {
  analysisId: string; scenario: Scenario; simulationId?: string;
  before: Pick<Review, "risk" | "coverage">; after: Pick<Review, "risk" | "coverage">;
  candidate?: ApiContract;
  resolved: readonly Finding[]; remaining: readonly Finding[]; introduced: readonly Finding[];
  comparableCoverage: boolean; riskReduction: number | null;
}
export interface Candidate { analysisId: string; scenario?: Scenario; simulationId?: string }
export interface Preview {
  candidate: Candidate; previewId?: string; expiresAt?: string; eligible: boolean;
  tasks: readonly { id?: string; title: string; destination: string; description?: string; owner?: string; findingIds: readonly string[] }[];
}
export interface CreateInput { previewId: string; selectedTaskIds: string[]; idempotencyKey: string }
export interface Creation {
  created: { taskId: string; issueKey: string }[];
  failed: { taskId: string; message: string }[];
  unknown: { taskId: string; message: string }[];
}
export interface IssueContext { issueKey: string; title?: string; proposal?: Proposal; canEdit?: boolean; canCreate?: boolean; canConfigure?: boolean }
export interface Client {
  getIssueContext(issueKey: string): Promise<Result<IssueContext>>;
  saveProjectConfiguration?(issueKey: string, config: unknown): Promise<Result<{ projectKey: string }>>;
  getLatestAnalysis(issueKey: string): Promise<Result<Review | null>>;
  analyzeChange(proposal: Proposal): Promise<Result<Review>>;
  getEvidence(input: IssuePanelApi["getEvidence"]["input"]): Promise<Result<FindingEvidence>>;
  simulateChange(input: IssuePanelApi["simulateChange"]["input"]): Promise<Result<Comparison>>;
  prepareMitigation(input: Candidate): Promise<Result<Preview>>;
  createMitigationTasks(input: CreateInput): Promise<Result<Creation>>;
}
export interface Host {
  mock: boolean; mockNotice?: string;
  issue(): Promise<string | null>;
  theme(): Promise<void>;
  navigate(target: string): Promise<void>;
  radius(issueKey: string, analysisId?: string, findingId?: string): Promise<"opened" | "unavailable">;
}
export const contextKey = (context: unknown): string | null => {
  const parsed = context as { extension?: { issue?: { key?: unknown } } } | null;
  const key = parsed?.extension?.issue?.key;
  return typeof key === "string" && issueKeyPattern.test(key) ? key : null;
};
export function sourceTarget(source: Evidence): string | null {
  if (source.source === "TEAMWORK_GRAPH" && source.href?.startsWith("/browse/") &&
    issueKeyPattern.test(source.href.slice("/browse/".length))) return source.href;
  if (source.source === "JIRA" && source.ref && issueKeyPattern.test(source.ref)) {
    return "/browse/" + encodeURIComponent(source.ref);
  }
  if (source.source === "CONFLUENCE" && source.href &&
    /^\/wiki\/spaces\/[A-Za-z0-9_~.-]+\/pages\/[1-9][0-9]*(?:\/[A-Za-z0-9_+~-]+)?$/.test(source.href) &&
    !source.href.split("/").some(segment => segment === "." || segment === "..")) return source.href;
  return null;
}
