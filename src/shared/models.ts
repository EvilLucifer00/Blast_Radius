export type IssueKey = string;
export type AnalysisId = string;
export type FindingId = string;
export type EvidenceId = string;
export type Scenario =
  | "RESTORE_REMOVED_FIELDS"
  | "RESTORE_ORIGINAL_TYPES"
  | "RESTORE_BASELINE";

export type Relation = "BLOCKS" | "BLOCKED_BY" | "LINKED" | "PARENT" | "CHILD";
export type Severity = "critical" | "high" | "medium" | "low";

export interface Coverage {
  readonly complete: boolean;
  readonly missingSources: readonly string[];
  readonly warnings: readonly string[];
}

export interface AuthorizedIssue {
  readonly id: string;
  readonly key: IssueKey;
  readonly version: string;
}

export interface ContractField {
  readonly type: string;
  readonly required: boolean;
  readonly nullable?: boolean;
  readonly deprecated?: boolean;
}

export interface ApiContract {
  readonly id: string;
  readonly serviceId: string;
  readonly endpoint: string;
  readonly method: string;
  readonly version: string;
  readonly request: Readonly<Record<string, ContractField>>;
  readonly response: Readonly<Record<string, ContractField>>;
}

export interface Proposal {
  readonly issueKey: IssueKey;
  readonly baseline: ApiContract;
  readonly proposed: ApiContract;
}

export interface RelatedWork {
  readonly ari: string;
  readonly issueKey?: IssueKey;
  readonly title: string;
  readonly relationship: Relation;
  readonly source: "TEAMWORK_GRAPH";
}

export interface RelatedWorkResult {
  readonly items: readonly RelatedWork[];
  readonly complete: boolean;
  readonly warnings: readonly string[];
  readonly retrievedAt: string;
  readonly truncated: boolean;
}

export interface JiraRelatedWork {
  readonly issueKey: IssueKey;
  readonly title: string;
  readonly relationship: string;
  readonly direction: "inward" | "outward";
  readonly source: "JIRA";
}

export interface SourceRevision {
  readonly sourceId: string;
  readonly version: string;
}

export interface EvidenceReference {
  readonly id: EvidenceId;
  readonly source: "JIRA" | "CONFLUENCE" | "TEAMWORK_GRAPH" | "JSM" | "CONTRACT" | "DEMO";
  readonly sourceId: string;
  readonly version: string;
  readonly title: string;
  readonly retrievedAt?: string;
  readonly href?: string;
}

export interface Finding {
  readonly id: FindingId;
  readonly fingerprint: string;
  readonly type: string;
  readonly severity: Severity;
  readonly confidence: string;
  readonly serviceId: string;
  readonly consumerId?: string;
  readonly field?: string;
  readonly evidenceIds: readonly EvidenceId[];
  readonly recommendation: string;
}

export interface Risk {
  readonly score: number | null;
  readonly level: string;
  readonly breakdown: Readonly<Record<string, number | null>>;
  readonly evaluatedWeight?: number;
}

export interface AnalysisResult {
  readonly risk: Risk;
  readonly recommendation: string;
  readonly summary: string;
  readonly coverage: Coverage;
  readonly findings: readonly Finding[];
  readonly evidence: readonly EvidenceReference[];
}

export interface Snapshot {
  readonly analysisId: AnalysisId | null;
  readonly issue: AuthorizedIssue;
  readonly proposal: Proposal;
  readonly sourceRevisions: readonly SourceRevision[];
  readonly freshness: "CURRENT" | "STALE";
  readonly result: AnalysisResult;
}

export interface EvidenceResult {
  readonly finding: Finding;
  readonly expected?: string;
  readonly proposed?: string;
  readonly sources: readonly EvidenceReference[];
  readonly coverage: Coverage;
}

export interface Comparison {
  readonly before: AnalysisResult;
  readonly after: AnalysisResult;
  readonly resolved: readonly Finding[];
  readonly remaining: readonly Finding[];
  readonly introduced: readonly Finding[];
  readonly comparableCoverage: boolean;
  readonly riskReduction: number | null;
}

export interface TaskPreview {
  readonly title: string;
  readonly destination: string;
  readonly findingIds: readonly FindingId[];
  readonly owner?: string;
}
