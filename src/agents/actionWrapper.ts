import { randomUUID } from "node:crypto";
import type { z } from "zod";
import type { Observation } from "../shared/api";
import type { ActionEvent, ActionLogger } from "../shared/ports";
import { ActionError, failure } from "./types";
import { parseInputs } from "./validators";

export function wrapAction<Input, Output>(
  operation: string,
  schema: z.ZodType<Input>,
  logger: ActionLogger,
  action: (input: Input) => Promise<Observation<Output>>,
  invocationRequestId?: string,
  count?: (data: Output) => number,
) {
  return async (input: unknown): Promise<Observation<Output>> => {
    const requestId = invocationRequestId ?? randomUUID();
    const start = performance.now();
    const log = (outcome: ActionEvent["outcome"], errorCode?: string, itemCount?: number) => {
      try {
        logger.record({
          operation, outcome, requestId, durationMs: Math.round(performance.now() - start),
          ...(errorCode ? { errorCode } : {}),
          ...(itemCount !== undefined ? { count: itemCount } : {}),
        });
      } catch {
        // Logging is best effort and must not mask the action result.
      }
    };
    log("started");
    try {
      const args = parseInputs(schema, input);
      const result = await action(args);
      if ("data" in result) log(result.status === "PARTIAL" ? "partial" : "completed", undefined, count?.(result.data));
      else log("failed", result.code);
      return result;
    } catch (error) {
      const result = failure(error);
      log(error instanceof ActionError && result.code === "INVALID_INPUT" ? "rejected" : "failed", result.code);
      return result;
    }
  };
}
