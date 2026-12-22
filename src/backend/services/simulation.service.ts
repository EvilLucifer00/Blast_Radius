import { runSimulation } from "../engines/simulation.engine";
import type { StorageRepository } from "../repositories/storage.repository";
import { AppError } from "../shared/errors";
import type { SimulationComparison } from "../shared/types";
import { createSimulationId, nowIso } from "../utils/helpers";
import { parseApiContract } from "../validators/schemas";
import type { AnalysisService } from "./analysis.service";

export interface SimulationService {
  simulateChange(input: {
    analysisId: string;
    scenarioName: string;
    proposedContract: unknown;
  }): Promise<SimulationComparison>;
}

export function createSimulationService(params: {
  analysisService: AnalysisService;
  storage: StorageRepository;
  now?: () => string;
}): SimulationService {
  const { analysisService, storage } = params;
  const getNow = params.now ?? nowIso;

  async function simulateChange(input: {
    analysisId: string;
    scenarioName: string;
    proposedContract: unknown;
  }): Promise<SimulationComparison> {
    const scenarioName = input.scenarioName.trim();
    if (!scenarioName || scenarioName.length > 200) {
      throw new AppError("INVALID_INPUT", "Scenario name must be between 1 and 200 characters.", false);
    }

    const proposedContract = parseApiContract(input.proposedContract);
    const { analysis, snapshot, projectKey } = await analysisService.getAuthorizedBundle(input.analysisId, true);
    if (!snapshot) {
      throw new AppError(
        "INSUFFICIENT_CONTEXT",
        `Stored snapshot for analysis '${analysis.analysisId}' is unavailable for simulation.`,
        false,
      );
    }

    const createdAt = getNow();
    const simulationId = createSimulationId(analysis.analysisId, Date.parse(createdAt));
    const comparison = runSimulation({
      baseContext: snapshot,
      beforeResult: analysis,
      proposedContract,
      scenarioName,
      simulationId,
      now: createdAt,
    });

    // Persist only the simulation record — zero Jira writes.
    await storage.saveSimulation(projectKey, comparison);
    return comparison;
  }

  return { simulateChange };
}
