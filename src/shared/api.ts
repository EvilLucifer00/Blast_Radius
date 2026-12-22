import type {
  AnalysisId, AnalysisResult, AuthorizedIssue, Comparison, Coverage, EvidenceResult,
  FindingId, IssueKey, JiraRelatedWork, Proposal, RelatedWork, RelatedWorkResult, Scenario, Snapshot, TaskPreview,
} from "./models";

export type FailureCode =
  | "INVALID_INPUT"
  | "PROPOSAL_REQUIRED"
  | "SNAPSHOT_REQUIRED"
  | "STALE_ANALYSIS"
  | "RESOURCE_UNAVAILABLE"
  | "RATE_LIMITED"
  | "INTEGRATION_UNAVAILABLE"
  | "INTERNAL_ERROR";

export type Failure = {
  readonly status: "INPUT_REQUIRED" | "ERROR";
  readonly code: FailureCode;
  readonly message: string;
  readonly retryable: boolean;
};

export type Observation<T> =
  | { readonly status: "OK" | "PARTIAL"; readonly data: T; readonly coverage: Coverage; readonly truncated: boolean }
  | Failure;

export interface Operation<Input, Output> {
  input: Input;
  output: Observation<Output>;
}

export interface Preview {
  readonly tasks: readonly TaskPreview[];
  readonly approvalRequired: true;
  readonly createdIssues: readonly [];
}

export interface ScenarioInput {
  readonly analysisId: AnalysisId;
  readonly scenario: Scenario;
}

export interface Investigation {
  readonly issue: AuthorizedIssue;
  readonly analysisId: AnalysisId | null;
  readonly proposalVersion: string;
  readonly result: AnalysisResult;
  readonly nextStep?: string;
}

export interface Simulation {
  readonly mode: "SIMULATION";
  readonly comparison: Comparison;
}

export interface PanelGraph {
  nodes: { id: string; label: string; kind: string; findingIds: readonly string[] }[];
  edges: { id: string; source: string; target: string; relation: string; evidenceIds: readonly string[] }[];
  paths: { nodeIds: readonly string[]; edgeIds: readonly string[]; findingIds: readonly string[] }[];
  truncated?: boolean;
}

export interface PanelSnapshot extends Snapshot {
  graph?: PanelGraph;
  generatedAt?: string;
}

export interface PanelPreview extends Preview {
  tasks: readonly (TaskPreview & { id?: string; description?: string })[];
  approval?: { id: string; expiresAt: string };
}

export interface MitigationCreation {
  created: { taskId: string; issueKey: string }[];
  failed: { taskId: string; message: string }[];
  unknown: { taskId: string; message: string }[];
}

/** Validated action arguments. Forge invocation context is handled separately. */
export interface ActionApi {
  "investigate-change": Operation<{ issueKey: IssueKey; analysisId?: AnalysisId }, Investigation>;
  "discover-related-work": Operation<{ issueKey: IssueKey }, Omit<RelatedWorkResult, "items"> & {
    items: readonly (RelatedWork | JiraRelatedWork)[]; totalRetrieved: number;
  }>;
  "get-regression-evidence": Operation<{ analysisId: AnalysisId; findingId: FindingId }, EvidenceResult>;
  "simulate-change": Operation<ScenarioInput, Simulation>;
  "prepare-mitigation": Operation<{ analysisId: AnalysisId; scenario?: Scenario }, Preview>;
}

/** Resolver names and payloads shared by the frontend and backend. */
export interface IssuePanelApi {
  getIssueContext: Operation<{ issueKey: IssueKey }, { issueKey: IssueKey; title: string; proposal?: Proposal; canEdit: boolean; canCreate: boolean; canConfigure?: boolean }>;
  saveProjectConfiguration: Operation<{ issueKey: IssueKey; config: unknown }, { projectKey: string }>;
  getLatestAnalysis: Operation<{ issueKey: IssueKey }, PanelSnapshot | null>;
  analyzeChange: Operation<{ proposal: Proposal }, PanelSnapshot>;
  getEvidence: ActionApi["get-regression-evidence"];
  simulateChange: Operation<ScenarioInput, Simulation & { candidate?: Proposal["proposed"] }>;
  prepareMitigation: Operation<{ analysisId: AnalysisId; scenario?: Scenario }, PanelPreview>;
  commitMitigation: Operation<
    { approvalId: string; selectedTaskIds: readonly string[] },
    MitigationCreation
  >;
}

type Endpoint = { input: unknown; output: unknown };

export type Handlers<Api extends { [Key in keyof Api]: Endpoint }> = {
  [Key in keyof Api]: (input: Api[Key]["input"]) => Promise<Api[Key]["output"]>;
};

export type Invoke<Api extends { [Key in keyof Api]: Endpoint }> = <Key extends keyof Api>(
  key: Key,
  input: Api[Key]["input"],
) => Promise<Api[Key]["output"]>;

export const radiusAgent = { name: "Radius", key: "radius-agent" } as const;
