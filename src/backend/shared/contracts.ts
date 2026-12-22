import type {
  AnalysisResult,
  ApiContract,
  Evidence,
  GraphDTO,
  HistoryItem,
  JiraIssue,
  MitigationTaskPreview,
  MitigationTaskResult,
  ProjectConfig,
  Service,
  SimulationComparison,
} from "./types";

export type ApiResponse<T> =
  | { success: true; data: T; requestId: string }
  | { success: false; error: { code: string; message: string; retryable: boolean }; requestId: string };

export interface IssueContextResult {
  issue: JiraIssue;
  service: Service;
}

export interface HistoryPage {
  items: HistoryItem[];
  nextCursor: string | null;
}

export interface ResolverRequests {
  getIssueContext: { issueKey: string };
  getConfiguration: { projectKey: string };
  saveConfiguration: { config: ProjectConfig };
  analyzeChange: { issueKey: string; proposedContract: ApiContract };
  getAnalysis: { analysisId: string };
  getImpactGraph: { analysisId: string };
  getFindingEvidence: { analysisId: string; findingId: string };
  simulateChange: { analysisId: string; scenarioName: string; proposedContract: ApiContract };
  prepareMitigation: { analysisId: string; destinationProjectKey: string };
  createMitigationTasks: { analysisId: string; destinationProjectKey: string; taskRefs: string[] };
  getHistory: { issueKey: string; cursor?: string };
  loadDemo: { projectKey: string };
}

export interface ResolverResponses {
  getIssueContext: IssueContextResult;
  getConfiguration: ProjectConfig | null;
  saveConfiguration: ProjectConfig;
  analyzeChange: AnalysisResult;
  getAnalysis: AnalysisResult;
  getImpactGraph: GraphDTO;
  getFindingEvidence: Evidence[];
  simulateChange: SimulationComparison;
  prepareMitigation: MitigationTaskPreview[];
  createMitigationTasks: MitigationTaskResult[];
  getHistory: HistoryPage;
  loadDemo: ProjectConfig;
}
