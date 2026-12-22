import { Graph, layout as dagreLayout } from "@dagrejs/dagre";
import type { Point } from "@dagrejs/dagre";
import { useId, useMemo, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import type { Finding, ImpactGraph, Review } from "./api";
import { confirmedBreak, FindingDetail } from "./Overview";

const dependencyRelations = new Set(["IMPACTS", "CONSUMES", "DEPENDS_ON", "CALLS"]);
const contextEdge = (edge: ImpactGraph["edges"][number]) => !dependencyRelations.has(edge.relation);
const isConfirmedFinding = (finding: Finding) => confirmedBreak(finding) ||
  (finding.confidence === "CONFIRMED" && finding.type === "CONTRACT_BREAK" && Boolean(finding.consumerId));
const isPotentialFinding = (finding: Finding) =>
  finding.confidence === "POTENTIAL" || finding.type === "DEPENDENCY_IMPACT";

type Filter = "All" | "Confirmed" | "Context";
type NodeTone = "source" | "confirmed" | "potential" | "neutral";
type Pos = { x: number; y: number };
type Size = { width: number; height: number };

const RELATION_DESCRIPTIONS: Record<string, string> = {
  IMPACTS: "A change in the source service can propagate downstream to the target service.",
  CONSUMES: "The source service consumes the target service's API.",
  DEPENDS_ON: "The source service depends on the target service.",
  CALLS: "The source service calls the target service.",
  BLOCKS: "The source item blocks the target item.",
  BLOCKED_BY: "The source item is blocked by the target item.",
  LINKED: "The source item is linked to the target item.",
  PARENT: "The source item is the parent of the target item.",
  CHILD: "The source item is a child of the target item.",
};

const NODE_MIN_WIDTH = 138;
const NODE_TARGET_INNER = 122;
const NODE_MAX_LINE_WIDTH = 160;
const NODE_PAD_X = 16;
const TITLE_LINE_HEIGHT = 17;
const CANVAS_PAD = 14;
const DRAG_THRESHOLD_PX = 4;
const KEY_STEP_PX = 16;

function normalizeKind(kind: string): string {
  return kind.trim().toUpperCase().replace(/[\s-]+/g, "_");
}

function nodeStatus(
  node: ImpactGraph["nodes"][number],
  root: string,
  confirmedNodes: ReadonlySet<string>,
  potentialNodes: ReadonlySet<string>,
): { tone: NodeTone; badge: string } {
  const kind = normalizeKind(node.kind);
  if (node.id === root || kind === "SOURCE") return { tone: "source", badge: "SOURCE" };
  if (kind === "CONFIRMED_BREAK" || kind === "CONFIRMED" || confirmedNodes.has(node.id)) {
    return { tone: "confirmed", badge: "CONFIRMED" };
  }
  if (kind === "POTENTIAL" || potentialNodes.has(node.id)) return { tone: "potential", badge: "POTENTIAL" };
  return { tone: "neutral", badge: node.kind.trim().toUpperCase() || "OTHER" };
}

function estimateCharWidth(char: string, fontSize: number): number {
  const scale = fontSize / 13;
  if (char === " ") return 3.6 * scale;
  if ("ilIjtf.,:;!|".includes(char)) return 4.2 * scale;
  if ("r-()[]".includes(char)) return 5.2 * scale;
  if ("mwMW".includes(char)) return 10.6 * scale;
  if (char >= "A" && char <= "Z") return 8.4 * scale;
  return 7.3 * scale;
}

function estimateTextWidth(text: string, fontSize = 13): number {
  let width = 0;
  for (const ch of text) width += estimateCharWidth(ch, fontSize);
  return width * 1.04;
}

function wrapLabel(text: string, maxWidth = NODE_TARGET_INNER): { lines: string[]; maxLineWidth: number } {
  const clean = text.trim() || "Untitled";
  if (estimateTextWidth(clean) <= maxWidth) {
    return { lines: [clean], maxLineWidth: estimateTextWidth(clean) };
  }
  const words = clean.split(/\s+/);
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (!current || estimateTextWidth(candidate) <= maxWidth) {
      current = candidate;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  // Keep every word intact without truncation; widen the node if an unbreakable token exceeds maxWidth.
  const maxLineWidth = Math.max(...lines.map(line => estimateTextWidth(line)));
  return { lines, maxLineWidth };
}

function measureNode(label: string, badge: string): Size & { lines: string[]; badgeWidth: number } {
  const wrapped = wrapLabel(label, NODE_TARGET_INNER);
  const badgeTextWidth = estimateTextWidth(badge, 10) + 12;
  const contentWidth = Math.max(wrapped.maxLineWidth, badgeTextWidth);
  const width = Math.ceil(Math.max(NODE_MIN_WIDTH, contentWidth + NODE_PAD_X * 2));
  const titleBlock = wrapped.lines.length === 1 ? 19 : wrapped.lines.length * TITLE_LINE_HEIGHT;
  const height = Math.ceil(11 + titleBlock + 8 + 18 + 10);
  const effectiveWidth = wrapped.maxLineWidth > NODE_MAX_LINE_WIDTH
    ? Math.ceil(wrapped.maxLineWidth + NODE_PAD_X * 2)
    : width;
  return { width: effectiveWidth, height, lines: wrapped.lines, badgeWidth: Math.ceil(badgeTextWidth) };
}

function clipToRect(from: Point, rect: Pos & Size, gap: number): Point {
  const cx = rect.x + rect.width / 2;
  const cy = rect.y + rect.height / 2;
  const dx = from.x - cx;
  const dy = from.y - cy;
  if (Math.abs(dx) < 0.001 && Math.abs(dy) < 0.001) return { x: cx, y: rect.y + rect.height + gap };
  const halfW = rect.width / 2 + gap;
  const halfH = rect.height / 2 + gap;
  const scaleX = Math.abs(dx) > 0.001 ? halfW / Math.abs(dx) : Number.POSITIVE_INFINITY;
  const scaleY = Math.abs(dy) > 0.001 ? halfH / Math.abs(dy) : Number.POSITIVE_INFINITY;
  const scale = Math.min(scaleX, scaleY);
  return { x: cx + dx * scale, y: cy + dy * scale };
}

function buildSmoothPath(points: readonly Point[], radius = 12): string {
  const first = points[0];
  if (!first) return "";
  if (points.length === 1) return `M ${first.x} ${first.y}`;
  if (points.length === 2) {
    const last = points[1]!;
    return `M ${first.x} ${first.y} L ${last.x} ${last.y}`;
  }
  let d = `M ${first.x.toFixed(1)} ${first.y.toFixed(1)}`;
  for (let i = 1; i < points.length - 1; i++) {
    const prev = points[i - 1]!;
    const curr = points[i]!;
    const next = points[i + 1]!;
    const d1x = curr.x - prev.x, d1y = curr.y - prev.y;
    const d2x = next.x - curr.x, d2y = next.y - curr.y;
    const len1 = Math.hypot(d1x, d1y);
    const len2 = Math.hypot(d2x, d2y);
    if (len1 < 0.5 || len2 < 0.5) continue;
    const r = Math.min(radius, len1 / 2, len2 / 2);
    const p1x = curr.x - (d1x / len1) * r;
    const p1y = curr.y - (d1y / len1) * r;
    const p2x = curr.x + (d2x / len2) * r;
    const p2y = curr.y + (d2y / len2) * r;
    d += ` L ${p1x.toFixed(1)} ${p1y.toFixed(1)} Q ${curr.x.toFixed(1)} ${curr.y.toFixed(1)} ${p2x.toFixed(1)} ${p2y.toFixed(1)}`;
  }
  const last = points[points.length - 1]!;
  return `${d} L ${last.x.toFixed(1)} ${last.y.toFixed(1)}`;
}

function selfLoopPath(rect: Pos & Size): string {
  const x = rect.x + rect.width;
  const y1 = rect.y + Math.min(18, rect.height * 0.3);
  const y2 = rect.y + rect.height - Math.min(14, rect.height * 0.25);
  return `M ${(x + 1).toFixed(1)} ${y1.toFixed(1)} C ${(x + 42).toFixed(1)} ${(y1 - 24).toFixed(1)}, ${(x + 42).toFixed(1)} ${(y2 + 24).toFixed(1)}, ${(x + 2).toFixed(1)} ${y2.toFixed(1)}`;
}

function routedEdgePath(source: Pos & Size, target: Pos & Size, route: readonly Point[] | undefined, selfLoop: boolean): string {
  if (selfLoop) return selfLoopPath(source);
  if (route && route.length >= 2) {
    const startRef = route[1]!;
    const endRef = route[route.length - 2]!;
    const start = clipToRect(startRef, source, 1.5);
    const end = clipToRect(endRef, target, 2.5);
    const middle = route.slice(1, -1);
    return buildSmoothPath([start, ...middle, end], 12);
  }
  const sCx = source.x + source.width / 2;
  const sCy = source.y + source.height / 2;
  const tCx = target.x + target.width / 2;
  const tCy = target.y + target.height / 2;
  const dx = tCx - sCx;
  const dy = tCy - sCy;
  const verticalGap = target.y - (source.y + source.height);
  const reverseVerticalGap = source.y - (target.y + target.height);
  if (verticalGap >= 8) {
    const start = { x: sCx, y: source.y + source.height + 1.5 };
    const end = { x: tCx, y: target.y - 2.5 };
    const curve = Math.max(18, Math.min(56, (end.y - start.y) * 0.5));
    return `M ${start.x.toFixed(1)} ${start.y.toFixed(1)} C ${start.x.toFixed(1)} ${(start.y + curve).toFixed(1)}, ${end.x.toFixed(1)} ${(end.y - curve).toFixed(1)}, ${end.x.toFixed(1)} ${end.y.toFixed(1)}`;
  }
  if (reverseVerticalGap >= 8) {
    const start = { x: sCx, y: source.y - 1.5 };
    const end = { x: tCx, y: target.y + target.height + 2.5 };
    const curve = Math.max(18, Math.min(56, (start.y - end.y) * 0.5));
    return `M ${start.x.toFixed(1)} ${start.y.toFixed(1)} C ${start.x.toFixed(1)} ${(start.y - curve).toFixed(1)}, ${end.x.toFixed(1)} ${(end.y + curve).toFixed(1)}, ${end.x.toFixed(1)} ${end.y.toFixed(1)}`;
  }
  if (Math.abs(dx) >= Math.abs(dy) * 0.6) {
    const goRight = dx >= 0;
    const start = { x: goRight ? source.x + source.width + 1.5 : source.x - 1.5, y: sCy };
    const end = { x: goRight ? target.x - 2.5 : target.x + target.width + 2.5, y: tCy };
    const curve = Math.max(20, Math.min(56, Math.abs(end.x - start.x) * 0.45));
    const dir = goRight ? 1 : -1;
    return `M ${start.x.toFixed(1)} ${start.y.toFixed(1)} C ${(start.x + curve * dir).toFixed(1)} ${start.y.toFixed(1)}, ${(end.x - curve * dir).toFixed(1)} ${end.y.toFixed(1)}, ${end.x.toFixed(1)} ${end.y.toFixed(1)}`;
  }
  const start = clipToRect({ x: tCx, y: tCy }, source, 1.5);
  const end = clipToRect({ x: sCx, y: sCy }, target, 2.5);
  const curve = Math.max(20, Math.min(56, Math.abs(end.y - start.y) * 0.45));
  const dir = dy >= 0 ? 1 : -1;
  return `M ${start.x.toFixed(1)} ${start.y.toFixed(1)} C ${start.x.toFixed(1)} ${(start.y + curve * dir).toFixed(1)}, ${end.x.toFixed(1)} ${(end.y - curve * dir).toFixed(1)}, ${end.x.toFixed(1)} ${end.y.toFixed(1)}`;
}

export function graphView(
  graph: ImpactGraph,
  root: string,
  focus: string | undefined,
  filter: Filter,
  confirmed: Set<string>,
  potential: ReadonlySet<string> = new Set(),
) {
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
  const confirmedNodes = new Set([...nodes.values()].filter(node => {
    const kind = normalizeKind(node.kind);
    return kind === "CONFIRMED_BREAK" || kind === "CONFIRMED" || node.findingIds.some(id => confirmed.has(id));
  }).map(node => node.id));
  const potentialNodes = new Set([...nodes.values()].filter(node => {
    const kind = normalizeKind(node.kind);
    return kind === "POTENTIAL" || node.findingIds.some(id => potential.has(id));
  }).map(node => node.id));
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
  return { nodes, edges, paths, invalid, selection, confirmedNodes, potentialNodes, rendered, drawn: matchingEdges.slice(0, 150) };
}

export function graphLayout(
  ids: readonly string[],
  edges: ImpactGraph["edges"],
  root: string,
  nodeSizes?: ReadonlyMap<string, Size>,
) {
  const defaultSize: Size = { width: NODE_MIN_WIDTH, height: 62 };
  const sortedIds = [...new Set(ids)].sort((a, b) => Number(b === root) - Number(a === root) || a.localeCompare(b));
  const idSet = new Set(sortedIds);
  const g = new Graph({ multigraph: true });
  g.setGraph({
    rankdir: "TB",
    nodesep: 18,
    ranksep: 46,
    edgesep: 14,
    marginx: CANVAS_PAD,
    marginy: CANVAS_PAD,
    ranker: "network-simplex",
  });
  g.setDefaultEdgeLabel(() => ({}));
  const sizes = new Map<string, Size>();
  for (const id of sortedIds) {
    const size = nodeSizes?.get(id) ?? defaultSize;
    sizes.set(id, size);
    g.setNode(id, { width: size.width, height: size.height });
  }
  const sortedEdges = [...edges]
    .filter(edge => idSet.has(edge.source) && idSet.has(edge.target) && edge.source !== edge.target)
    .sort((a, b) => a.id.localeCompare(b.id));
  for (const edge of sortedEdges) {
    g.setEdge(edge.source, edge.target, {}, edge.id);
  }
  if (sortedIds.length) dagreLayout(g);
  const positions = new Map<string, Pos>();
  let maxX = 0;
  let maxY = 0;
  for (const id of sortedIds) {
    const n = g.node(id);
    const size = sizes.get(id)!;
    const x = Math.round(n.x - size.width / 2);
    const y = Math.round(n.y - size.height / 2);
    positions.set(id, { x, y });
    maxX = Math.max(maxX, x + size.width);
    maxY = Math.max(maxY, y + size.height);
  }
  const routes = new Map<string, Point[]>();
  for (const edge of sortedEdges) {
    const data = g.edge(edge.source, edge.target, edge.id);
    const pts = data?.points;
    if (pts && pts.length >= 2) {
      const sPos = positions.get(edge.source)!;
      const sSize = sizes.get(edge.source)!;
      const tPos = positions.get(edge.target)!;
      const tSize = sizes.get(edge.target)!;
      const sCenter = { x: sPos.x + sSize.width / 2, y: sPos.y + sSize.height / 2 };
      const tCenter = { x: tPos.x + tSize.width / 2, y: tPos.y + tSize.height / 2 };
      const first = pts[0]!;
      const last = pts[pts.length - 1]!;
      const firstToSource = Math.hypot(first.x - sCenter.x, first.y - sCenter.y);
      const firstToTarget = Math.hypot(first.x - tCenter.x, first.y - tCenter.y);
      const lastToTarget = Math.hypot(last.x - tCenter.x, last.y - tCenter.y);
      // Guarantee routed polyline always runs source -> target so arrowheads never invert.
      const oriented: Point[] = firstToSource + lastToTarget <= firstToTarget + Math.hypot(last.x - sCenter.x, last.y - sCenter.y)
        ? pts
        : [...pts].reverse();
      routes.set(edge.id, oriented.map((pt: Point) => ({ x: pt.x, y: pt.y })));
      for (const pt of oriented) {
        maxX = Math.max(maxX, pt.x + 8);
        maxY = Math.max(maxY, pt.y + 8);
      }
    }
  }
  return {
    positions,
    sizes,
    routes,
    width: Math.max(320, Math.ceil(maxX + CANVAS_PAD)),
    height: Math.max(260, Math.ceil(maxY + CANVAS_PAD)),
  };
}

interface DragState {
  nodeId: string;
  pointerId: number;
  startClientX: number;
  startClientY: number;
  startSvgX: number;
  startSvgY: number;
  originX: number;
  originY: number;
  lastX: number;
  lastY: number;
  moved: boolean;
}

export function ImpactMap({ review, finding, choose, showEvidence }: {
  review: Review; finding: Finding | undefined; choose: (id: string) => void; showEvidence: () => void;
}) {
  const [filter, setFilter] = useState<Filter>("All");
  const [zoom, setZoom] = useState(1);
  const [nodeId, setNodeId] = useState<string>();
  const [edgeId, setEdgeId] = useState<string>();
  const [limit, setLimit] = useState(20);
  const [customPositions, setCustomPositions] = useState<Map<string, Pos>>(() => new Map());
  const [draggingId, setDraggingId] = useState<string>();
  const [announcement, setAnnouncement] = useState("");
  const baseId = useId().replaceAll(":", "");
  const markerDefault = `${baseId}-arrow`;
  const markerContext = `${baseId}-arrow-ctx`;
  const markerHighlight = `${baseId}-arrow-hi`;

  const svgRef = useRef<SVGSVGElement | null>(null);
  const nodeRefs = useRef(new Map<string, SVGGElement>());
  const edgeTargetRefs = useRef(new Map<string, SVGPathElement>());
  const edgeLineRefs = useRef(new Map<string, SVGPathElement>());
  const dragRef = useRef<DragState | null>(null);
  const suppressClickRef = useRef<string | null>(null);

  const rootId = review.proposal.proposed.serviceId;
  const view = useMemo(() => {
    if (!review.graph) return undefined;
    const confirmedSet = new Set(review.findings.filter(isConfirmedFinding).map(item => item.id));
    const potentialSet = new Set(review.findings.filter(isPotentialFinding).map(item => item.id));
    return graphView(review.graph, rootId, finding?.id, filter, confirmedSet, potentialSet);
  }, [review, rootId, finding, filter]);

  const nodeMeta = useMemo(() => {
    const meta = new Map<string, { tone: NodeTone; badge: string; lines: string[]; width: number; height: number; badgeWidth: number }>();
    if (!view) return meta;
    for (const node of view.rendered) {
      const status = nodeStatus(node, rootId, view.confirmedNodes, view.potentialNodes);
      const measured = measureNode(node.label, status.badge);
      meta.set(node.id, { ...status, ...measured });
    }
    return meta;
  }, [view, rootId]);

  const baseLayout = useMemo(() => {
    if (!view) return undefined;
    const sizes = new Map<string, Size>();
    for (const [id, m] of nodeMeta) sizes.set(id, { width: m.width, height: m.height });
    return graphLayout(view.rendered.map(node => node.id), view.drawn, rootId, sizes);
  }, [view, nodeMeta, rootId]);

  if (!view || !baseLayout) {
    return <p className="card">The resolver did not provide a dependency map for this review. Review the finding evidence for available context.</p>;
  }

  const label = (id: string) => view.nodes.get(id)?.label ?? id;
  const selected = nodeId ? view.nodes.get(nodeId) : undefined;
  const selectedMeta = nodeId ? nodeMeta.get(nodeId) : undefined;
  const selectedEdge = view.edges.find(edge => edge.id === edgeId);
  const showNode = (id: string) => { setNodeId(id); setEdgeId(undefined); };
  const showEdge = (id: string) => { setEdgeId(id); setNodeId(undefined); };
  const pathEdges = new Set(view.selection?.edgeIds);

  const getPosition = (id: string): Pos => customPositions.get(id) ?? baseLayout.positions.get(id) ?? { x: CANVAS_PAD, y: CANVAS_PAD };
  const getSize = (id: string): Size => nodeMeta.get(id) ?? baseLayout.sizes.get(id) ?? { width: NODE_MIN_WIDTH, height: 62 };

  const canvasBounds = (() => {
    let width = baseLayout.width;
    let height = baseLayout.height;
    for (const node of view.rendered) {
      const p = getPosition(node.id);
      const s = getSize(node.id);
      width = Math.max(width, Math.ceil(p.x + s.width + CANVAS_PAD));
      height = Math.max(height, Math.ceil(p.y + s.height + CANVAS_PAD));
    }
    return { width, height };
  })();

  const edgePath = (edge: ImpactGraph["edges"][number], movedNode?: { id: string; pos: Pos }) => {
    const sPos = movedNode?.id === edge.source ? movedNode.pos : getPosition(edge.source);
    const tPos = movedNode?.id === edge.target ? movedNode.pos : getPosition(edge.target);
    const sRect = { ...sPos, ...getSize(edge.source) };
    const tRect = { ...tPos, ...getSize(edge.target) };
    const endpointMoved = customPositions.has(edge.source) || customPositions.has(edge.target) ||
      movedNode?.id === edge.source || movedNode?.id === edge.target;
    const route = endpointMoved ? undefined : baseLayout.routes.get(edge.id);
    return routedEdgePath(sRect, tRect, route, edge.source === edge.target);
  };

  function clientToSvg(clientX: number, clientY: number): Point {
    const svg = svgRef.current;
    const ctm = svg?.getScreenCTM();
    if (!svg || !ctm) return { x: clientX, y: clientY };
    const pt = svg.createSVGPoint();
    pt.x = clientX;
    pt.y = clientY;
    const result = pt.matrixTransform(ctm.inverse());
    return { x: result.x, y: result.y };
  }

  function onNodePointerDown(event: ReactPointerEvent<SVGGElement>, id: string) {
    if (event.button !== 0 || dragRef.current) return;
    const origin = getPosition(id);
    const svgPt = clientToSvg(event.clientX, event.clientY);
    dragRef.current = {
      nodeId: id,
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      startSvgX: svgPt.x,
      startSvgY: svgPt.y,
      originX: origin.x,
      originY: origin.y,
      lastX: origin.x,
      lastY: origin.y,
      moved: false,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function onNodePointerMove(event: ReactPointerEvent<SVGGElement>, id: string) {
    const drag = dragRef.current;
    if (!drag || drag.nodeId !== id || drag.pointerId !== event.pointerId) return;
    if (!drag.moved) {
      if (Math.hypot(event.clientX - drag.startClientX, event.clientY - drag.startClientY) < DRAG_THRESHOLD_PX) return;
      drag.moved = true;
      setDraggingId(id);
    }
    const svgPt = clientToSvg(event.clientX, event.clientY);
    const nextX = Math.max(CANVAS_PAD, Math.round(drag.originX + (svgPt.x - drag.startSvgX)));
    const nextY = Math.max(CANVAS_PAD, Math.round(drag.originY + (svgPt.y - drag.startSvgY)));
    drag.lastX = nextX;
    drag.lastY = nextY;

    // Direct DOM write keeps drag tracking 1:1 with zero per-frame React re-renders.
    nodeRefs.current.get(id)?.setAttribute("transform", `translate(${nextX}, ${nextY})`);
    const moved = { id, pos: { x: nextX, y: nextY } };
    for (const edge of view!.drawn) {
      if (edge.source !== id && edge.target !== id) continue;
      const d = edgePath(edge, moved);
      edgeTargetRefs.current.get(edge.id)?.setAttribute("d", d);
      edgeLineRefs.current.get(edge.id)?.setAttribute("d", d);
    }
  }

  function finishDrag(event: ReactPointerEvent<SVGGElement>, id: string) {
    const drag = dragRef.current;
    if (!drag || drag.nodeId !== id || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    setDraggingId(undefined);
    if (drag.moved) {
      suppressClickRef.current = id;
      const committed: Pos = { x: drag.lastX, y: drag.lastY };
      setCustomPositions(prev => {
        const next = new Map(prev);
        next.set(id, committed);
        return next;
      });
      setAnnouncement(`${label(id)} moved.`);
    }
  }

  function onNodeKeyDown(event: React.KeyboardEvent<SVGGElement>, id: string) {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      showNode(id);
      return;
    }
    const deltas: Record<string, [number, number, string]> = {
      ArrowUp: [0, -KEY_STEP_PX, "up"],
      ArrowDown: [0, KEY_STEP_PX, "down"],
      ArrowLeft: [-KEY_STEP_PX, 0, "left"],
      ArrowRight: [KEY_STEP_PX, 0, "right"],
    };
    const delta = deltas[event.key];
    if (!delta) return;
    event.preventDefault();
    const current = getPosition(id);
    const next: Pos = {
      x: Math.max(CANVAS_PAD, current.x + delta[0]),
      y: Math.max(CANVAS_PAD, current.y + delta[1]),
    };
    setCustomPositions(prev => {
      const updated = new Map(prev);
      updated.set(id, next);
      return updated;
    });
    setAnnouncement(`${label(id)} moved ${delta[2]}.`);
  }

  const drawnRelations = [...new Set(view.drawn.map(edge => edge.relation))].sort((a, b) => a.localeCompare(b));
  const hasSolidEdges = view.drawn.some(edge => !contextEdge(edge));
  const hasContextEdges = view.drawn.some(contextEdge);
  const hasHighlightedEdges = view.drawn.some(edge => pathEdges.has(edge.id) || edgeId === edge.id);
  const hasMovedNodes = customPositions.size > 0;

  return <div className="stack">
    <p className="map-intro">Arrows follow the returned source → target direction. Drag any node to reposition it.</p>
    {review.graph?.truncated && <p className="notice">The source graph was truncated by the resolver.</p>}
    {view.invalid > 0 && <p className="notice">Omitted {view.invalid} invalid or duplicate graph records.</p>}
    <div className="row" aria-label="Graph controls">
      <label>Relationships <select value={filter} onChange={event => {
        const value = event.target.value;
        if (value === "All" || value === "Confirmed" || value === "Context") setFilter(value);
      }}><option>All</option><option>Confirmed</option><option>Context</option></select></label>
      <div className="zoom-group" role="group" aria-label="Zoom controls">
        <button aria-label="Zoom out" disabled={zoom <= .75} onClick={() => setZoom(zoom - .25)}>−</button>
        <span className="zoom-readout" aria-live="polite">{Math.round(zoom * 100)}%</span>
        <button aria-label="Zoom in" disabled={zoom >= 2} onClick={() => setZoom(zoom + .25)}>+</button>
      </div>
      <button onClick={() => {
        setFilter("All");
        setZoom(1);
        setNodeId(undefined);
        setEdgeId(undefined);
        setCustomPositions(new Map());
        setAnnouncement("Map reset to default layout.");
      }}>Reset map</button>
    </div>
    <p className="muted">
      Showing {view.rendered.length} of {view.nodes.size} retrieved nodes and {view.drawn.length} of {view.edges.length} relationships
      {hasMovedNodes ? " · Layout adjusted" : ""}.
    </p>
    <div className="sr-only" aria-live="polite">{announcement}</div>
    <div className="graph-viewport" role="region" aria-label="Scrollable dependency diagram" tabIndex={0}>
      {view.drawn.length === 0 && filter !== "All" && <p className="map-empty-filter">
        No {filter.toLowerCase()} relationships exist in this graph. Switch Relationships back to All to view every link.
      </p>}
      <svg
        ref={svgRef}
        viewBox={`0 0 ${canvasBounds.width} ${canvasBounds.height}`}
        width={canvasBounds.width * zoom}
        height={canvasBounds.height * zoom}
        aria-label="Directed dependency map. Drag nodes or use arrow keys while focused to move them. Use the paths and relationships below for keyboard inspection."
      >
        <defs>
          <marker id={markerDefault} markerWidth="10" markerHeight="10" refX="8.5" refY="5" orient="auto" markerUnits="userSpaceOnUse">
            <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" className="arrow-head" />
          </marker>
          <marker id={markerContext} markerWidth="10" markerHeight="10" refX="8.5" refY="5" orient="auto" markerUnits="userSpaceOnUse">
            <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" className="arrow-head-context" />
          </marker>
          <marker id={markerHighlight} markerWidth="10" markerHeight="10" refX="8.5" refY="5" orient="auto" markerUnits="userSpaceOnUse">
            <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" className="arrow-head-highlight" />
          </marker>
        </defs>
        <g className="map-edges">
          {view.drawn.map(edge => {
            const isCtx = contextEdge(edge);
            const isHi = pathEdges.has(edge.id) || edgeId === edge.id;
            const d = edgePath(edge);
            const markerUrl = isHi ? markerHighlight : isCtx ? markerContext : markerDefault;
            return <g className="map-edge" key={edge.id} onClick={() => showEdge(edge.id)}>
              <title>{label(edge.source)} → {label(edge.target)} · {edge.relation}</title>
              <path d={d} className="edge-target" ref={el => {
                if (el) edgeTargetRefs.current.set(edge.id, el);
                else edgeTargetRefs.current.delete(edge.id);
              }} />
              <path d={d} markerEnd={`url(#${markerUrl})`} className="edge-line" data-context={isCtx}
                data-highlight={isHi} ref={el => {
                  if (el) edgeLineRefs.current.set(edge.id, el);
                  else edgeLineRefs.current.delete(edge.id);
                }} />
            </g>;
          })}
        </g>
        <g className="map-nodes">
          {view.rendered.map(node => {
            const pos = getPosition(node.id);
            const meta = nodeMeta.get(node.id)!;
            const isSelected = nodeId === node.id || !!view.selection?.nodeIds.includes(node.id);
            const badgeY = meta.height - 26;
            const firstLineY = meta.lines.length === 1 ? 26 : 24;
            return <g
              key={node.id}
              ref={el => {
                if (el) nodeRefs.current.set(node.id, el);
                else nodeRefs.current.delete(node.id);
              }}
              transform={`translate(${pos.x}, ${pos.y})`}
              className="map-node"
              role="button"
              tabIndex={0}
              aria-pressed={nodeId === node.id}
              aria-label={`${node.label}, ${meta.badge}. Press Enter to inspect or arrow keys to move.`}
              data-tone={meta.tone}
              data-root={meta.tone === "source"}
              data-confirmed={meta.tone === "confirmed"}
              data-highlight={isSelected}
              data-dragging={draggingId === node.id}
              onPointerDown={event => onNodePointerDown(event, node.id)}
              onPointerMove={event => onNodePointerMove(event, node.id)}
              onPointerUp={event => finishDrag(event, node.id)}
              onPointerCancel={event => finishDrag(event, node.id)}
              onLostPointerCapture={event => finishDrag(event, node.id)}
              onKeyDown={event => onNodeKeyDown(event, node.id)}
              onClick={() => {
                if (suppressClickRef.current === node.id) { suppressClickRef.current = null; return; }
                showNode(node.id);
              }}
            >
              <title>{node.label} · {node.kind}</title>
              {isSelected && <rect className="node-ring" x={-4} y={-4} width={meta.width + 8} height={meta.height + 8} rx={11.5} />}
              <rect className="node-card" x={0} y={0} width={meta.width} height={meta.height} rx={8} />
              <path className="node-accent" d={`M 5.5 0.75 L 5.5 ${(meta.height - 0.75).toFixed(1)} C 2.2 ${(meta.height - 1).toFixed(1)}, 0.75 ${(meta.height - 3.6).toFixed(1)}, 0.75 ${(meta.height - 8).toFixed(1)} L 0.75 8 C 0.75 3.6, 2.2 1, 5.5 0.75 Z`} />
              <text className="node-title" x={NODE_PAD_X} y={firstLineY}>
                {meta.lines.map((line, index) => <tspan key={index} x={NODE_PAD_X} dy={index === 0 ? 0 : TITLE_LINE_HEIGHT}>{line}</tspan>)}
              </text>
              <rect className="node-badge-bg" x={NODE_PAD_X} y={badgeY} width={meta.badgeWidth} height={16} rx={4} />
              <text className="node-badge-text" x={NODE_PAD_X + 6} y={badgeY + 11.5}>{meta.badge}</text>
            </g>;
          })}
        </g>
      </svg>
    </div>
    <section className="card map-legend" aria-label="Map legend">
      <h2>Legend</h2>
      <div className="legend-grid">
        <div className="legend-group">
          <h3>Nodes</h3>
          <ul className="legend-list">
            <li><span className="legend-swatch node-swatch" data-tone="source" aria-hidden="true" />
              <span><strong>SOURCE</strong> — Service being changed in this Jira issue.</span></li>
            <li><span className="legend-swatch node-swatch" data-tone="confirmed" aria-hidden="true" />
              <span><strong>CONFIRMED</strong> — Confirmed breaking impact from contract evidence.</span></li>
            <li><span className="legend-swatch node-swatch" data-tone="potential" aria-hidden="true" />
              <span><strong>POTENTIAL</strong> — Downstream service that may be affected through dependencies.</span></li>
            <li><span className="legend-swatch node-swatch" data-tone="neutral" aria-hidden="true" />
              <span><strong>OTHER</strong> — Unaffected, unknown, or supporting item with no confirmed or potential break.</span></li>
          </ul>
        </div>
        {(hasSolidEdges || hasContextEdges || hasHighlightedEdges || drawnRelations.length > 0) && <div className="legend-group">
          <h3>Arrows and relationships</h3>
          <ul className="legend-list">
            {hasSolidEdges && <li><span className="legend-swatch edge-swatch" data-style="solid" aria-hidden="true" />
              <span><strong>Solid arrow</strong> — Direct impact or dependency edge (source → target).</span></li>}
            {hasContextEdges && <li><span className="legend-swatch edge-swatch" data-style="dashed" aria-hidden="true" />
              <span><strong>Dashed arrow</strong> — Contextual link between related work items (source → target).</span></li>}
            {hasHighlightedEdges && <li><span className="legend-swatch edge-swatch" data-style="highlight" aria-hidden="true" />
              <span><strong>Blue bold arrow</strong> — Edge on the selected finding&apos;s path or selected relationship.</span></li>}
            {drawnRelations.map(relation => <li key={relation}>
              <span className="legend-tag">{relation}</span>
              <span>{RELATION_DESCRIPTIONS[relation] ?? "Directed relationship from the source node to the target node."}</span>
            </li>)}
          </ul>
        </div>}
      </div>
    </section>
    {selected && <section className="card stack">
      <div className="row">
        <h2>{selected.label}</h2>
        {selectedMeta && <span className="node-status-pill" data-tone={selectedMeta.tone}>{selectedMeta.badge}</span>}
      </div>
      <p className="muted">{selected.kind}</p>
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
