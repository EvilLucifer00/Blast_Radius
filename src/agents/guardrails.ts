import { isDeepStrictEqual } from "node:util";
import type { AnalysisResult, AuthorizedIssue, Comparison, EvidenceResult, Snapshot } from "../shared/models";
import { ActionError } from "./types";
import { checked, outputs } from "./validators";

export function currentSnapshot(snapshot: Snapshot, issue: AuthorizedIssue, analysisId?: string): Snapshot {
  checked(outputs.snapshot, snapshot);
  if (snapshot.issue.key !== issue.key || snapshot.issue.id !== issue.id || snapshot.proposal.issueKey !== issue.key ||
      (analysisId !== undefined && snapshot.analysisId !== analysisId)) {
    throw new ActionError("RESOURCE_UNAVAILABLE");
  }
  if (snapshot.freshness !== "CURRENT" || snapshot.issue.version !== issue.version) {
    throw new ActionError("STALE_ANALYSIS");
  }
  verifyResult(snapshot.result, snapshot);
  return snapshot;
}

function revisionIndex(snapshot: Snapshot) {
  const revisions = new Map(snapshot.sourceRevisions.map(version => [version.sourceId, version.version]));
  if (revisions.size !== snapshot.sourceRevisions.length) throw new ActionError("RESOURCE_UNAVAILABLE");
  return revisions;
}

function verifyResult(result: AnalysisResult, snapshot: Snapshot) {
  const revisions = revisionIndex(snapshot);
  const sources = new Map<string, typeof result.evidence[number]>();
  for (const source of result.evidence) {
    const prior = sources.get(source.id);
    if (revisions.get(source.sourceId) !== source.version || (prior && !isDeepStrictEqual(prior, source))) {
      throw new ActionError("RESOURCE_UNAVAILABLE");
    }
    sources.set(source.id, source);
  }
  if (new Set(result.findings.map(f => f.id)).size !== result.findings.length) {
    throw new ActionError("RESOURCE_UNAVAILABLE");
  }
}

export function verifiedEvidence(evidence: EvidenceResult, snapshot: Snapshot, findingId: string) {
  checked(outputs.evidence, evidence);
  const expected = snapshot.result.findings.find(finding => finding.id === findingId);
  if (!expected || !isDeepStrictEqual(expected, evidence.finding)) {
    throw new ActionError("RESOURCE_UNAVAILABLE");
  }
  const original = new Map(snapshot.result.evidence.map(source => [source.id, source]));
  for (const item of evidence.sources) {
    const prior = original.get(item.id);
    if (!expected.evidenceIds.includes(item.id) || !prior || prior.sourceId !== item.sourceId ||
        prior.source !== item.source || prior.version !== item.version) {
      throw new ActionError("RESOURCE_UNAVAILABLE");
    }
  }
  return evidence;
}

export function verifiedComparison(comparison: Comparison, snapshot: Snapshot) {
  checked(outputs.comparison, comparison);
  verifyResult(comparison.before, snapshot);
  verifyResult(comparison.after, snapshot);
  if (!isDeepStrictEqual(comparison.before, snapshot.result)) throw new ActionError("STALE_ANALYSIS");
  const before = new Map(comparison.before.findings.map(f => [f.id, f]));
  const after = new Map(comparison.after.findings.map(f => [f.id, f]));
  for (const [findings, expected] of [
    [comparison.resolved, before], [comparison.remaining, after], [comparison.introduced, after],
  ] as const) {
    if (findings.some(f => !isDeepStrictEqual(f, expected.get(f.id)))) {
      throw new ActionError("RESOURCE_UNAVAILABLE");
    }
  }
  return comparison;
}
