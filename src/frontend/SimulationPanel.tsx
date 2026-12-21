import { scenarios } from "./api";
import type { Finding } from "./api";
import type { Risk, Scenario } from "../shared/models";
import type { Controller } from "./reviewController";
import { ContractDiff } from "./proposal";
import { CoverageNotice, FindingBadges } from "./Overview";

export const scenarioLabels: Record<Scenario, string> = {
  RESTORE_REMOVED_FIELDS: "Restore removed fields",
  RESTORE_ORIGINAL_TYPES: "Restore original types",
  RESTORE_BASELINE: "Restore baseline",
};
const scope: Record<Scenario, string> = {
  RESTORE_REMOVED_FIELDS: "Restore missing baseline response fields and keep newly added fields.",
  RESTORE_ORIGINAL_TYPES: "Restore the original type of response fields still present. Other field metadata and removals stay as proposed.",
  RESTORE_BASELINE: "Evaluate the original baseline contract.",
};
function riskLabel(value: Risk) {
  return value.score === null ? "Not evaluated · " + value.level : value.score + "/100 · " + value.level;
}
export function SimulationPanel({ controller, mitigate }: { controller: Controller; mitigate: () => void }) {
  const { state, saved } = controller;
  const result = state.simulation;
  const pending = !!state.phases.simulation?.pending;
  const writing = !!state.phases.creation?.pending;
  const error = state.phases.simulation?.error;
  const reduction = result?.riskReduction;
  const comparable = result?.comparableCoverage && result.before.risk.score !== null && result.after.risk.score !== null;
  const deltaGroups: { label: string; items: readonly Finding[]; tone?: string }[] = result ? [
    { label: "Resolved", items: result.resolved, tone: "good" },
    { label: "Remaining", items: result.remaining },
    { label: "Introduced", items: result.introduced, tone: "warn" },
  ] : [];
  return <div className="stack">
    <section className="card stack">
      <h2>Evaluate an alternative</h2>
      <p>Hypothetical — no source code or Jira issues changed.</p>
      <label>Scenario <select value={state.scenario} disabled={!saved || writing} onChange={event => {
        const scenario = scenarios.find(value => value === event.target.value);
        if (scenario) controller.setScenario(scenario);
      }}>{scenarios.map(value => <option key={value} value={value}>{scenarioLabels[value]}</option>)}</select></label>
      <p>{scope[state.scenario]}</p>
      {!saved && <p className="muted">A current saved analysis is required.</p>}
      <div><button className="primary" disabled={!saved || pending || writing} onClick={controller.simulate}>
        {pending ? "Evaluating alternative…" : "Run simulation"}</button></div>
      {pending && <p role="status">Evaluating alternative…</p>}
      {error && <p role="alert" className="notice">{error.message}{error.requestId && " · " + error.requestId}</p>}
    </section>
    {result && <div className="stack">
      <div className="comparison-grid">
        <section className="card stack"><h2>Original proposal</h2><strong>{riskLabel(result.before.risk)}</strong>
          <p>{result.before.coverage.complete ? "Complete coverage" : "Partial coverage"}</p><CoverageNotice coverage={result.before.coverage} /></section>
        <section className="card stack"><h2>{scenarioLabels[result.scenario]}</h2><strong>{riskLabel(result.after.risk)}</strong>
          <p>{result.after.coverage.complete ? "Complete coverage" : "Partial coverage"}</p><CoverageNotice coverage={result.after.coverage} /></section>
      </div>
      <p role="status">{!result.comparableCoverage ? "Risk reduction unavailable because coverage differs." :
        !comparable || reduction == null ? "Risk reduction unavailable." : reduction > 0 ? reduction + " points lower risk" :
          reduction < 0 ? Math.abs(reduction) + " points higher risk" : "Risk score unchanged."}</p>
      {!result.resolved.length && !result.introduced.length && <p>No findings changed in this simulation.</p>}
      {result.candidate && state.review ? <ContractDiff baseline={state.review.proposal.baseline} candidate={result.candidate} /> :
        <p>The resolver did not supply an alternative contract.</p>}
      {deltaGroups.map(group => <section className="card stack" key={group.label}>
        <h2>{group.label} <span data-tone={group.tone} className="badge">{group.items.length}</span></h2>
        {!group.items.length && <p className="muted">No findings</p>}
        {group.items.map(item => <article className="path-row" key={item.id}>
          <h3>{item.title}</h3><FindingBadges finding={item} /><p>{item.recommendation}</p>
        </article>)}
      </section>)}
      <div><button disabled={!saved || writing} onClick={mitigate}>Review mitigation for this alternative</button></div>
    </div>}
  </div>;
}
