import { STORAGE_LIMITS } from "../config/graph.config";
import { AppError } from "../shared/errors";
import { isValidKvsKey, serializedByteSize } from "../utils/helpers";

export interface KvsSetOptions {
  keyPolicy?: "FAIL_IF_EXISTS" | "OVERRIDE";
  ttl?: { value: number; unit: "MINUTES" };
}

export interface KvsQueryResult<T = unknown> {
  results: { key: string; value: T }[];
  nextCursor?: string;
}

/**
 * Port mirroring @forge/kvs semantics.
 * Keeps backend testable offline and avoids modifying shared package.json.
 */
export interface KeyValueStore {
  get<T = unknown>(key: string): Promise<T | undefined>;
  set<T = unknown>(key: string, value: T, options?: KvsSetOptions): Promise<void>;
  delete(key: string): Promise<void>;
  queryByPrefix<T = unknown>(
    prefix: string,
    options?: { limit?: number; cursor?: string },
  ): Promise<KvsQueryResult<T>>;
}

export class KvsKeyExistsError extends Error {
  constructor(key: string) {
    super(`KVS key already exists: ${key}`);
    this.name = "KvsKeyExistsError";
  }
}

/**
 * In-memory KeyValueStore implementing Forge KVS constraints (key regex, 240 KiB cap,
 * atomic FAIL_IF_EXISTS, prefix scan with cursor). For unit/integration tests only.
 */
export function createInMemoryKvs(): KeyValueStore {
  const store = new Map<string, string>();

  function assertKey(key: string): void {
    if (!isValidKvsKey(key)) {
      throw new AppError("INVALID_INPUT", `Invalid KVS key format: '${key}'.`);
    }
  }

  return {
    async get<T = unknown>(key: string): Promise<T | undefined> {
      assertKey(key);
      const raw = store.get(key);
      if (raw === undefined) return undefined;
      return JSON.parse(raw) as T;
    },

    async set<T = unknown>(key: string, value: T, options?: KvsSetOptions): Promise<void> {
      assertKey(key);
      if (options?.keyPolicy === "FAIL_IF_EXISTS" && store.has(key)) {
        throw new KvsKeyExistsError(key);
      }
      const bytes = serializedByteSize(value);
      if (bytes > STORAGE_LIMITS.kvsHardLimitBytes) {
        throw new AppError("INTERNAL_ERROR", `KVS value exceeds 240 KiB limit (${bytes} bytes).`);
      }
      store.set(key, JSON.stringify(value));
    },

    async delete(key: string): Promise<void> {
      assertKey(key);
      store.delete(key);
    },

    async queryByPrefix<T = unknown>(
      prefix: string,
      options?: { limit?: number; cursor?: string },
    ): Promise<KvsQueryResult<T>> {
      const limit = options?.limit ?? STORAGE_LIMITS.defaultHistoryLimit;
      const offset = options?.cursor ? Number.parseInt(options.cursor, 10) : 0;
      const safeOffset = Number.isFinite(offset) && offset >= 0 ? offset : 0;

      const matching = [...store.entries()]
        .filter(([k]) => k.startsWith(prefix))
        .sort(([a], [b]) => b.localeCompare(a)); // newest first when keys carry base36 timestamp

      const slice = matching.slice(safeOffset, safeOffset + limit);
      const results = slice.map(([key, raw]) => ({ key, value: JSON.parse(raw) as T }));
      const nextOffset = safeOffset + slice.length;
      const out: KvsQueryResult<T> = { results };
      if (nextOffset < matching.length) {
        out.nextCursor = String(nextOffset);
      }
      return out;
    },
  };
}
