import type { Scenario } from "../../shared/models";
import { bounded, findingCoverage, findingView, mergeCoverage, rank, resultView } from "../formatters";
import type { InvestigationService } from "../investigation.service";

export function makeSimulateChange(service: InvestigationService) {
  return async ({ analysisId, scenario }: { analysisId: string; scenario: Scenario }) => {
    const { comparison, transformation } = await service.simulate(analysisId, scenario);
    const { before, after } = comparison;
    const coverage = mergeCoverage(before.coverage, after.coverage,
      findingCoverage(before.findings, before.evidence), findingCoverage(after.findings, after.evidence));
    const resolved = rank(comparison.resolved);
    const remaining = rank(comparison.remaining);
    const introduced = rank(comparison.introduced);
    return bounded(coverage, (limit, clip) => {
      const original = resultView(before, limit, clip);
      const candidate = resultView(after, limit, clip);
      return {
        data: {
          mode: "SIMULATION" as const, analysisId, scenario,
          noOp: transformation.noOp,
          changedResponseFields: transformation.changedResponseFields.slice(0, limit),
          changedRequestFields: transformation.changedRequestFields.slice(0, limit),
          totalChangedResponseFields: transformation.changedResponseFields.length,
          totalChangedRequestFields: transformation.changedRequestFields.length,
          comparison: {
            ...comparison, before: original.data, after: candidate.data,
            resolved: resolved.slice(0, limit).map(f => findingView(f, before.evidence, clip)),
            remaining: remaining.slice(0, limit).map(f => findingView(f, after.evidence, clip)),
            introduced: introduced.slice(0, limit).map(f => findingView(f, after.evidence, clip)),
            riskReduction: comparison.comparableCoverage && before.risk.score !== null && after.risk.score !== null
              ? comparison.riskReduction : null,
            totalResolved: resolved.length, totalRemaining: remaining.length, totalIntroduced: introduced.length,
          },
        },
        truncated: original.truncated || candidate.truncated ||
          [resolved, remaining, introduced, transformation.changedResponseFields, transformation.changedRequestFields]
            .some(rows => rows.length > limit),
      };
    }, 10, 1);
  };
}
