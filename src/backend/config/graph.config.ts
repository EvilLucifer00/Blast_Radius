export const GRAPH_LIMITS = {
  maxDepth: 5,
  maxNodes: 100,
  maxEdges: 300,
} as const;

export const HTTP_LIMITS = {
  maxConcurrent: 4,
  maxRetries: 2,
  analysisBudgetMs: 20_000,
} as const;

export const STORAGE_LIMITS = {
  maxKeyLength: 500,
  maxSerializedBytes: 200 * 1024, // 200 KiB margin below Forge KVS 240 KiB limit
  kvsHardLimitBytes: 240 * 1024,
  defaultHistoryLimit: 20,
} as const;

export const CONTRACT_LIMITS = {
  minFieldNameLength: 1,
  maxFieldNameLength: 100,
  maxFieldsPerContract: 200,
} as const;
