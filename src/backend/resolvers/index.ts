import type { ApiResponse, ResolverRequests, ResolverResponses } from "../shared/contracts";
import { toSafeError } from "../shared/errors";
import { createRequestId } from "../utils/helpers";
import type { BackendLogger } from "../utils/logger";
import { defaultLogger } from "../utils/logger";
import {
  createMitigationTasksInputSchema,
  getAnalysisInputSchema,
  getConfigurationInputSchema,
  getFindingEvidenceInputSchema,
  getHistoryInputSchema,
  getImpactGraphInputSchema,
  getIssueContextInputSchema,
  loadDemoInputSchema,
  prepareMitigationInputSchema,
  saveConfigurationInputSchema,
} from "../validators/schemas";
import type { AnalysisService } from "../services/analysis.service";
import type { ConfigurationService } from "../services/configuration.service";
import type { ContextService } from "../services/context.service";
import type { MitigationService } from "../services/mitigation.service";
import type { SimulationService } from "../services/simulation.service";
import { AppError } from "../shared/errors";

export interface BackendServices {
  contextService: ContextService;
  configService: ConfigurationService;
  analysisService: AnalysisService;
  simulationService: SimulationService;
  mitigationService: MitigationService;
  logger?: BackendLogger;
}

export type ResolverHandlers = {
  [K in keyof ResolverRequests]: (rawInput: unknown) => Promise<ApiResponse<ResolverResponses[K]>>;
};

export function createBackendResolvers(services: BackendServices): ResolverHandlers {
  const logger = services.logger ?? defaultLogger;

  async function wrap<T>(event: string, fn: () => Promise<T>): Promise<ApiResponse<T>> {
    const requestId = createRequestId();
    const start = Date.now();
    try {
      const data = await fn();
      logger.info({ event, requestId, durationMs: Date.now() - start });
      return { success: true, data, requestId };
    } catch (err) {
      const safe = toSafeError(err);
      logger.warn({ event, requestId, code: safe.code, durationMs: Date.now() - start });
      return { success: false, error: safe, requestId };
    }
  }

  return {
    getIssueContext: (rawInput) =>
      wrap("getIssueContext", async () => {
        const parsed = getIssueContextInputSchema.safeParse(rawInput);
        if (!parsed.success) throw new AppError("INVALID_INPUT", "Invalid getIssueContext input.");
        const { issue, service } = await services.contextService.getIssueContext(parsed.data.issueKey);
        return { issue, service };
      }),

    getConfiguration: (rawInput) =>
      wrap("getConfiguration", async () => {
        const parsed = getConfigurationInputSchema.safeParse(rawInput);
        if (!parsed.success) throw new AppError("INVALID_INPUT", "Invalid getConfiguration input.");
        return services.configService.getConfiguration(parsed.data.projectKey);
      }),

    saveConfiguration: (rawInput) =>
      wrap("saveConfiguration", async () => {
        const parsed = saveConfigurationInputSchema.safeParse(rawInput);
        if (!parsed.success) throw new AppError("INVALID_INPUT", "Invalid saveConfiguration input.");
        return services.configService.saveConfiguration(parsed.data.config);
      }),

    analyzeChange: (rawInput) =>
      wrap("analyzeChange", async () => {
        if (rawInput === null || typeof rawInput !== "object") {
          throw new AppError("INVALID_INPUT", "Invalid analyzeChange input.");
        }
        const rec = rawInput as Record<string, unknown>;
        if (typeof rec["issueKey"] !== "string") {
          throw new AppError("INVALID_INPUT", "issueKey is required.");
        }
        return services.analysisService.analyzeChange({
          issueKey: rec["issueKey"],
          proposedContract: rec["proposedContract"],
        });
      }),

    getAnalysis: (rawInput) =>
      wrap("getAnalysis", async () => {
        const parsed = getAnalysisInputSchema.safeParse(rawInput);
        if (!parsed.success) throw new AppError("INVALID_INPUT", "Invalid getAnalysis input.");
        return services.analysisService.getAnalysis(parsed.data.analysisId);
      }),

    getImpactGraph: (rawInput) =>
      wrap("getImpactGraph", async () => {
        const parsed = getImpactGraphInputSchema.safeParse(rawInput);
        if (!parsed.success) throw new AppError("INVALID_INPUT", "Invalid getImpactGraph input.");
        return services.analysisService.getImpactGraph(parsed.data.analysisId);
      }),

    getFindingEvidence: (rawInput) =>
      wrap("getFindingEvidence", async () => {
        const parsed = getFindingEvidenceInputSchema.safeParse(rawInput);
        if (!parsed.success) throw new AppError("INVALID_INPUT", "Invalid getFindingEvidence input.");
        return services.analysisService.getFindingEvidence(parsed.data.analysisId, parsed.data.findingId);
      }),

    simulateChange: (rawInput) =>
      wrap("simulateChange", async () => {
        if (rawInput === null || typeof rawInput !== "object") {
          throw new AppError("INVALID_INPUT", "Invalid simulateChange input.");
        }
        const rec = rawInput as Record<string, unknown>;
        if (typeof rec["analysisId"] !== "string" || typeof rec["scenarioName"] !== "string") {
          throw new AppError("INVALID_INPUT", "analysisId and scenarioName are required.");
        }
        return services.simulationService.simulateChange({
          analysisId: rec["analysisId"],
          scenarioName: rec["scenarioName"],
          proposedContract: rec["proposedContract"],
        });
      }),

    prepareMitigation: (rawInput) =>
      wrap("prepareMitigation", async () => {
        const parsed = prepareMitigationInputSchema.safeParse(rawInput);
        if (!parsed.success) throw new AppError("INVALID_INPUT", "Invalid prepareMitigation input.");
        return services.mitigationService.prepareMitigation(parsed.data);
      }),

    createMitigationTasks: (rawInput) =>
      wrap("createMitigationTasks", async () => {
        const parsed = createMitigationTasksInputSchema.safeParse(rawInput);
        if (!parsed.success) throw new AppError("INVALID_INPUT", "Invalid createMitigationTasks input.");
        return services.mitigationService.createMitigationTasks(parsed.data);
      }),

    getHistory: (rawInput) =>
      wrap("getHistory", async () => {
        const parsed = getHistoryInputSchema.safeParse(rawInput);
        if (!parsed.success) throw new AppError("INVALID_INPUT", "Invalid getHistory input.");
        return services.analysisService.getHistory(parsed.data.issueKey, parsed.data.cursor);
      }),

    loadDemo: (rawInput) =>
      wrap("loadDemo", async () => {
        const parsed = loadDemoInputSchema.safeParse(rawInput);
        if (!parsed.success) throw new AppError("INVALID_INPUT", "Invalid loadDemo input.");
        return services.configService.loadDemo(parsed.data.projectKey);
      }),
  };
}
