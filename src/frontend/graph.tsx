import { useId, useMemo, useState } from "react";
import type { Finding, ImpactGraph, Review } from "./api";
import { confirmedBreak, FindingDetail } from "./Overview";

const dependencyRelations = new Set(["CONSUMES", "DEPENDS_ON", "CALLS"]);
const contextEdge = (edge: ImpactGraph["edges"][number]) => !dependencyRelations.has(edge.relation);
type Filter = "All" | "Confirmed" | "Context";

export function graphView(graph: ImpactGraph, root: string, focus: string | undefined, filter: Filter, confirmed: Set<string>) {
  const nodes = new Map<string, ImpactGraph["nodes"][number]>();
  let invalid = 0;
  graph.nodes.forEach(node => {
    if (nodes.has(node.id)) invalid++;
    else nodes.set(node.id, node);
  });
  const edgeIds = new Set<string>();
  const edges = graph.edges.filter(edge => {
    if (edgeIds.has(edge.id) || !nodes.has(edge.source) || !nodes.has(edge.target)) { invalid++; return false; }
    edgeIds.add(edge.id);
    return true;
  });
  const edgeById = new Map(edges.map(edge => [edge.id, edge]));
  const paths = graph.paths.filter(path => {
    const valid = path.nodeIds.length > 0 && path.edgeIds.length + 1 === path.nodeIds.length &&
      path.nodeIds.every(id => nodes.has(id)) && path.edgeIds.every((id, index) => {
        const edge = edgeById.get(id);
        return edge?.source === path.nodeIds[index] && edge?.target === path.nodeIds[index + 1];
      });
    if (!valid) invalid++;
    return valid;
  });
  const selection = paths.find(path => !!focus && path.findingIds.includes(focus));
  const pinned = new Set([root, ...selection?.nodeIds ?? []]);
  const related = new Set(edges.filter(contextEdge).flatMap(edge => [edge.source, edge.target]));
  const confirmedNodes = new Set([...nodes.values()].filter(node => node.findingIds.some(id => confirmed.has(id))).map(node => node.id));
  const visible = [...nodes.values()].filter(node => pinned.has(node.id) || filter === "All" ||
    (filter === "Confirmed" ? confirmedNodes.has(node.id) : related.has(node.id)));
  visible.sort((a, b) => Number(pinned.has(b.id)) - Number(pinned.has(a.id)) ||
    Number(confirmedNodes.has(b.id)) - Number(confirmedNodes.has(a.id)) || a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id));
  const rendered = visible.slice(0, 80);
  const renderedIds = new Set(rendered.map(node => node.id));
  const matchingEdges = edges.filter(edge => renderedIds.has(edge.source) && renderedIds.has(edge.target) &&
    (filter === "All" || selection?.edgeIds.includes(edge.id) ||
      (filter === "Confirmed" ? !contextEdge(edge) : contextEdge(edge))));
  matchingEdges.sort((a, b) => Number(!!selection?.edgeIds.includes(b.id)) - Number(!!selection?.edgeIds.includes(a.id)) ||
    Number(contextEdge(a)) - Number(contextEdge(b)) || a.id.localeCompare(b.id));
  return { nodes, edges, paths, invalid, selection, confirmedNodes, rendered, drawn: matchingEdges.slice(0, 150) };
}

export function graphLayout(ids: readonly string[], edges: ImpactGraph["edges"], root: string) {
  const adjacent = new Map(ids.map(id => [id, new Set<string>()]));
  for (const edge of edges) {
    adjacent.get(edge.source)?.add(edge.target);
    adjacent.get(edge.target)?.add(edge.source);
  }
  const depth = new Map<string, number>();
  const queue = ids.includes(root) ? [root] : [];
  if (queue.length) depth.set(root, 0);
  for (const id of queue) {
    for (const adjacentId of adjacent.get(id) ?? []) {
      if (depth.has(adjacentId)) continue;
      depth.set(adjacentId, Math.min((depth.get(id) ?? 0) + 1, 2));
      queue.push(adjacentId);
    }
  }
  const count = [0, 0, 0, 0];
  const positions = new Map(ids.map(id => {
    const column = depth.get(id) ?? 3;
    const row = count[column] ?? 0;
    count[column] = row + 1;
    return [id, { x: 20 + column * 184, y: 22 + row * 79 }] as const;
  }));
  return { positions, width: 738, height: Math.max(325, (Math.max(...count) - 1) * 79 + 88) };
}

export function ImpactMap({ review, finding, choose, showEvidence }: {
  review: Review; finding: Finding | undefined; choose: (id: string) => void; showEvidence: () => void;
}) {
  const [filter, setFilter] = useState<Filter>("All");
  const [zoom, setZoom] = useState(1);
  const [nodeId, setNodeId] = useState<string>();
  const [edgeId, setEdgeId] = useState<string>();
  const [limit, setLimit] = useState(20);
  const marker = useId().replaceAll(":", "");
  const view = useMemo(() => review.graph ? graphView(review.graph, review.proposal.proposed.serviceId, finding?.id, filter,
    new Set(review.findings.filter(confirmedBreak).map(item => item.id))) : undefined, [review, finding, filter]);
  const layout = useMemo(() => view && graphLayout(view.rendered.map(node => node.id), view.drawn, review.proposal.proposed.serviceId), [view, review]);
  if (!view || !layout) return <p className="card">The resolver did not provide a dependency map for this review. Review the finding evidence for available context.</p>;
  const label = (id: string) => view.nodes.get(id)?.label ?? id;
  const selected = nodeId ? view.nodes.get(nodeId) : undefined;
  const selectedEdge = view.edges.find(edge => edge.id === edgeId);
  const showNode = (id: string) => { setNodeId(id); setEdgeId(undefined); };
  const showEdge = (id: string) => { setEdgeId(id); setNodeId(undefined); };
  const pathEdges = new Set(view.selection?.edgeIds);
  return <div className="stack">
    <p>Arrows follow the returned source → target relation. A consumer points to the service it consumes. Dashed lines show contextual relationships.</p>
    {review.graph?.truncated && <p className="notice">The source graph was truncated by the resolver.</p>}
    {view.invalid > 0 && <p className="notice">Omitted {view.invalid} invalid or duplicate graph records.</p>}
    <div className="row" aria-label="Graph controls">
      <label>Relationships <select value={filter} onChange={event => {
        const selected = event.target.value;
        if (selected === "All" || selected === "Confirmed" || selected === "Context") setFilter(selected);
      }}><option>All</option><option>Confirmed</option><option>Context</option></select></label>
      <button aria-label="Zoom out" disabled={zoom <= .75} onClick={() => setZoom(zoom - .25)}>−</button>
      <button aria-label="Zoom in" disabled={zoom >= 2} onClick={() => setZoom(zoom + .25)}>+</button>
      <button onClick={() => { setFilter("All"); setZoom(1); setNodeId(undefined); setEdgeId(undefined); }}>Reset map</button>
    </div>
    <p className="muted">Showing {view.rendered.length} of {view.nodes.size} retrieved nodes and {view.drawn.length} of {view.edges.length} relationships.</p>
    <div className="graph-viewport" role="region" aria-label="Scrollable dependency diagram" tabIndex={0}>
      <svg viewBox={`0 0 ${layout.width} ${layout.height}`} width={layout.width * zoom} height={layout.height * zoom}
        aria-label="Directed dependency map. Use the paths and relationships below for keyboard navigation.">
        <defs><marker id={marker} markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto" markerUnits="strokeWidth">
          <path d="M 0 0 L 8 4 L 0 8 z" fill="context-stroke" />
        </marker></defs>
        {view.drawn.map((edge, index) => {
          const source = layout.positions.get(edge.source)!;
          const target = layout.positions.get(edge.target)!;
          const fromX = source.x + 72, toX = target.x + 72;
          const direction = source.y <= target.y ? 1 : -1;
          const fromY = source.y + (direction === 1 ? 48 : 0);
          const toY = target.y + (direction === 1 ? -3 : 51);
          const bend = (index % 5 - 2) * 13;
          const d = edge.source === edge.target ? `M ${source.x + 144} ${source.y + 15} c 50 -40 50 62 2 29` :
            `M ${fromX} ${fromY} C ${fromX + bend} ${fromY + 45 * direction}, ${toX + bend} ${toY - 45 * direction}, ${toX} ${toY}`;
          return <g className="map-edge" key={edge.id} onClick={() => showEdge(edge.id)}>
            <title>{label(edge.source)} → {label(edge.target)} · {edge.relation}</title>
            <path d={d} className="edge-target" />
            <path d={d} markerEnd={`url(#${marker})`} className="edge-line" data-context={contextEdge(edge)}
              data-highlight={pathEdges.has(edge.id) || edgeId === edge.id} />
          </g>;
        })}
        {view.rendered.map(node => {
          const { x, y } = layout.positions.get(node.id)!;
          return <g key={node.id} className="map-node" data-root={node.id === review.proposal.proposed.serviceId}
            data-confirmed={view.confirmedNodes.has(node.id)} data-highlight={nodeId === node.id || view.selection?.nodeIds.includes(node.id)}
            onClick={() => showNode(node.id)}>
            <title>{node.label} · {node.kind}</title>
            <rect x={x} y={y} width="144" height="48" rx="7" />
            <text x={x + 10} y={y + 19}>{node.label.length > 18 ? node.label.slice(0, 17) + "…" : node.label}</text>
            <text x={x + 10} y={y + 36} className="node-kind">{view.confirmedNodes.has(node.id) ? "Confirmed impact" : node.kind}</text>
          </g>;
        })}
      </svg>
    </div>
    {selected && <section className="card stack"><h2>{selected.label}</h2><p>{selected.kind}</p>
      {selected.findingIds.map(id => {
        const item = review.findings.find(finding => finding.id === id);
        return item && <button key={id} onClick={() => choose(id)}>{item.title}</button>;
      })}
      {!selected.findingIds.length && <p>No findings are attached to this node.</p>}
    </section>}
    {selectedEdge && <section className="card stack"><h2>Selected relationship</h2>
      <p>{label(selectedEdge.source)} → {label(selectedEdge.target)} · {selectedEdge.relation}</p>
      <p>{selectedEdge.evidenceIds.length ? "Evidence references · " + selectedEdge.evidenceIds.join(", ") : "No evidence references supplied."}</p>
      {selectedEdge.evidenceIds.length > 0 && <button onClick={showEvidence}>Review sources</button>}
    </section>}
    {view.selection && finding && <section className="card stack"><FindingDetail finding={finding} /></section>}
    <section className="card stack" aria-label="Directed impact paths">
      <h2>Directed impact paths</h2>
      {!view.paths.length && <p>No paths were provided. The relationships below show the available edges.</p>}
      {view.paths.slice(0, limit).map((path, index) => <div className="path-row" key={path.edgeIds.join("|") + index}>
        <p>{path.nodeIds.map(label).join(" → ")}</p>
        <p className="muted">{path.edgeIds.map(id => view.edges.find(edge => edge.id === id)?.relation).join(" → ")}</p>
        {path.findingIds.map(id => <button key={id} aria-pressed={id === finding?.id} onClick={() => choose(id)}>
          {review.findings.find(item => item.id === id)?.title ?? id}</button>)}
      </div>)}
    </section>
    <details className="card"><summary>All retrieved nodes and relationships</summary>
      <ul className="items">{[...view.nodes.values()].slice(0, limit).map(node => <li key={node.id}>
        <button onClick={() => showNode(node.id)}>{node.label} · {node.kind}</button></li>)}</ul>
      <ul className="items">{view.edges.slice(0, limit).map(edge => <li key={edge.id}>
        <button onClick={() => showEdge(edge.id)}>{label(edge.source)} → {label(edge.target)} · {edge.relation}</button></li>)}</ul>
    </details>
    {Math.max(view.nodes.size, view.edges.length, view.paths.length) > limit &&
      <button onClick={() => setLimit(limit + 20)}>Show more graph records</button>}
  </div>;
}
