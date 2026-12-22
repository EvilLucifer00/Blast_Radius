import { STORAGE_LIMITS } from "../config/graph.config";
import type {
  AnalysisContext,
  AnalysisResult,
  HistoryItem,
  MitigationRecord,
  ProjectConfig,
  SimulationComparison,
} from "../shared/types";
import { isValidKvsKey, serializedByteSize } from "../utils/helpers";
import { KvsKeyExistsError } from "./kvs.interface";
import type { KeyValueStore } from "./kvs.interface";

export const storageKeys = {
  config: (projectKey: string) => `config:${projectKey}`,
  analysis: (projectKey: string, issueKey: string, analysisId: string) =>
    `analysis:${projectKey}:${issueKey}:${analysisId}`,
  analysisPrefix: (projectKey: string, issueKey: string) => `analysis:${projectKey}:${issueKey}:`,
  snapshot: (projectKey: string, analysisId: string) => `snapshot:${projectKey}:${analysisId}`,
  latest: (projectKey: string, issueKey: string) => `latest:${projectKey}:${issueKey}`,
  simulation: (projectKey: string, simulationId: string) => `simulation:${projectKey}:${simulationId}`,
  mitigation: (projectKey: string, operationId: string) => `mitigation:${projectKey}:${operationId}`,
} as const;

export interface PersistAnalysisOutcome {
  persisted: boolean;
  warnings: string[];
}

export interface StorageRepository {
  getConfig(projectKey: string): Promise<ProjectConfig | null>;
  saveConfig(config: ProjectConfig): Promise<void>;
  saveAnalysis(
    projectKey: string,
    result: AnalysisResult,
    context: AnalysisContext,
  ): Promise<PersistAnalysisOutcome>;
  getAnalysis(projectKey: string, issueKey: string, analysisId: string): Promise<AnalysisResult | null>;
  getLatestAnalysisId(projectKey: string, issueKey: string): Promise<string | null>;
  getSnapshot(projectKey: string, analysisId: string): Promise<AnalysisContext | null>;
  listHistory(
    projectKey: string,
    issueKey: string,
    cursor?: string,
    limit?: number,
  ): Promise<{ items: HistoryItem[]; nextCursor: string | null }>;
  saveSimulation(projectKey: string, simulation: SimulationComparison): Promise<boolean>;
  getSimulation(projectKey: string, simulationId: string): Promise<SimulationComparison | null>;
  reserveMitigation(projectKey: string, record: MitigationRecord): Promise<boolean>;
  getMitigation(projectKey: string, operationId: string): Promise<MitigationRecord | null>;
  updateMitigation(projectKey: string, record: MitigationRecord): Promise<void>;
}

function assertKey(key: string): void {
  if (!isValidKvsKey(key)) {
    throw new Error(`Invalid storage key: ${key}`);
  }
}

export function createStorageRepository(kvs: KeyValueStore): StorageRepository {
  return {
    async getConfig(projectKey: string): Promise<ProjectConfig | null> {
      const key = storageKeys.config(projectKey);
      assertKey(key);
      return (await kvs.get<ProjectConfig>(key)) ?? null;
    },

    async saveConfig(config: ProjectConfig): Promise<void> {
      const key = storageKeys.config(config.projectKey);
      assertKey(key);
      await kvs.set(key, config);
    },

    async saveAnalysis(
      projectKey: string,
      result: AnalysisResult,
      context: AnalysisContext,
    ): Promise<PersistAnalysisOutcome> {
      const warnings: string[] = [];
      const analysisKey = storageKeys.analysis(projectKey, result.issueKey, result.analysisId);
      const snapshotKey = storageKeys.snapshot(projectKey, result.analysisId);
      const latestKey = storageKeys.latest(projectKey, result.issueKey);
      assertKey(analysisKey);
      assertKey(snapshotKey);
      assertKey(latestKey);

      // Check serialized result size (200 KiB limit)
      const resultBytes = serializedByteSize(result);
      if (resultBytes > STORAGE_LIMITS.maxSerializedBytes) {
        warnings.push(
          `Analysis result (${resultBytes} bytes) exceeds 200 KiB persistence limit and was not saved. Simulation and mitigation are unavailable for this run.`,
        );
        return { persisted: false, warnings };
      }

      // Check serialized snapshot size; on overflow drop issue.descriptionText first
      let snapshotToSave: AnalysisContext = context;
      let snapshotBytes = serializedByteSize(snapshotToSave);
      if (snapshotBytes > STORAGE_LIMITS.maxSerializedBytes) {
        snapshotToSave = structuredClone(context);
        snapshotToSave.issue.descriptionText = "";
        warnings.push("Snapshot exceeded 200 KiB; issue description was omitted before saving.");
        snapshotBytes = serializedByteSize(snapshotToSave);
      }

      if (snapshotBytes > STORAGE_LIMITS.maxSerializedBytes) {
        warnings.push(
          `Analysis snapshot (${snapshotBytes} bytes) still exceeds 200 KiB persistence limit after stripping description and was not saved. Simulation and mitigation are unavailable for this run.`,
        );
        return { persisted: false, warnings };
      }

      try {
        await kvs.set(snapshotKey, snapshotToSave);
        await kvs.set(analysisKey, result);
        await kvs.set(latestKey, result.analysisId);
        return { persisted: true, warnings };
      } catch {
        warnings.push(
          "Failed to persist analysis result to storage. Simulation and mitigation are unavailable for this run.",
        );
        return { persisted: false, warnings };
      }
    },

    async getAnalysis(
      projectKey: string,
      issueKey: string,
      analysisId: string,
    ): Promise<AnalysisResult | null> {
      const key = storageKeys.analysis(projectKey, issueKey, analysisId);
      assertKey(key);
      return (await kvs.get<AnalysisResult>(key)) ?? null;
    },

    async getLatestAnalysisId(projectKey: string, issueKey: string): Promise<string | null> {
      const key = storageKeys.latest(projectKey, issueKey);
      assertKey(key);
      return (await kvs.get<string>(key)) ?? null;
    },

    async getSnapshot(projectKey: string, analysisId: string): Promise<AnalysisContext | null> {
      const key = storageKeys.snapshot(projectKey, analysisId);
      assertKey(key);
      return (await kvs.get<AnalysisContext>(key)) ?? null;
    },

    async listHistory(
      projectKey: string,
      issueKey: string,
      cursor?: string,
      limit = STORAGE_LIMITS.defaultHistoryLimit,
    ): Promise<{ items: HistoryItem[]; nextCursor: string | null }> {
      const prefix = storageKeys.analysisPrefix(projectKey, issueKey);
      const page = await kvs.queryByPrefix<AnalysisResult>(prefix, {
        limit,
        ...(cursor !== undefined ? { cursor } : {}),
      });
      const items: HistoryItem[] = page.results
        .map(({ value }) => ({
          analysisId: value.analysisId,
          issueKey: value.issueKey,
          serviceId: value.serviceId,
          createdAt: value.createdAt,
          status: value.status,
          score: value.risk.score,
          level: value.risk.level,
          recommendation: value.risk.recommendation,
          summary: value.summary,
        }))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.analysisId.localeCompare(a.analysisId));

      return {
        items,
        nextCursor: page.nextCursor ?? null,
      };
    },

    async saveSimulation(projectKey: string, simulation: SimulationComparison): Promise<boolean> {
      const key = storageKeys.simulation(projectKey, simulation.simulationId);
      assertKey(key);
      if (serializedByteSize(simulation) > STORAGE_LIMITS.maxSerializedBytes) {
        return false;
      }
      await kvs.set(key, simulation);
      return true;
    },

    async getSimulation(projectKey: string, simulationId: string): Promise<SimulationComparison | null> {
      const key = storageKeys.simulation(projectKey, simulationId);
      assertKey(key);
      return (await kvs.get<SimulationComparison>(key)) ?? null;
    },

    async reserveMitigation(projectKey: string, record: MitigationRecord): Promise<boolean> {
      const key = storageKeys.mitigation(projectKey, record.operationId);
      assertKey(key);
      try {
        await kvs.set(key, record, { keyPolicy: "FAIL_IF_EXISTS" });
        return true;
      } catch (err) {
        if (err instanceof KvsKeyExistsError) return false;
        throw err;
      }
    },

    async getMitigation(projectKey: string, operationId: string): Promise<MitigationRecord | null> {
      const key = storageKeys.mitigation(projectKey, operationId);
      assertKey(key);
      return (await kvs.get<MitigationRecord>(key)) ?? null;
    },

    async updateMitigation(projectKey: string, record: MitigationRecord): Promise<void> {
      const key = storageKeys.mitigation(projectKey, record.operationId);
      assertKey(key);
      await kvs.set(key, record);
    },
  };
}
