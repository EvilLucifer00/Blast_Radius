import { GRAPH_LIMITS } from "../config/graph.config";
import type { Dependency, GraphDTO, GraphNodeDTO, Service } from "../shared/types";

export interface GraphBuildResult {
  nodes: Map<string, Service>;
  /** Map from consumerId -> outgoing dependencies (providers it depends on). */
  dependencies: Map<string, Dependency[]>;
  /** Map from providerId -> incoming dependencies (consumers that depend on it). */
  dependents: Map<string, Dependency[]>;
  /** Unique edge map by ID. */
  edgesById: Map<string, Dependency>;
  warnings: string[];
}

export interface TraversalResult {
  depths: Map<string, number>;
  paths: Map<string, string[]>;
  visitedEdgeIds: string[];
  truncated: boolean;
  warnings: string[];
}

export interface CycleReport {
  hasCycles: boolean;
  cycles: string[][];
  warnings: string[];
}

export function buildDependencyGraph(services: readonly Service[], deps: readonly Dependency[]): GraphBuildResult {
  const nodes = new Map<string, Service>();
  const sortedServices = [...services].sort((a, b) => a.id.localeCompare(b.id));
  for (const svc of sortedServices) {
    nodes.set(svc.id, svc);
  }

  const dependencies = new Map<string, Dependency[]>();
  const dependents = new Map<string, Dependency[]>();
  const edgesById = new Map<string, Dependency>();
  const warnings: string[] = [];

  for (const svc of sortedServices) {
    dependencies.set(svc.id, []);
    dependents.set(svc.id, []);
  }

  const sortedDeps = [...deps].sort((a, b) => a.id.localeCompare(b.id));
  for (const dep of sortedDeps) {
    if (!nodes.has(dep.consumerId) || !nodes.has(dep.providerId)) {
      warnings.push(
        `Rejected dependency '${dep.id}': unknown endpoint (${dep.consumerId} -> ${dep.providerId}).`,
      );
      continue;
    }
    edgesById.set(dep.id, dep);
    dependencies.get(dep.consumerId)?.push(dep);
    dependents.get(dep.providerId)?.push(dep);
  }

  return { nodes, dependencies, dependents, edgesById, warnings };
}

/** Iterative BFS over `dependents` (provider -> consumer impact direction). Supports multiple seeds. */
export function traverseDependents(
  graph: GraphBuildResult,
  seedIds: readonly string[],
  limits: { maxDepth?: number; maxNodes?: number; maxEdges?: number } = {},
): TraversalResult {
  const maxDepth = limits.maxDepth ?? GRAPH_LIMITS.maxDepth;
  const maxNodes = limits.maxNodes ?? GRAPH_LIMITS.maxNodes;
  const maxEdges = limits.maxEdges ?? GRAPH_LIMITS.maxEdges;

  const depths = new Map<string, number>();
  const parent = new Map<string, string | null>();
  const queue: string[] = [];
  const visitedEdges = new Set<string>();
  const warnings: string[] = [];
  let truncated = false;

  const uniqueSeeds = [...new Set(seedIds)].sort((a, b) => a.localeCompare(b));
  for (const seed of uniqueSeeds) {
    if (!graph.nodes.has(seed)) continue;
    if (depths.size >= maxNodes) {
      truncated = true;
      warnings.push(`Graph traversal node limit (${maxNodes}) reached while seeding.`);
      break;
    }
    depths.set(seed, 0);
    parent.set(seed, null);
    queue.push(seed);
  }

  let head = 0;
  while (head < queue.length) {
    const current = queue[head]!;
    head += 1;
    const currentDepth = depths.get(current) ?? 0;

    const outgoing = graph.dependents.get(current) ?? [];
    for (const dep of outgoing) {
      const next = dep.consumerId;

      if (visitedEdges.size >= maxEdges && !visitedEdges.has(dep.id)) {
        truncated = true;
        warnings.push(`Graph traversal edge limit (${maxEdges}) reached.`);
        break;
      }

      if (currentDepth + 1 > maxDepth) {
        if (!depths.has(next)) {
          truncated = true;
          warnings.push(`Graph traversal depth limit (${maxDepth}) reached at '${next}'.`);
        }
        continue;
      }

      visitedEdges.add(dep.id);

      if (!depths.has(next)) {
        if (depths.size >= maxNodes) {
          truncated = true;
          warnings.push(`Graph traversal node limit (${maxNodes}) reached at '${next}'.`);
          continue;
        }
        depths.set(next, currentDepth + 1);
        parent.set(next, current);
        queue.push(next);
      }
    }
  }

  const paths = new Map<string, string[]>();
  for (const nodeId of [...depths.keys()].sort((a, b) => a.localeCompare(b))) {
    const chain: string[] = [];
    let cursor: string | null = nodeId;
    const guard = new Set<string>();
    while (cursor !== null && !guard.has(cursor)) {
      guard.add(cursor);
      chain.push(cursor);
      cursor = parent.get(cursor) ?? null;
    }
    chain.reverse();
    paths.set(nodeId, chain);
  }

  return {
    depths,
    paths,
    visitedEdgeIds: [...visitedEdges].sort((a, b) => a.localeCompare(b)),
    truncated,
    warnings: [...new Set(warnings)].sort((a, b) => a.localeCompare(b)),
  };
}

/** Three-color iterative DFS cycle detection over `dependents`. Reports warnings and never crashes. */
export function detectCycles(graph: GraphBuildResult): CycleReport {
  // 0 = white (unvisited), 1 = gray (on stack), 2 = black (done)
  const color = new Map<string, 0 | 1 | 2>();
  const cycles: string[][] = [];
  const stack: string[] = [];
  const stackIndex = new Map<string, number>();

  for (const nodeId of [...graph.nodes.keys()].sort((a, b) => a.localeCompare(b))) {
    color.set(nodeId, 0);
  }

  for (const startId of [...graph.nodes.keys()].sort((a, b) => a.localeCompare(b))) {
    if (color.get(startId) !== 0) continue;

    const frames: { nodeId: string; edgeIdx: number }[] = [{ nodeId: startId, edgeIdx: 0 }];
    color.set(startId, 1);
    stackIndex.set(startId, stack.length);
    stack.push(startId);

    while (frames.length > 0) {
      const top = frames[frames.length - 1]!;
      const outgoing = graph.dependents.get(top.nodeId) ?? [];

      if (top.edgeIdx >= outgoing.length) {
        color.set(top.nodeId, 2);
        stack.pop();
        stackIndex.delete(top.nodeId);
        frames.pop();
        continue;
      }

      const dep = outgoing[top.edgeIdx]!;
      top.edgeIdx += 1;
      const next = dep.consumerId;
      const nextColor = color.get(next) ?? 0;

      if (nextColor === 1) {
        const startIdx = stackIndex.get(next);
        if (startIdx !== undefined) {
          cycles.push([...stack.slice(startIdx), next]);
        }
      } else if (nextColor === 0) {
        color.set(next, 1);
        stackIndex.set(next, stack.length);
        stack.push(next);
        frames.push({ nodeId: next, edgeIdx: 0 });
      }
    }
  }

  const warnings = cycles.map((cycle) => `Dependency cycle detected: ${cycle.join(" -> ")}.`);
  return {
    hasCycles: cycles.length > 0,
    cycles,
    warnings,
  };
}

export function buildGraphDTO(
  graph: GraphBuildResult,
  sourceServiceId: string,
  traversal: TraversalResult,
  impactByService: Map<string, GraphNodeDTO["impact"]>,
): GraphDTO {
  const nodes: GraphNodeDTO[] = [...graph.nodes.values()]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((svc) => {
      const depth = traversal.depths.get(svc.id) ?? null;
      const path = traversal.paths.get(svc.id) ?? [];
      let impact: GraphNodeDTO["impact"] = "UNAFFECTED";
      if (svc.id === sourceServiceId) {
        impact = "SOURCE";
      } else {
        impact = impactByService.get(svc.id) ?? "UNAFFECTED";
      }
      return {
        id: svc.id,
        label: svc.name,
        type: "SERVICE",
        depth,
        impact,
        path,
      };
    });

  // Impact flows provider -> consumer
  const edges = [...graph.edgesById.values()]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((dep) => ({
      id: dep.id,
      source: dep.providerId,
      target: dep.consumerId,
      type: "IMPACTS" as const,
      evidenceIds: [...new Set(dep.evidenceIds)].sort((a, b) => a.localeCompare(b)),
    }));

  return { nodes, edges };
}
