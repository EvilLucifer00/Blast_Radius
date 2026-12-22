import { z } from "zod";
import type { RelatedWork } from "../../shared/models";
import type { RelationshipKind } from "./types";

const edge = z.object({
  node: z.object({
    id: z.string().regex(/^ari:cloud:jira:[a-zA-Z0-9-]{1,128}:issue\/[0-9]{1,64}$/),
    key: z.string().regex(/^[A-Z][A-Z0-9_]*-[1-9][0-9]*$/).max(100).nullish(),
    summary: z.string().trim().nullish(),
  }),
});

export function mapEdges(edges: readonly unknown[], source: string, relationship: RelationshipKind) {
  let invalid = false;
  const items = new Map<string, RelatedWork>();
  const installationPrefix = source.slice(0, source.lastIndexOf("/") + 1);
  for (const value of edges) {
    const parsed = edge.safeParse(value);
    if (!parsed.success || !parsed.data.node.id.startsWith(installationPrefix)) {
      invalid = true;
      continue;
    }
    const { id, key, summary } = parsed.data.node;
    const title = summary || key;
    if (!title) {
      invalid = true;
      continue;
    }
    if (id !== source && !items.has(id)) {
      items.set(id, { ari: id, title: title.slice(0, 240), relationship, source: "TEAMWORK_GRAPH",
        ...(key && { issueKey: key }) });
    }
  }
  return { items: [...items.values()], invalid };
}
