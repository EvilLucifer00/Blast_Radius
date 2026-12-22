import type { ErrorCode } from "../shared/errors";

export interface LogEntry {
  level: "info" | "warn" | "error";
  event: string;
  requestId: string;
  code?: ErrorCode;
  durationMs?: number;
  count?: number;
  source?: string;
}

export interface BackendLogger {
  info(entry: Omit<LogEntry, "level">): void;
  warn(entry: Omit<LogEntry, "level">): void;
  error(entry: Omit<LogEntry, "level">): void;
}

function emit(entry: LogEntry): void {
  const payload: Record<string, string | number> = {
    level: entry.level,
    event: entry.event,
    requestId: entry.requestId,
  };
  if (entry.code !== undefined) payload.code = entry.code;
  if (entry.durationMs !== undefined) payload.durationMs = entry.durationMs;
  if (entry.count !== undefined) payload.count = entry.count;
  if (entry.source !== undefined) payload.source = entry.source;
  const line = JSON.stringify(payload);
  if (entry.level === "error") console.error(line);
  else if (entry.level === "warn") console.warn(line);
  else console.info(line);
}

export const defaultLogger: BackendLogger = {
  info: (entry) => emit({ ...entry, level: "info" }),
  warn: (entry) => emit({ ...entry, level: "warn" }),
  error: (entry) => emit({ ...entry, level: "error" }),
};

export function createNoopLogger(): BackendLogger {
  return {
    info: () => {},
    warn: () => {},
    error: () => {},
  };
}
