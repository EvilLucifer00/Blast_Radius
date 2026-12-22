import { vi } from "vitest";
import type { Handlers, IssuePanelApi } from "../../src/shared/api";
import type { AgentDependencies } from "../../src/shared/ports";

function unexpectedCall(): never {
  throw new Error("Configure this dependency explicitly for the test.");
}

export function createAgentMocks() {
  return {
    backend: {
      getJiraIssue: vi.fn<AgentDependencies["backend"]["getJiraIssue"]>(unexpectedCall),
      getLatestAuthorizedAnalysis: vi.fn<AgentDependencies["backend"]["getLatestAuthorizedAnalysis"]>(unexpectedCall),
      getAuthorizedSnapshot: vi.fn<AgentDependencies["backend"]["getAuthorizedSnapshot"]>(unexpectedCall),
      getCurrentProposal: vi.fn<AgentDependencies["backend"]["getCurrentProposal"]>(unexpectedCall),
      analyzeReadOnly: vi.fn<AgentDependencies["backend"]["analyzeReadOnly"]>(unexpectedCall),
      getAuthorizedEvidence: vi.fn<AgentDependencies["backend"]["getAuthorizedEvidence"]>(unexpectedCall),
      simulateReadOnly: vi.fn<AgentDependencies["backend"]["simulateReadOnly"]>(unexpectedCall),
      prepareReadOnly: vi.fn<AgentDependencies["backend"]["prepareReadOnly"]>(unexpectedCall),
    },
    graph: { getRelatedWorkItems: vi.fn<AgentDependencies["graph"]["getRelatedWorkItems"]>(unexpectedCall) },
    logger: { record: vi.fn() },
  } satisfies AgentDependencies;
}

export function createIssuePanelMock(overrides: Partial<Handlers<IssuePanelApi>> = {}): Handlers<IssuePanelApi> {
  return {
    getIssueContext: unexpectedCall,
    saveProjectConfiguration: unexpectedCall,
    getLatestAnalysis: unexpectedCall,
    analyzeChange: unexpectedCall,
    getEvidence: unexpectedCall,
    simulateChange: unexpectedCall,
    prepareMitigation: unexpectedCall,
    commitMitigation: unexpectedCall,
    ...overrides,
  };
}
