import { Component, useEffect, useId, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { Client, Host, Result } from "./api";
import { issueKeyPattern } from "./api";
import { useReviewController } from "./reviewController";
import { ProposalEditor } from "./proposal";
import { Overview, RiskSummary } from "./Overview";
import { ImpactMap } from "./graph";
import { EvidencePanel, ImpactMapRelatedWork } from "./EvidencePanel";
import { SimulationPanel } from "./SimulationPanel";
import { MitigationPanel } from "./MitigationPanel";

export class PanelBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  override render() {
    return this.state.failed ? <div role="alert" className="notice">This section could not be displayed. <button onClick={() => this.setState({ failed: false })}>Retry rendering</button></div>
      : this.props.children;
  }
}
export function Status({ phase, busy, retry }: {
  phase: { pending?: boolean; error?: Extract<Result<never>, { ok: false }>["error"] } | undefined;
  busy: string; retry?: (() => void) | undefined;
}) {
  if (phase?.pending) return <p role="status">{busy}</p>;
  return phase?.error ? <div role="alert" className="notice">
    <p>{phase.error.message} {phase.error.requestId && <>Request reference · <code>{phase.error.requestId}</code></>}</p>
    {retry && phase.error.retryable && <button onClick={retry}>Retry</button>}
  </div> : null;
}
export function App({ client, host }: { client: Client; host: Host }) {
  const [context, setContext] = useState<{ key?: string; error?: boolean }>({});
  const reader = useRef<() => void>(() => undefined);
  useEffect(() => {
    let live = true;
    let generation = 0;
    async function read() {
      const request = ++generation;
      try {
        const key = await host.issue();
        if (live && generation === request) setContext(key && issueKeyPattern.test(key) ? { key } : { error: true });
      } catch {
        if (live && generation === request) setContext({ error: true });
      }
    }
    reader.current = () => { void read(); };
    reader.current();
    const refresh = () => { void read(); };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => { live = false; window.removeEventListener("focus", refresh); document.removeEventListener("visibilitychange", refresh); };
  }, [host]);
  return <main className="panel">
    {host.mockNotice && <aside className="mock-banner">{host.mockNotice}</aside>}
    {context.key ? <IssuePanel key={context.key} client={client} host={host} issueKey={context.key} /> :
      context.error ? <section role="alert" className="card"><h1>BlastRadius</h1>
        <p>Open BlastRadius from a Jira issue. For local development use the mock command in the frontend handoff.</p>
        <button onClick={() => { setContext({}); reader.current(); }}>Retry issue context</button></section>
        : <section className="card" role="status"><h1>BlastRadius</h1><p>Loading issue context…</p></section>}
  </main>;
}

const tabs = ["Overview", "Impact map", "Evidence", "Simulate", "Mitigation"] as const;
type Tab = (typeof tabs)[number];

function ProjectConfiguration({ save, reload }: {
  save: (config: unknown) => Promise<Result<{ projectKey: string }>>; reload: () => void;
}) {
  const [source, setSource] = useState("");
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  return <details className="card"><summary>Project configuration</summary>
    <form onSubmit={async event => {
      event.preventDefault();
      let config: unknown;
      try { config = JSON.parse(source); }
      catch { setMessage("Enter valid project configuration JSON."); return; }
      setSaving(true);
      setMessage("");
      try {
        const result = await save(config);
        if (!result.ok) { setMessage(result.error.message); return; }
        setSource("");
        setMessage(`Saved configuration for ${result.data.projectKey}.`);
        reload();
      } catch { setMessage("Project configuration could not be saved."); }
      finally { setSaving(false); }
    }}>
      <label>Project configuration JSON <textarea rows={8} value={source} required maxLength={200_000}
        onChange={event => setSource(event.target.value)} disabled={saving} /></label>
      <p>Saving replaces the configuration for this Jira project.</p>
      <button disabled={saving || !source.trim()}>{saving ? "Saving…" : "Save project configuration"}</button>
      <p role="status">{message}</p>
    </form>
  </details>;
}

function IssuePanel({ client, host, issueKey }: { client: Client; host: Host; issueKey: string }) {
  const controller = useReviewController(client, issueKey);
  const { state, draft, current } = controller;
  const { context, review, phases } = state;
  const [tab, setTab] = useState<Tab>("Overview");
  const [radiusStatus, setRadiusStatus] = useState("");
  const radiusBusy = useRef(false);
  const tabId = useId();
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const selected = review?.findings.find(item => item.id === state.selected);
  const writing = !!phases.creation?.pending;
  const changeTab = (next: Tab) => {
    setTab(next);
    tabRefs.current[tabs.indexOf(next)]?.focus();
  };
  async function radius(findingId?: string) {
    if (radiusBusy.current || !state.context || (findingId && !controller.saved)) return;
    radiusBusy.current = true;
    setRadiusStatus("Opening Radius…");
    try {
      const result = await host.radius(issueKey, controller.saved, findingId);
      setRadiusStatus(result === "opened" ? "Opened Radius in Jira." : host.mock ? "Native Radius is unavailable in local mock mode." : "Radius is unavailable. Try again in Jira.");
    } catch { setRadiusStatus("Radius is unavailable. Try again in Jira."); }
    finally { radiusBusy.current = false; }
  }
  const accessError = Object.values(phases).find(phase => phase?.error?.code === "RESOURCE_UNAVAILABLE");
  const saveConfiguration = client.saveProjectConfiguration;
  return <>
    <header className="panel-header">
      <div className="row"><span className="brand-mark" aria-hidden="true">◎</span><h1>BlastRadius</h1><span className="badge">{issueKey}</span></div>
      {context && <button onClick={() => void radius()} disabled={radiusStatus === "Opening Radius…"}>Ask Radius</button>}
    </header>
    <p role="status" className={radiusStatus ? "muted" : "sr-only"}>{radiusStatus}</p>
    {context?.title && <h2 className="issue-title">{context.title}</h2>}
    {context?.canConfigure && saveConfiguration && <ProjectConfiguration
      save={config => saveConfiguration(issueKey, config)} reload={controller.load} />}
    <Status phase={phases.context} busy="Loading issue context…" retry={controller.load} />
    {!context && accessError !== phases.context && <Status phase={accessError} busy="" retry={controller.load} />}
    <Status phase={phases.latest} busy="Loading saved review…" retry={context ? controller.latest : undefined} />
    {context && state.source && state.rows && <ProposalEditor source={state.source} rows={state.rows} change={controller.edit}
      editable={!!context.canEdit} disabled={!!phases.analysis?.pending || writing} />}
    {context && !state.source && !phases.latest?.pending && !phases.latest?.error &&
      <section className="card"><h2>Proposal required</h2><p>Attach an authorized baseline and candidate to this issue before running impact analysis.</p></section>}
    {state.source && <div className="row review-actions">
      <button className="primary" disabled={!draft.proposal || writing || !!phases.analysis?.pending || !!phases.latest?.pending} onClick={controller.analyze}>
        {phases.analysis?.pending ? "Analyzing…" : "Analyze impact"}</button>
      {!draft.proposal && <span className="muted">{draft.error}</span>}
      {review && <span className="muted">{review.generatedAt ? new Date(review.generatedAt).toLocaleString() : "Review time unavailable"}
        {review.revision && " · Revision " + review.revision}{!review.analysisId && " · Not saved"}</span>}
    </div>}
    <Status phase={phases.analysis} busy="Evaluating declared contracts…" />
    {review && !current && <p role="status" className="notice">{state.stale ? "Source data changed. Re-run impact analysis." :
      phases.analysis?.pending ? "Showing the previous review while analysis runs." : "The draft changed. Run impact analysis to use this proposal."}</p>}
    {review && <>
      <RiskSummary review={review} openEvidence={() => changeTab("Evidence")} />
      <div role="tablist" aria-label="Review sections" className="tabs">
        {tabs.map((label, index) => <button role="tab" id={tabId + "-" + index} aria-controls={tabId + "-panel-" + index}
          aria-selected={tab === label} tabIndex={tab === label ? 0 : -1} key={label}
          ref={element => { tabRefs.current[index] = element; }}
          onClick={() => changeTab(label)}
          onKeyDown={event => {
            const offset = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
            const next = offset ? (tabs.length + index + offset) % tabs.length : event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : -1;
            if (next >= 0) { event.preventDefault(); changeTab(tabs[next]!); }
          }}>{label}</button>)}
      </div>
      {tabs.map((label, index) => <section key={label} role="tabpanel" hidden={tab !== label} tabIndex={0}
        id={tabId + "-panel-" + index} aria-labelledby={tabId + "-" + index}>
        {label === "Overview" && <Overview review={review} selected={selected} choose={controller.select}
          path={() => changeTab("Impact map")} sources={() => changeTab("Evidence")}
          radius={controller.saved && selected ? () => void radius(selected.id) : undefined} />}
        {label === "Impact map" && <PanelBoundary><div className="stack">
          <ImpactMap review={review} finding={selected} choose={controller.select}
            showEvidence={() => changeTab("Evidence")} />
          <ImpactMapRelatedWork review={review} host={host} />
        </div></PanelBoundary>}
        {label === "Evidence" && <EvidencePanel review={review} finding={selected} controller={controller} host={host} />}
        {label === "Simulate" && <SimulationPanel controller={controller} mitigate={() => {
          controller.useAlternative(true);
          changeTab("Mitigation");
        }} />}
        {label === "Mitigation" && <MitigationPanel controller={controller} host={host} />}
      </section>)}
    </>}
  </>;
}
