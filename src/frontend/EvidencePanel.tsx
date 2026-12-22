import { useState } from "react";
import type { Evidence, Finding, Host, Review } from "./api";
import { sourceTarget } from "./api";
import { CoverageNotice, FindingDetail } from "./Overview";
import type { Controller } from "./reviewController";

const groups: { title: string; sources: Evidence["source"][] }[] = [
  { title: "Contract requirements", sources: ["CONTRACT"] },
  { title: "Related work", sources: ["JIRA", "TEAMWORK_GRAPH"] },
  { title: "Decision records", sources: ["CONFLUENCE"] },
  { title: "Tests and incidents", sources: ["TEST", "INCIDENT"] },
  { title: "Code references", sources: ["BITBUCKET"] },
];
export function SourceLink({ source, host }: { source: Evidence; host: Host }) {
  const [error, setError] = useState(false);
  const target = sourceTarget(source);
  if (!source.ref && !target) return null;
  const label = source.ref ?? "Open source";
  return <div>
    {target && !host.mock ? <button className="text-button" onClick={() => {
      setError(false);
      void host.navigate(target).catch(() => setError(true));
    }}>{label}</button> : <span>{label}{target && host.mock && " · Synthetic reference"}</span>}
    {error && <p role="alert">The source could not be opened.</p>}
  </div>;
}
function DecisionGuard({ source }: { source: Evidence }) {
  if (!source.evaluation && !source.explanation) return <p>Decision evaluation and version history unavailable.</p>;
  return <aside className="stack">
    <strong>Decision evaluation · {source.evaluation ?? "UNKNOWN"}</strong>
    {source.explanation && <p>{source.explanation}</p>}
    <p className="muted">History · {source.freshness ?? (source.evaluation === "UNKNOWN" ? "Unknown" : "Not provided")}</p>
  </aside>;
}
function EvidenceCard({ source, host }: { source: Evidence; host: Host }) {
  return <article className="card stack">
    <div className="row"><span className="badge">{source.source.replaceAll("_", " ")}</span><h3>{source.title}</h3></div>
    <SourceLink source={source} host={host} />
    <p className="muted">Version · {source.version ?? "Not provided"} · Retrieved {source.retrievedAt ?? "Not provided"}</p>
    {source.excerpt && <details><summary>Source excerpt</summary><p className="excerpt">{source.excerpt}</p></details>}
    {source.source === "CONFLUENCE" && <DecisionGuard source={source} />}
    {source.source === "TEST" && <p>Fixture coverage · {source.freshness ?? "Freshness not provided"}</p>}
  </article>;
}
export function ImpactMapRelatedWork({ review, host }: { review: Review; host: Host }) {
  const sources = review.evidence.filter(
    source => source.source === "TEAMWORK_GRAPH" || (source.source === "JIRA" && source.id.startsWith("jira-link:")),
  );
  const graphUnavailable = review.coverage.missingSources.includes("TEAMWORK_GRAPH");
  if (!sources.length && !graphUnavailable) return null;
  return <section className="stack" aria-label="Related Jira work">
    <h2>Related Jira work</h2>
    {graphUnavailable && <p className="notice">Teamwork Graph coverage is incomplete.</p>}
    {sources.length > 0 && <p>Jira relationships provide context for the change. Risk findings use contract evidence.</p>}
    {sources.map(source => <EvidenceCard key={source.id} source={source} host={host} />)}
  </section>;
}
export function EvidencePanel({ review, finding, controller, host }: {
  review: Review; finding: Finding | undefined; controller: Controller; host: Host;
}) {
  const detail = finding ? controller.state.evidence[finding.id] : undefined;
  const phase = controller.state.phases.evidence;
  const sources = [...new Map([...review.evidence, ...detail?.sources ?? []].map(source => [source.id, source])).values()];
  const missing = finding?.evidenceIds.filter(id => !sources.some(source => source.id === id)) ?? [];
  return <div className="stack">
    <CoverageNotice coverage={review.coverage} truncated={review.truncated} />
    {review.sourceRevisions.length > 0 && <details className="card"><summary>Evaluated source versions</summary><ul>
      {review.sourceRevisions.map((revision, index) => <li key={index}>{revision.sourceId} · {revision.version}</li>)}</ul></details>}
    {finding && <section className="card stack" aria-label="Evidence for selected finding">
      <FindingDetail finding={finding} />
      {missing.length > 0 && <p className="notice">{missing.length} source references are unavailable or restricted.</p>}
      {sources.filter(source => finding.evidenceIds.includes(source.id)).map(source => <p key={source.id}>{source.title} · {source.ref ?? source.id}</p>)}
      {detail?.expected && <p>Expected · {detail.expected}</p>}{detail?.proposed && <p>Proposed · {detail.proposed}</p>}
      {detail && <CoverageNotice coverage={detail.coverage} />}
      {controller.saved && !detail && <button disabled={!!phase?.pending} onClick={() => controller.hydrate(finding.id)}>
        {phase?.pending ? "Loading finding evidence…" : phase?.error ? "Retry finding evidence" : "Load finding evidence"}</button>}
      {phase?.error && <p role="alert">{phase.error.message}{phase.error.requestId && " · " + phase.error.requestId}</p>}
    </section>}
    {groups.map(group => {
      const entries = sources.filter(source => group.sources.includes(source.source));
      return entries.length > 0 && <section key={group.title} className="stack"><h2>{group.title}</h2>
        {entries.map(source => <EvidenceCard source={source} key={source.id} host={host} />)}</section>;
    })}
    {!sources.length && <p className="card">No evidence records were returned for this review.</p>}
  </div>;
}
