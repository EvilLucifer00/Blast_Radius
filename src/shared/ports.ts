import type {
  AnalysisId, ApiContract, AuthorizedIssue, Comparison, EvidenceResult, FindingId,
  IssueKey, JiraRelatedWork, Proposal, RelatedWorkResult, Snapshot, TaskPreview,
} from "./models";

export interface TeamworkGraphProvider {
  getRelatedWorkItems(issueKey: IssueKey): Promise<RelatedWorkResult>;
}

/** Bind implementations to a verified installation and caller per invocation. */
export interface BackendPort {
  getJiraIssue(issueKey: IssueKey): Promise<AuthorizedIssue>;
  getJiraIssueLinks?(issueKey: IssueKey): Promise<{ items: readonly JiraRelatedWork[]; truncated: boolean }>;
  getLatestAuthorizedAnalysis(issueKey: IssueKey): Promise<Snapshot | null>;
  getAuthorizedSnapshot(analysisId: AnalysisId): Promise<Snapshot>;
  getCurrentProposal(issueKey: IssueKey): Promise<Proposal | null>;
  analyzeReadOnly(proposal: Proposal, graph: RelatedWorkResult): Promise<Snapshot>;
  getAuthorizedEvidence(analysisId: AnalysisId, findingId: FindingId): Promise<EvidenceResult>;
  simulateReadOnly(snapshot: Snapshot, candidate: ApiContract): Promise<Comparison>;
  prepareReadOnly(snapshot: Snapshot, candidate?: ApiContract): Promise<readonly TaskPreview[]>;
}

export interface ActionEvent {
  readonly operation: string;
  readonly requestId: string;
  readonly outcome: "started" | "completed" | "failed" | "partial" | "rejected";
  readonly durationMs?: number;
  readonly errorCode?: string;
  readonly count?: number;
  readonly inputDiagnostic?: {
    readonly reason: "payload_type" | "object_prototype" | "unsafe_key" | "schema";
    readonly payloadType: string;
    readonly fieldTypes: Readonly<Record<string, string>>;
    readonly unexpectedFieldCount: number;
    readonly issues: readonly { readonly code: string; readonly field?: string }[];
  };
}

export interface ActionLogger {
  record(event: ActionEvent): void;
}

export interface AgentDependencies {
  readonly backend: BackendPort;
  readonly graph: TeamworkGraphProvider;
  readonly logger: ActionLogger;
}
