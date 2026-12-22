import type { ActionApi, Handlers } from "../shared/api";
import type { AgentDependencies } from "../shared/ports";
import { wrapAction } from "./actionWrapper";
import { makeInvestigateChange } from "./actions/investigateChange";
import { makeDiscoverRelatedWork } from "./actions/discoverRelatedWork";
import { makeGetRegressionEvidence } from "./actions/getRegressionEvidence";
import { makeSimulateChange } from "./actions/simulateChange";
import { makePrepareMitigation } from "./actions/prepareMitigation";
import { investigation } from "./investigation.service";
import { inputs } from "./validators";

export function createActions(deps: AgentDependencies, requestId?: string) {
  const service = investigation(deps);
  const { logger } = deps;
  return {
    "investigate-change": wrapAction("investigate-change", inputs.investigate, logger,
      makeInvestigateChange(service), requestId, data => data.result.totalVisibleFindings),
    "discover-related-work": wrapAction("discover-related-work", inputs.related, logger,
      makeDiscoverRelatedWork(service, deps.backend), requestId, data => data.totalRetrieved),
    "get-regression-evidence": wrapAction("get-regression-evidence", inputs.evidence, logger,
      makeGetRegressionEvidence(service, deps.backend), requestId, data => data.totalVisibleSources),
    "simulate-change": wrapAction("simulate-change", inputs.simulate, logger,
      makeSimulateChange(service), requestId, data => data.comparison.totalIntroduced + data.comparison.totalRemaining),
    "prepare-mitigation": wrapAction("prepare-mitigation", inputs.mitigate, logger,
      makePrepareMitigation(service, deps.backend), requestId, data => data.totalVisibleTasks),
  } satisfies Handlers<ActionApi>;
}
