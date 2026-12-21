import { z } from "zod";
import type { RelatedWork } from "../../shared/models";
import type { RelationshipKind } from "./types";

const edge = z.object({
  node: z.object({
    id: z.string().regex(/^ari:cloud:jira:[a-zA-Z0-9-]{1,128}:issue\/[0-9]{1,64}$/),
    title: z.string().trim().min(1),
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
    const { id, title } = parsed.data.node;
    if (id !== source && !items.has(id)) {
      items.set(id, { ari: id, title: title.slice(0, 240), relationship, source: "TEAMWORK_GRAPH" });
    }
  }
  return { items: [...items.values()], invalid };
}
