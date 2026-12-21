import type { Observation } from "../shared/api";
import type { AnalysisResult, Coverage, EvidenceReference, EvidenceResult, Finding } from "../shared/models";
import { ActionError } from "./types";

const budget = 24 * 1024;
const evidenceGap = "Some findings lack current visible supporting evidence.";

export function mergeCoverage(...sources: Coverage[]): Coverage {
  const missingSources = [...new Set(sources.flatMap(source => source.missingSources))];
  return {
    complete: sources.every(source => source.complete) && !missingSources.length,
    missingSources,
    warnings: [...new Set(sources.flatMap(source => source.warnings))],
  };
}

export function graphCoverage(graph: { complete: boolean; warnings: readonly string[] }): Coverage {
  return { complete: graph.complete, missingSources: graph.complete ? [] : ["TEAMWORK_GRAPH"], warnings: graph.warnings };
}

export function bounded<T>(
  coverage: Coverage,
  build: (limit: number, clip: (value: string) => string) => { data: T; truncated: boolean },
  maxRows: number,
  minRows = 0,
): Observation<T> {
  function render(limit: number, textLimit: number): Observation<T> {
    let shortened = false;
    const { data, truncated } = build(limit, (value) => {
      if (value.length <= textLimit) return value;
      shortened = true;
      return value.slice(0, textLimit - 1) + "…";
    });
    return { status: coverage.complete ? "OK" : "PARTIAL", data, coverage, truncated: truncated || shortened || limit < maxRows };
  }

  let response = render(maxRows, 1_000);
  const size = () => Buffer.byteLength(JSON.stringify(response), "utf8");
  for (let limit = maxRows - 1; limit >= minRows && size() > budget; limit--) {
    response = render(limit, 1_000);
  }
  for (const textLength of [400, 160, 80]) {
    if (size() <= budget) break;
    response = render(minRows, textLength);
  }
  return response;
}

const severity = { critical: 0, high: 1, medium: 2, low: 3 };
function priority(finding: Finding) {
  if (/contract|schema|field/i.test(finding.type)) return 0;
  if (/policy|decision/i.test(finding.type)) return 1;
  if (/test/i.test(finding.type)) return 2;
  return 3;
}

export function rank(findings: readonly Finding[]) {
  const seen = new Set<string>();
  return [...findings].sort((a, b) =>
    severity[a.severity] - severity[b.severity] || priority(a) - priority(b) || a.id.localeCompare(b.id),
  ).filter(finding => {
    const key = JSON.stringify([finding.consumerId ?? finding.serviceId, finding.fingerprint]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function findingCoverage(findings: readonly Finding[], evidence: readonly EvidenceReference[]): Coverage {
  // A graph-only relationship cannot establish a contract break.
  const available = new Set(evidence.filter(source => source.source !== "TEAMWORK_GRAPH").map(source => source.id));
  const gap = findings.some(finding => !finding.evidenceIds.some(id => available.has(id)));
  return { complete: !gap, missingSources: [], warnings: gap ? [evidenceGap] : [] };
}

export function findingView(
  finding: Finding, evidence: readonly EvidenceReference[], clip: (value: string) => string,
) {
  const grounding = findingCoverage([finding], evidence).complete ? "HAS_VISIBLE_EVIDENCE" : "UNVERIFIED";
  const visibleIds = new Set(evidence.map(source => source.id));
  return {
    ...finding, grounding,
    evidenceIds: finding.evidenceIds.filter(id => visibleIds.has(id)),
    recommendation: grounding === "UNVERIFIED" ? "Review the supporting evidence." : clip(finding.recommendation),
  };
}

export function resultView(result: AnalysisResult, limit: number, clip: (value: string) => string) {
  const ranked = rank(result.findings);
  const visible = ranked.slice(0, limit);
  const sources = new Map(result.evidence.map(source => [source.id, source]));
  const evidence = new Map<string, EvidenceReference>();
  for (const finding of visible) {
    const citations = [...new Set(finding.evidenceIds)].flatMap(id => {
      const source = sources.get(id);
      return source ? [source] : [];
    }).sort((a, b) => Number(a.source === "TEAMWORK_GRAPH") - Number(b.source === "TEAMWORK_GRAPH"));
    for (const source of citations.slice(0, 3)) evidence.set(source.id, { ...source, title: clip(source.title) });
  }
  return {
    data: {
      ...result, summary: clip(result.summary), recommendation: clip(result.recommendation),
      findings: visible.map(finding => findingView(finding, result.evidence, clip)),
      evidence: [...evidence.values()], totalVisibleFindings: ranked.length,
    },
    truncated: visible.length < ranked.length || evidence.size < sources.size,
  };
}

export function evidenceView(result: EvidenceResult) {
  const sources = [...new Map(result.sources.map(source => [source.id, source])).values()];
  const accessible = new Set(sources.map(source => source.id));
  if (result.finding.evidenceIds.some(id => !accessible.has(id))) {
    throw new ActionError("RESOURCE_UNAVAILABLE");
  }
  const complete = findingCoverage([result.finding], sources).complete && result.coverage.complete;
  const coverage = mergeCoverage(result.coverage, {
    complete, missingSources: [], warnings: complete ? [] : [evidenceGap],
  });
  return bounded(coverage, (limit, clip) => ({
    data: {
      finding: findingView(result.finding, sources, clip),
      ...(complete && result.expected !== undefined ? { expected: clip(result.expected) } : {}),
      ...(complete && result.proposed !== undefined ? { proposed: clip(result.proposed) } : {}),
      sources: sources.slice(0, limit).map(source => ({ ...source, title: clip(source.title) })),
      coverage, totalVisibleSources: sources.length,
    },
    truncated: limit < sources.length,
  }), Math.min(3, sources.length), Math.min(1, sources.length));
}
