import type { BackendPort } from "../shared/ports";
import { ActionError } from "./types";

export interface InvocationScope {
  readonly installationId: string;
  readonly cloudId: string;
  readonly accountId: string;
  readonly requestId: string;
}

/** Member 2 binds user-scoped services here. A read checks permissions and source revisions on every invocation. */
export type BindAuthorizedBackend = (scope: InvocationScope) => BackendPort;

export function createBackendAdapter(scope: InvocationScope, bind?: BindAuthorizedBackend): BackendPort {
  if (bind) {
    try {
      return bind(scope);
    } catch {
      // A failed binding is unavailable, with no elevated or sample fallback.
    }
  }

  async function unavailable(): Promise<never> {
    throw new ActionError("INTEGRATION_UNAVAILABLE");
  }

  return {
    getJiraIssue: unavailable,
    getLatestAuthorizedAnalysis: unavailable,
    getAuthorizedSnapshot: unavailable,
    getCurrentProposal: unavailable,
    analyzeReadOnly: unavailable,
    getAuthorizedEvidence: unavailable,
    simulateReadOnly: unavailable,
    prepareReadOnly: unavailable,
  };
}
