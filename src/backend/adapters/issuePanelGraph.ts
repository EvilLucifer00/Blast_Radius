import type { PanelGraph } from "../../shared/api";
import type { AnalysisResult } from "../shared/types";

export function toPanelGraph({ graph, findings }: AnalysisResult): PanelGraph {
  const nodes = graph.nodes.map(node => ({
    id: node.id, label: node.label, kind: node.impact.replaceAll("_", " "),
    findingIds: findings.filter(finding => (finding.consumerId ?? finding.serviceId) === node.id).map(finding => finding.id),
  }));
  const edges = graph.edges.map(({ type, ...edge }) => ({ ...edge, relation: type }));
  const edgesBySource = new Map<string, typeof edges>();
  for (const edge of edges) {
    const existing = edgesBySource.get(edge.source) ?? [];
    existing.push(edge);
    edgesBySource.set(edge.source, existing);
  }
  const paths = graph.nodes.flatMap((node, index) => {
    if (node.path.length < 2) return [];
    const edgeIds: string[] = [];
    for (let step = 1; step < node.path.length; step++) {
      const edge = edgesBySource.get(node.path[step - 1]!)?.find(candidate => candidate.target === node.path[step]);
      if (!edge) return [];
      edgeIds.push(edge.id);
    }
    return [{ nodeIds: node.path, edgeIds, findingIds: nodes[index]!.findingIds }];
  });
  return { nodes, edges, paths };
}
