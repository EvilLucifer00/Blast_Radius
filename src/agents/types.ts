import type { Failure, FailureCode } from "../shared/api";
import { AppError, toIntegrationFailureCode } from "../backend/shared/errors";

const messages: Record<FailureCode, string> = {
  INVALID_INPUT: "Supply one Jira issue key or the required analysis, finding, and scenario inputs.",
  PROPOSAL_REQUIRED: "Add or select a proposal in BlastRadius before investigating this issue.",
  SNAPSHOT_REQUIRED: "Run Analyze Impact in the Jira BlastRadius panel and use the saved analysis ID.",
  STALE_ANALYSIS: "The analysis is out of date. Run Analyze Impact again before continuing.",
  RESOURCE_UNAVAILABLE: "The requested resource is unavailable in this context.",
  RATE_LIMITED: "An Atlassian service is throttling requests. Try again shortly.",
  INTEGRATION_UNAVAILABLE: "An authorized BlastRadius integration is unavailable in this environment.",
  INTERNAL_ERROR: "BlastRadius could not complete this request.",
};

export class ActionError extends Error {
  constructor(readonly code: FailureCode, readonly instruction = messages[code]) {
    super(instruction);
  }
}

export function failure(error: unknown): Failure {
  const code = error instanceof ActionError ? error.code : error instanceof AppError ? toIntegrationFailureCode(error) : "INTERNAL_ERROR";
  return {
    status: code === "PROPOSAL_REQUIRED" || code === "SNAPSHOT_REQUIRED" ? "INPUT_REQUIRED" : "ERROR",
    code,
    message: error instanceof ActionError ? error.instruction : messages[code],
    retryable: code === "RATE_LIMITED",
  };
}
