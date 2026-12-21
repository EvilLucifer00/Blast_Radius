import { useEffect, useId, useRef, useState } from "react";
import type { Host, Preview } from "./api";
import { SourceLink } from "./EvidencePanel";
import { CoverageNotice } from "./Overview";
import { scenarioLabels } from "./SimulationPanel";
import type { Controller } from "./reviewController";

function ConfirmTasks({ tasks, candidate, mock, confirm, trigger, close }: {
  tasks: Preview["tasks"]; candidate: string; mock: boolean; confirm: (idempotencyKey: string) => boolean;
  trigger: HTMLButtonElement | null; close: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  const operation = useRef<string | undefined>(undefined);
  const [error, setError] = useState("");
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => { dialog?.close(); trigger?.focus(); };
  }, [trigger]);
  return <dialog ref={ref} aria-labelledby={id} className="confirm" onClose={close}>
    <div className="stack">
      <h2 id={id}>Confirm {tasks.length} Jira {tasks.length === 1 ? "task" : "tasks"}</h2>
      <p>{candidate}</p>
      <p>{mock ? "This confirmation records a simulated result in this local session." :
        "Confirming permanently creates the selected tasks in Jira."}</p>
      <ul>{tasks.map(task => <li key={task.id}>{task.title} · {task.destination}</li>)}</ul>
      {error && <p role="alert">{error}</p>}
      <div className="row">
        <form method="dialog"><button autoFocus>Cancel</button></form>
        <button className="primary" onClick={() => {
          if (operation.current) return;
          if (typeof crypto.randomUUID !== "function") { setError("A secure browser context is required for approval."); return; }
          operation.current = crypto.randomUUID();
          if (confirm(operation.current)) ref.current?.close();
          else setError("This preview is unavailable. Close the dialog and check the review.");
        }}>Create {tasks.length} {tasks.length === 1 ? "task" : "tasks"}</button>
      </div>
    </div>
  </dialog>;
}

function PreviewTasks({ batch, controller, host, prepareButton }: {
  batch: Preview; controller: Controller; host: Host; prepareButton: HTMLButtonElement | null;
}) {
  const [selection, setSelection] = useState<string[]>([]);
  const [dialog, setDialog] = useState(false);
  const [expired, setExpired] = useState(() => !!batch.expiresAt && !(Date.parse(batch.expiresAt) > Date.now()));
  const trigger = useRef<HTMLButtonElement>(null);
  const expiresAt = batch.expiresAt;
  useEffect(() => {
    if (!expiresAt || expired) return;
    const duration = Date.parse(expiresAt) - Date.now();
    const timer = window.setTimeout(() => setExpired(true), Math.max(0, Math.min(duration, 2147483647)));
    return () => window.clearTimeout(timer);
  }, [expiresAt, expired]);
  const { state, saved } = controller;
  const tasks = batch.tasks.filter(task => task.id && selection.includes(task.id));
  const writable = !!saved && !!state.context?.canCreate && batch.eligible && !!batch.previewId && !expired && !state.writeAttempted;
  const candidate = batch.candidate.scenario ? scenarioLabels[batch.candidate.scenario] : "Original proposal";
  return <section className="card stack">
    <h2>Task preview</h2>
    {expiresAt && <p className="muted">Expires · {expiresAt}</p>}
    {!writable && <p className="notice">{expired ? "The preview expired. Run impact analysis before preparing a new approval." :
      state.writeAttempted ? "This review already has a creation attempt. Check its outcome before creating additional tasks." :
        "Creation requires a current preview token and server authorization."}</p>}
    {writable && batch.tasks.length > 0 && <div><button onClick={() => {
      const ids = batch.tasks.flatMap(task => task.id ? [task.id] : []);
      setSelection(selection.length === ids.length ? [] : ids);
    }}>{selection.length === batch.tasks.length ? "Clear selection" : "Select all tasks"}</button></div>}
    {!batch.tasks.length && <p>No follow-up tasks were returned.</p>}
    <ul className="items">{batch.tasks.map((task, index) => <li key={task.id ?? index} className="path-row">
      <label className="task-choice">
        {task.id && writable && <input type="checkbox" checked={selection.includes(task.id)} onChange={event => {
          const id = task.id;
          if (id) setSelection(current => event.target.checked ? [...current, id] : current.filter(item => item !== id));
        }} />}
        <strong>{task.title}</strong>
      </label>
      <p>{task.destination}{task.owner && " · " + task.owner}</p>
      {task.description && <p>{task.description}</p>}
      {task.findingIds.length > 0 && <p className="muted">Findings · {task.findingIds.join(", ")}</p>}
    </li>)}</ul>
    <div><button ref={trigger} className="primary" disabled={!writable || tasks.length === 0}
      onClick={() => setDialog(true)}>Review &amp; create {tasks.length} Jira {tasks.length === 1 ? "task" : "tasks"}</button></div>
    {dialog && writable && <ConfirmTasks tasks={tasks} candidate={candidate} mock={host.mock} trigger={trigger.current} close={() => setDialog(false)}
      confirm={idempotencyKey => {
        if (!batch.previewId || (expiresAt && !(Date.parse(expiresAt) > Date.now()))) return false;
        controller.create({ previewId: batch.previewId, selectedTaskIds: tasks.flatMap(task => task.id ? [task.id] : []), idempotencyKey });
        setDialog(false);
        window.requestAnimationFrame(() => prepareButton?.focus());
        return true;
      }} />}
  </section>;
}
export function MitigationPanel({ controller, host }: { controller: Controller; host: Host }) {
  const { state, saved } = controller;
  const prepare = useRef<HTMLButtonElement>(null);
  const writing = !!state.phases.creation?.pending;
  const result = state.creation;
  return <div className="stack">
    <section className="card stack"><h2>Mitigation candidate</h2>
      <label>Review version <select value={state.alternative ? "alternative" : "original"} disabled={writing || !saved}
        onChange={event => controller.useAlternative(event.target.value === "alternative")}>
        <option value="original">Original proposal</option>
        {state.simulation && <option value="alternative">{scenarioLabels[state.simulation.scenario]}</option>}
      </select></label>
      <p className="muted">Analysis · {saved ?? "Current saved review required"}{state.review?.revision && " · Revision " + state.review.revision}</p>
      {state.review && <CoverageNotice coverage={state.alternative && state.simulation ? state.simulation.after.coverage : state.review.coverage} />}
      <div><button ref={prepare} disabled={!saved || writing || !!state.phases.preview?.pending || state.writeAttempted || !!state.preview?.expiresAt}
        className="primary" onClick={controller.prepare}>{state.phases.preview?.pending ? "Preparing preview…" : "Prepare mitigation tasks"}</button></div>
      {state.phases.preview?.pending && <p role="status">Preparing mitigation preview…</p>}
      {state.phases.preview?.error && <p role="alert" className="notice">{state.phases.preview.error.message}</p>}
    </section>
    {state.preview && <PreviewTasks key={state.preview.previewId ?? "read-only"} batch={state.preview} controller={controller} host={host} prepareButton={prepare.current} />}
    {writing && <p role="status">Confirming selected tasks…</p>}
    {state.phases.creation?.error && <p role="alert" className="notice">
      {state.phases.creation.error.code === "STALE_ANALYSIS" ? state.phases.creation.error.message :
        "Creation outcome unknown. Check existing tasks before attempting another write."}
      {state.phases.creation.error.requestId && " · " + state.phases.creation.error.requestId}
    </p>}
    {result && <section className="card stack" aria-label="Task creation results">
      <h2>{host.mock ? "Simulated task results" : "Task creation results"}</h2>
      <p role="status">{result.created.length} created · {result.failed.length} failed · {result.unknown.length} unknown</p>
      {result.created.map(task => <SourceLink key={task.taskId} host={host}
        source={{ id: task.taskId, source: "JIRA", title: task.issueKey, ref: task.issueKey }} />)}
      {result.failed.map(task => <p key={task.taskId}>Failed · {task.taskId} · {task.message}</p>)}
      {result.unknown.map(task => <p key={task.taskId}>Unknown · {task.taskId} · {task.message}</p>)}
      {result.unknown.length > 0 && <p className="notice">Check existing tasks before attempting another write.</p>}
    </section>}
  </div>;
}
