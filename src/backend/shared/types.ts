export type Severity = "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
export type Confidence = "CONFIRMED" | "POTENTIAL" | "UNKNOWN";
export type FieldType = "string" | "number" | "integer" | "boolean" | "object" | "array";
export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export interface Service {
  id: string;
  name: string;
  teamId?: string;
  teamName?: string;
  criticality: Severity;
  jiraProjectKey?: string;
  componentId?: string;
  contractIds: string[];
}

export interface Dependency {
  id: string;
  consumerId: string;
  providerId: string;
  contractId?: string;
  relation: "DEPENDS_ON" | "CONSUMES";
  requiredFields: string[];
  evidenceIds: string[];
  confidence: "CONFIRMED" | "INFERRED" | "UNKNOWN";
}

export interface ContractField {
  type: FieldType;
  required: boolean;
  nullable?: boolean;
  deprecated?: boolean;
  deprecatedSinceRelease?: number;
}

export interface ApiContract {
  id: string;
  serviceId: string;
  version: string;
  endpoint: string;
  method: HttpMethod;
  request: Record<string, ContractField>;
  response: Record<string, ContractField>;
  sourcePageId?: string;
}

export interface ConsumerContract {
  id: string;
  consumerId: string;
  providerContractId: string;
  expectedResponseFields: Record<string, FieldType>;
  sentRequestFields?: string[];
  allowsAdditionalFields: boolean;
  evidenceIds: string[];
}

export type DecisionStatus = "ACTIVE" | "SUPERSEDED" | "DEPRECATED";
export type DecisionRuleType = "BACKWARD_COMPATIBILITY" | "IDEMPOTENCY_REQUIRED" | "TESTING_REQUIRED";

export interface ArchitectureDecision {
  id: string;
  title: string;
  status: DecisionStatus;
  ruleType: DecisionRuleType;
  applicableServiceIds: string[];
  minimumDeprecationCycles?: number;
  severity: Severity;
  sourcePageId: string;
  sourceVersion: number;
}

export interface DecisionException {
  id: string;
  decisionId: string;
  serviceId: string;
  expiresAt: string;
  evidenceIds: string[];
}

export interface TestEvidence {
  id: string;
  contractId: string;
  testedVersion: string;
  evidenceIds: string[];
}

export type EvidenceSource = "JIRA" | "CONFLUENCE" | "TEAMWORK_GRAPH" | "JSM" | "CONTRACT" | "DEMO";

export interface Evidence {
  id: string;
  source: EvidenceSource;
  sourceId: string;
  title: string;
  url?: string;
  version?: string;
  retrievedAt: string;
}

export type FindingType =
  | "CONTRACT_BREAK"
  | "DEPENDENCY_IMPACT"
  | "DECISION_VIOLATION"
  | "INCIDENT_RECURRENCE"
  | "STALE_TEST"
  | "PARALLEL_CONFLICT";

export interface Finding {
  id: string;
  fingerprint: string;
  type: FindingType;
  severity: Severity;
  confidence: Confidence;
  title: string;
  description: string;
  serviceId: string;
  consumerId?: string;
  field?: string;
  evidenceIds: string[];
  recommendation: string;
  status: "OPEN" | "RESOLVED" | "ACKNOWLEDGED";
}

export interface GraphNodeDTO {
  id: string;
  label: string;
  type: "SERVICE";
  depth: number | null;
  impact: "SOURCE" | "CONFIRMED_BREAK" | "POTENTIAL" | "UNKNOWN" | "UNAFFECTED";
  path: string[];
}

export interface GraphEdgeDTO {
  id: string;
  source: string;
  target: string;
  type: "IMPACTS";
  evidenceIds: string[];
}

export interface GraphDTO {
  nodes: GraphNodeDTO[];
  edges: GraphEdgeDTO[];
}

export type Recommendation =
  | "HOLD_FOR_REVIEW"
  | "ADDITIONAL_VERIFICATION"
  | "MITIGATION_RECOMMENDED"
  | "CONDITIONAL_REVIEW"
  | "NO_KNOWN_REGRESSION";

export type FactorKey = "contract" | "dependency" | "decision" | "incident" | "testing" | "conflict";

export interface RiskResult {
  score: number | null;
  level: Severity | "UNKNOWN";
  recommendation: Recommendation;
  breakdown: Partial<Record<FactorKey, number>>;
  evaluatedWeight: number;
  missing: FactorKey[];
}

export interface JiraIssueLink {
  key: string;
  type: string;
  direction: "inward" | "outward";
}

export interface JiraIssue {
  id: string;
  key: string;
  summary: string;
  descriptionText: string;
  issueType: string;
  status: string;
  projectKey: string;
  assigneeId?: string;
  components: string[];
  labels: string[];
  links: JiraIssueLink[];
  parentKey?: string;
  fixVersions: string[];
  updatedAt: string;
}

export interface AnalysisContext {
  configurationRevision?: string;
  issue: JiraIssue;
  sourceService: Service;
  services: Service[];
  dependencies: Dependency[];
  existingContract: ApiContract;
  proposedContract: ApiContract;
  consumers: ConsumerContract[];
  decisions: ArchitectureDecision[];
  exceptions: DecisionException[];
  testEvidence: TestEvidence[];
  evidence: Evidence[];
  currentRelease?: number;
  unavailableSources: string[];
  warnings: string[];
}

export interface AnalysisSummary {
  affectedServices: number;
  affectedTeams: number;
  confirmedBreaks: number;
  potentialImpacts: number;
  decisionViolations: number;
}

export interface AnalysisCoverage {
  complete: boolean;
  missingSources: string[];
  warnings: string[];
}

export interface AnalysisResult {
  analysisId: string;
  issueKey: string;
  serviceId: string;
  createdAt: string;
  status: "COMPLETED" | "PARTIAL" | "FAILED";
  risk: RiskResult;
  summary: AnalysisSummary;
  graph: GraphDTO;
  findings: Finding[];
  evidence: Evidence[];
  appliedExceptions: string[];
  coverage: AnalysisCoverage;
}

export interface ProjectConfig {
  projectKey: string;
  services: Service[];
  dependencies: Dependency[];
  componentServiceMap: Record<string, string>;
  defaultServiceId?: string;
  currentRelease?: number;
  contractPageIds: string[];
  consumerPageIds: string[];
  decisionPageIds: string[];
  testEvidence: TestEvidence[];
  exceptions: DecisionException[];
  inlineContracts?: ApiContract[];
  inlineConsumers?: ConsumerContract[];
  inlineDecisions?: ArchitectureDecision[];
}

export interface SimulationComparison {
  simulationId: string;
  analysisId: string;
  scenarioName: string;
  createdAt: string;
  before: {
    score: number | null;
    level: Severity | "UNKNOWN";
    recommendation: Recommendation;
    summary: AnalysisSummary;
    coverageComplete: boolean;
  };
  after: {
    score: number | null;
    level: Severity | "UNKNOWN";
    recommendation: Recommendation;
    summary: AnalysisSummary;
    coverageComplete: boolean;
  };
  comparableCoverage: boolean;
  riskReduction: number | null;
  resolved: Finding[];
  introduced: Finding[];
  remaining: Finding[];
  proposedContract: ApiContract;
  afterResult: AnalysisResult;
}

export type MitigationState = "PENDING" | "CREATING" | "CREATED" | "LINKED" | "UNCERTAIN";

export interface MitigationTaskPreview {
  taskRef: string;
  operationId: string;
  fingerprint: string;
  type: "CONTRACT_BREAK" | "STALE_TEST";
  title: string;
  description: string;
  sourceIssueKey: string;
  destinationProjectKey: string;
  priority: Severity;
  findingIds: string[];
  evidenceIds: string[];
  serviceId: string;
  consumerId?: string;
}

export interface MitigationRecord {
  operationId: string;
  analysisId: string;
  sourceIssueKey: string;
  destinationProjectKey: string;
  fingerprint: string;
  type: "CONTRACT_BREAK" | "STALE_TEST";
  state: MitigationState;
  createdIssueKey?: string;
  label: string;
  updatedAt: string;
  lastError?: string;
}

export interface MitigationTaskResult {
  taskRef: string;
  operationId: string;
  state: MitigationState;
  issueKey?: string;
  alreadyExisted: boolean;
  error?: {
    code: string;
    message: string;
    retryable: boolean;
  };
}

export interface HistoryItem {
  analysisId: string;
  issueKey: string;
  serviceId: string;
  createdAt: string;
  status: "COMPLETED" | "PARTIAL" | "FAILED";
  score: number | null;
  level: Severity | "UNKNOWN";
  recommendation: Recommendation;
  summary: AnalysisSummary;
}
