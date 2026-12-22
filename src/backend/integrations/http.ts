import { HTTP_LIMITS } from "../config/graph.config";
import { AppError } from "../shared/errors";

export interface HttpResponse {
  status: number;
  headers: { get(name: string): string | null };
  json(): Promise<unknown>;
  text(): Promise<string>;
}

export interface HttpRequestInit {
  method?: "GET" | "POST" | "PUT" | "DELETE";
  headers?: Record<string, string>;
  body?: string;
  /** When false, 5xx/timeout retries are suppressed (used for non-idempotent POST creates). */
  retryable?: boolean;
}

export type HttpTransport = (pathWithQuery: string, init?: HttpRequestInit) => Promise<HttpResponse>;

export interface HttpClientOptions {
  transport: HttpTransport;
  maxConcurrent?: number;
  maxRetries?: number;
  budgetMs?: number;
  nowMs?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export interface HttpClient {
  requestJson(pathWithQuery: string, init?: HttpRequestInit): Promise<{ status: number; data: unknown }>;
  requestJsonOrNull(pathWithQuery: string, init?: HttpRequestInit): Promise<unknown | null>;
  remainingMs(): number;
}

function parseRetryAfterMs(headerVal: string | null): number | null {
  if (!headerVal) return null;
  const trimmed = headerVal.trim();
  const seconds = Number(trimmed);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.ceil(seconds * 1000);
  }
  const dateMs = Date.parse(trimmed);
  if (!Number.isNaN(dateMs)) {
    return Math.max(0, dateMs - Date.now());
  }
  return null;
}

export function createHttpClient(options: HttpClientOptions): HttpClient {
  const maxConcurrent = options.maxConcurrent ?? HTTP_LIMITS.maxConcurrent;
  const maxRetries = options.maxRetries ?? HTTP_LIMITS.maxRetries;
  const budgetMs = options.budgetMs ?? HTTP_LIMITS.analysisBudgetMs;
  const nowMs = options.nowMs ?? (() => Date.now());
  const sleep = options.sleep ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
  const deadlineMs = nowMs() + budgetMs;

  let active = 0;
  const waiters: (() => void)[] = [];

  async function acquire(): Promise<void> {
    if (active < maxConcurrent) {
      active += 1;
      return;
    }
    await new Promise<void>((resolve) => {
      waiters.push(() => {
        active += 1;
        resolve();
      });
    });
  }

  function release(): void {
    active -= 1;
    const next = waiters.shift();
    if (next) next();
  }

  function remainingMs(): number {
    return Math.max(0, deadlineMs - nowMs());
  }

  async function requestJson(
    pathWithQuery: string,
    init: HttpRequestInit = {},
  ): Promise<{ status: number; data: unknown }> {
    const method = init.method ?? "GET";
    const allowRetry = init.retryable ?? method === "GET";

    await acquire();
    try {
      let attempt = 0;
      while (true) {
        if (remainingMs() <= 0) {
          throw new AppError("RATE_LIMITED", "Analysis time budget exhausted.", true);
        }

        let response: HttpResponse;
        try {
          response = await options.transport(pathWithQuery, { ...init, method });
        } catch (err) {
          if (allowRetry && attempt < maxRetries && remainingMs() > 250) {
            attempt += 1;
            const backoff = Math.min(250 * 2 ** (attempt - 1), remainingMs() - 50);
            if (backoff > 0) await sleep(backoff);
            continue;
          }
          const msg = err instanceof Error ? err.message : "Network request failed.";
          throw new AppError("INTERNAL_ERROR", msg, allowRetry);
        }

        const { status } = response;
        if (status >= 200 && status < 300) {
          if (status === 204) return { status, data: null };
          const text = await response.text();
          if (!text.trim()) return { status, data: null };
          try {
            return { status, data: JSON.parse(text) as unknown };
          } catch {
            throw new AppError("INTERNAL_ERROR", "Upstream returned malformed JSON.", false);
          }
        }

        if (status === 401 || status === 403) {
          throw new AppError("ACCESS_DENIED", "Access denied by Atlassian API.", false);
        }
        if (status === 404) {
          return { status: 404, data: null };
        }
        if (status === 429) {
          const retryAfterMs = parseRetryAfterMs(response.headers.get("retry-after")) ?? 500;
          if (allowRetry && attempt < maxRetries && retryAfterMs < remainingMs()) {
            attempt += 1;
            await sleep(retryAfterMs);
            continue;
          }
          throw new AppError("RATE_LIMITED", "Atlassian API rate limit exceeded.", true);
        }
        if (status >= 500) {
          if (allowRetry && attempt < maxRetries && remainingMs() > 300) {
            attempt += 1;
            const backoff = Math.min(250 * 2 ** (attempt - 1), remainingMs() - 50);
            if (backoff > 0) await sleep(backoff);
            continue;
          }
          throw new AppError("INTERNAL_ERROR", `Atlassian API returned HTTP ${status}.`, true);
        }

        throw new AppError("INVALID_INPUT", `Atlassian API returned HTTP ${status}.`, false);
      }
    } finally {
      release();
    }
  }

  async function requestJsonOrNull(pathWithQuery: string, init?: HttpRequestInit): Promise<unknown | null> {
    const res = await requestJson(pathWithQuery, init);
    return res.status === 404 ? null : res.data;
  }

  return { requestJson, requestJsonOrNull, remainingMs };
}
