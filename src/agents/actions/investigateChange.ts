import { bounded, findingCoverage, graphCoverage, mergeCoverage, resultView } from "../formatters";
import type { InvestigationService } from "../investigation.service";

export function makeInvestigateChange(service: InvestigationService) {
  return async ({ issueKey, analysisId }: { issueKey: string; analysisId?: string | undefined }) => {
    const { snapshot, relationships } = await service.investigate(issueKey, analysisId);
    const result = snapshot.result;
    const coverage = mergeCoverage(result.coverage, findingCoverage(result.findings, result.evidence),
      ...(relationships ? [graphCoverage(relationships)] : []));
    return bounded(coverage, (limit, clip) => {
      const projected = resultView(result, limit, clip);
      const context = relationships?.items.slice(0, Math.min(3, limit)).map(item => ({ ...item, title: clip(item.title) }));
      return {
        data: {
          issue: snapshot.issue,
          analysisId: snapshot.analysisId,
          proposalVersion: snapshot.proposal.proposed.version,
          result: projected.data,
          ...(relationships && context ? { relatedWork: context, totalVisibleRelationships: relationships.items.length } : {}),
          ...(!snapshot.analysisId ? { nextStep: "Run Analyze Impact in the Jira BlastRadius panel to save an analysis for follow-up." } : {}),
        },
        truncated: projected.truncated || Boolean(context && relationships && (context.length < relationships.items.length || relationships.truncated)),
      };
    }, 10);
  };
}
