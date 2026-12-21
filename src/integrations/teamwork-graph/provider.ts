import type { RelatedWork } from "../../shared/models";
import type { BackendPort, TeamworkGraphProvider } from "../../shared/ports";
import { issueAri } from "./ariResolver";
import { GraphReadError, readPage } from "./client";
import { mapEdges } from "./mapper";
import { relationshipKinds } from "./types";
import type { GraphTransport, RelationshipKind } from "./types";

interface ProviderOptions {
  cloudId: string;
  issues: Pick<BackendPort, "getJiraIssue">;
  transport: GraphTransport;
  budgetMs?: number;
}

export function createTeamworkGraphProvider(options: ProviderOptions): TeamworkGraphProvider {
  return {
    async getRelatedWorkItems(issueKey) {
      const deadline = Date.now() + (options.budgetMs ?? 4_000);
      const issue = await options.issues.getJiraIssue(issueKey);
      if (issue.key !== issueKey) throw new Error("INVALID_RESOURCE");
      const source = issueAri(options.cloudId, issue.id);
      const warnings = new Set<string>();
      let truncated = false;
      let stop = false;
      let count = 0;

      async function readKind(kind: RelationshipKind) {
        const items = new Map<string, RelatedWork>();
        let after: string | null = null;
        for (let pageIndex = 0; pageIndex < 2 && !stop; pageIndex++) {
          try {
            const page = await readPage(options.transport, { id: source, kinds: [kind], after }, deadline);
            const mapped = mapEdges(page.edges.slice(0, 25), source, kind);
            for (const item of mapped.items) {
              if (count < 75 && !items.has(item.ari)) {
                items.set(item.ari, item);
                count++;
              }
            }
            if (page.partial) warnings.add("Teamwork Graph reported query errors.");
            if (mapped.invalid) warnings.add("Teamwork Graph returned invalid relationship rows.");
            if (page.edges.length > 25) {
              warnings.add("Teamwork Graph exceeded the page size limit.");
              truncated = true;
            }
            if (count === 75) {
              warnings.add("Teamwork Graph reached the relationship limit.");
              truncated = true;
              stop = true;
              break;
            }
            if (!page.pageInfo.hasNextPage) break;
            const cursor = page.pageInfo.endCursor;
            if (!cursor || cursor === after || pageIndex === 1) {
              warnings.add(cursor && cursor !== after
                ? "Teamwork Graph reached the pagination limit."
                : "Teamwork Graph returned an invalid continuation cursor.");
              truncated = true;
              break;
            }
            after = cursor;
          } catch (error) {
            const warning = error instanceof GraphReadError ? error.warning : "Teamwork Graph is unavailable.";
            warnings.add(warning);
            if (warning === "Teamwork Graph time budget exhausted.") truncated = true;
            if (warning === "Teamwork Graph access was denied." ||
                warning === "Teamwork Graph rate limited the request." ||
                warning === "Teamwork Graph time budget exhausted.") stop = true;
            break;
          }
        }
        return [...items.values()];
      }

      const [blocks, blockedBy] = await Promise.all([
        readKind(relationshipKinds[0]), readKind(relationshipKinds[1]),
      ]);
      const linked = await readKind(relationshipKinds[2]);
      const visible = [...blocks, ...blockedBy, ...linked].sort(
        (a, b) => a.ari.localeCompare(b.ari) || a.relationship.localeCompare(b.relationship),
      );
      return {
        items: visible,
        complete: warnings.size === 0,
        warnings: [...warnings].sort(),
        retrievedAt: new Date().toISOString(),
        truncated,
      };
    },
  };
}
