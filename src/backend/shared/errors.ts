import type { FailureCode } from "../../shared/api";

export type ErrorCode =
  | "INVALID_INPUT"
  | "ISSUE_NOT_FOUND"
  | "ACCESS_DENIED"
  | "CONTRACT_NOT_FOUND"
  | "INVALID_CONTRACT"
  | "CONFLUENCE_UNAVAILABLE"
  | "GRAPH_UNAVAILABLE"
  | "INSUFFICIENT_CONTEXT"
  | "ANALYSIS_NOT_FOUND"
  | "RATE_LIMITED"
  | "MITIGATION_PENDING"
  | "STALE_ANALYSIS"
  | "INTERNAL_ERROR";

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly retryable: boolean;

  constructor(code: ErrorCode, message: string, retryable = false) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.retryable = retryable;
  }
}

export function isAppError(error: unknown): error is AppError {
  return error instanceof AppError;
}

export function toIntegrationFailureCode(error: AppError): FailureCode {
  switch (error.code) {
    case "INVALID_INPUT": case "INVALID_CONTRACT": return "INVALID_INPUT";
    case "ISSUE_NOT_FOUND": case "ACCESS_DENIED": return "RESOURCE_UNAVAILABLE";
    case "INSUFFICIENT_CONTEXT": case "CONTRACT_NOT_FOUND": return "PROPOSAL_REQUIRED";
    case "ANALYSIS_NOT_FOUND": return "SNAPSHOT_REQUIRED";
    case "CONFLUENCE_UNAVAILABLE": case "GRAPH_UNAVAILABLE": case "MITIGATION_PENDING": return "INTEGRATION_UNAVAILABLE";
    default: return error.code;
  }
}

export function toSafeError(error: unknown): { code: ErrorCode; message: string; retryable: boolean } {
  if (error instanceof AppError) {
    return { code: error.code, message: error.message, retryable: error.retryable };
  }
  return {
    code: "INTERNAL_ERROR",
    message: "An unexpected internal error occurred.",
    retryable: false,
  };
}
