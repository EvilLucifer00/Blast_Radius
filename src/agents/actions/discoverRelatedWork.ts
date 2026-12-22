import { unsupportedRelationshipQuery } from "../../integrations/teamwork-graph/types";
import type { BackendPort } from "../../shared/ports";
import { bounded, graphCoverage } from "../formatters";
import type { InvestigationService } from "../investigation.service";

export function makeDiscoverRelatedWork(service: InvestigationService, backend: BackendPort) {
  return async ({ issueKey }: { issueKey: string }) => {
    const result = await service.related(issueKey);
    const useJira = !result.complete && !result.items.length &&
      result.warnings.length > 0 && result.warnings.every(warning => warning === unsupportedRelationshipQuery);
    const jira = useJira ? await backend.getJiraIssueLinks?.(issueKey).catch(() => null) : undefined;
    const relationships = jira ? {
      ...result, items: jira.items, retrievedAt: new Date().toISOString(), truncated: jira.truncated,
      warnings: [...result.warnings, "Related work was checked in Jira issue links."],
    } : jira === null ? { ...result, warnings: [...result.warnings, "Jira issue links could not be retrieved."] } : result;
    return bounded(graphCoverage(relationships), (limit, clip) => {
      const items = relationships.items.slice(0, limit).map(item => ({ ...item, title: clip(item.title) }));
      const truncated = relationships.truncated || items.length < relationships.items.length;
      return { data: { ...relationships, items, totalRetrieved: relationships.items.length, truncated }, truncated };
    }, 15);
  };
}
