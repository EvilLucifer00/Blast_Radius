import { bounded, graphCoverage } from "../formatters";
import type { InvestigationService } from "../investigation.service";

export function makeDiscoverRelatedWork(service: InvestigationService) {
  return async ({ issueKey }: { issueKey: string }) => {
    const result = await service.related(issueKey);
    return bounded(graphCoverage(result), (limit, clip) => {
      const items = result.items.slice(0, limit).map(item => ({ ...item, title: clip(item.title) }));
      const truncated = result.truncated || items.length < result.items.length;
      return { data: { ...result, items, totalRetrieved: result.items.length, truncated }, truncated };
    }, 15);
  };
}
