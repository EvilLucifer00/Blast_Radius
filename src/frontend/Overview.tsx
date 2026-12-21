import { useId, useState } from "react";
import type { Coverage } from "../shared/models";
import type { Finding, Review } from "./api";

const priorities = new Map(["CRITICAL", "HIGH", "MEDIUM", "LOW", "INFO"].map((severity, index) => [severity, index]));
export const confirmedBreak = (finding: Finding) => finding.confidence === "CONFIRMED" &&
  finding.type === "CONTRACT_FIELD" && Boolean(finding.consumerId);

export function CoverageNotice({ coverage, truncated }: { coverage: Coverage; truncated?: boolean | undefined }) {
  if (coverage.complete && !truncated && !coverage.warnings.length && !coverage.missingSources.length) return null;
  return <aside className="notice" aria-label="Evidence coverage">
    <strong>{coverage.complete ? "Coverage notes" : "Partial evidence coverage"}</strong>
    {truncated && <p>The resolver returned a truncated result.</p>}
    {coverage.missingSources.length > 0 && <p>Missing sources · {coverage.missingSources.join(", ")}</p>}
    {coverage.warnings.map((warning, index) => <p key={index}>{warning}</p>)}
  </aside>;
}
export function RiskSummary({ review, openEvidence }: { review: Review; openEvidence: () => void }) {
  const consumers = new Set(review.findings.filter(confirmedBreak).map(finding => finding.consumerId));
  return <section className="card summary" aria-label="Analysis summary">
    <div className="metrics">
      <div><span>Risk score</span><strong>{review.risk.score === null ? "Not evaluated" : <> {review.risk.score}<small> / 100</small></>}</strong>
        <span>{review.risk.level} · Heuristic score</span></div>
      <div><span>Confirmed consumers</span><strong>{consumers.size}</strong>
        <span>{review.findings.filter(item => item.confidence === "CONFIRMED").length} confirmed findings</span></div>
      <div><span>Evidence coverage</span><strong>{review.coverage.complete ? "Complete" : "Partial"}</strong>
        <button className="text-button" onClick={openEvidence}>Review sources</button></div>
    </div>
    <p className="recommendation"><strong>Recommendation</strong>{review.recommendation}</p>
    <CoverageNotice coverage={review.coverage} truncated={review.truncated} />
  </section>;
}
export function FindingBadges({ finding }: { finding: Finding }) {
  return <div className="row">
    <span className="badge" data-tone={["HIGH", "CRITICAL"].includes(finding.severity) ? "danger" : finding.severity === "MEDIUM" ? "warn" : undefined}>{finding.severity}</span>
    <span className="badge">{finding.confidence === "CONFIRMED" ? "Confirmed" : finding.confidence === "INFERRED" ? "Inferred" : "Confidence · " + finding.confidence}</span>
  </div>;
}
export function FindingDetail({ finding }: { finding: Finding }) {
  return <>
    <FindingBadges finding={finding} />
    <h3>{finding.title}</h3>
    <p>{[finding.serviceId, finding.consumerId, finding.field].filter(Boolean).join(" · ")}</p>
    {finding.description && <p>{finding.description}</p>}
    <p><strong>Recommended action</strong> {finding.recommendation}</p>
  </>;
}

export function Overview({ review, selected, choose, path, sources, radius }: {
  review: Review; selected: Finding | undefined; choose: (id: string) => void; path: () => void;
  sources: () => void; radius?: (() => void) | undefined;
}) {
  const id = useId();
  const [search, setSearch] = useState("");
  const [severity, setSeverity] = useState("");
  const [confidence, setConfidence] = useState("");
  const [type, setType] = useState("");
  const visible = review.findings.filter(finding => (!severity || finding.severity === severity) &&
    (!confidence || finding.confidence === confidence) && (!type || finding.type === type) &&
    [finding.title, finding.serviceId, finding.consumerId, finding.field].some(value => value?.toLowerCase().includes(search.trim().toLowerCase())))
    .sort((a, b) => (priorities.get(a.severity) ?? priorities.size) - (priorities.get(b.severity) ?? priorities.size) || a.id.localeCompare(b.id));
  const confirmed = visible.filter(finding => finding.confidence === "CONFIRMED");
  const potential = visible.filter(finding => finding.confidence !== "CONFIRMED");
  const factors = Object.entries(review.risk.breakdown);
  return <div className="stack">
    <p>{review.summary}</p>
    <details className="card">
      <summary>Risk factors</summary>
      {factors.length ? <dl className="factors">{factors.map(([factor, value]) => <div key={factor}><dt>{factor}</dt><dd>{value ?? "Unavailable"}</dd></div>)}</dl>
        : <p>Factor contributions were not provided.</p>}
      {review.risk.evaluatedWeight !== undefined && <p>Evaluated weight · {review.risk.evaluatedWeight}</p>}
    </details>
    <div className="inspector">
      <section className="card stack" aria-labelledby={id}>
        <h2 id={id}>Findings</h2>
        <div className="filters">
          <label>Search<input value={search} onChange={event => setSearch(event.target.value)} placeholder="Service, field or finding" /></label>
          {([
            ["Severity", severity, setSeverity, [...new Set(review.findings.map(finding => finding.severity))]],
            ["Confidence", confidence, setConfidence, [...new Set(review.findings.map(finding => finding.confidence))]],
            ["Type", type, setType, [...new Set(review.findings.map(finding => finding.type))]],
          ] as const).map(([label, value, setter, options]) => <label key={label}>{label}<select value={value} onChange={event => setter(event.target.value)}>
            <option value="">All</option>{options.map(option => <option key={option}>{option}</option>)}
          </select></label>)}
        </div>
        {!review.findings.length ? <p>No findings in evaluated evidence. Review source coverage before deciding.</p> :
          !visible.length && <><p>No findings match the filters.</p><button onClick={() => { setSearch(""); setSeverity(""); setConfidence(""); setType(""); }}>Reset filters</button></>}
        {[[confirmed, "Confirmed findings"], [potential, "Potential impact and context"]].map(entry => {
          const [findings, heading] = entry as [Finding[], string];
          return findings.length > 0 && <div key={heading}>
            <h3>{heading} <small>({findings.length})</small></h3>
            <ul className="items">{findings.map(finding => <li key={finding.id}><button className="finding-button"
              aria-pressed={selected?.id === finding.id} onClick={() => choose(finding.id)}>
              <span>{finding.title}</span><span className="muted">{finding.severity}</span>
            </button></li>)}</ul>
          </div>;
        })}
      </section>
      {selected && <section className="card stack" aria-label="Selected finding">
        <FindingDetail finding={selected} />
        <p className="muted">{selected.evidenceIds.length ? "Evidence references · " + selected.evidenceIds.join(", ") : "No source references were supplied."}</p>
        <div className="row"><button onClick={path}>View path</button><button onClick={sources}>View evidence</button>
          {radius && <button onClick={radius}>Ask Radius about finding</button>}</div>
      </section>}
    </div>
  </div>;
}
