import { useEffect, useReducer, useRef } from "react";
import type { Proposal, Scenario } from "../shared/models";
import { failure } from "./api";
import type { Candidate, Client, Comparison, CreateInput, Creation, FindingEvidence, IssueContext, Preview, Result, Review } from "./api";
import { proposalRows, sameProposal, toProposal } from "./proposal";
import type { Draft } from "./proposal";

type ErrorInfo = Extract<Result<never>, { ok: false }>["error"];
type Operation = "context" | "latest" | "analysis" | "evidence" | "simulation" | "preview" | "creation";
type Phase = { pending?: boolean; error?: ErrorInfo };
interface State {
  context?: IssueContext | undefined; review?: Review | undefined; rows?: Draft | undefined; source?: Proposal | undefined;
  evidence: Record<string, FindingEvidence>; selected?: string | undefined;
  simulation?: Comparison | undefined; scenario: Scenario; alternative: boolean; preview?: Preview | undefined; creation?: Creation | undefined;
  phases: Partial<Record<Operation, Phase>>; stale: boolean; writeAttempted: boolean;
}
const initial: State = { evidence: {}, scenario: "RESTORE_REMOVED_FIELDS", alternative: false, phases: {}, stale: false, writeAttempted: false };
type Action = { patch: Partial<State> } | { op: Operation; phase: Phase; patch?: Partial<State> };
function reducer(state: State, action: Action): State {
  if ("op" in action) return { ...state, ...action.patch, phases: { ...(action.patch?.phases ?? state.phases), [action.op]: action.phase } };
  return { ...state, ...action.patch };
}
const descendants = ["evidence", "simulation", "preview", "creation"] as const;
function cleared(state: State, ops: readonly Operation[]) {
  return Object.fromEntries(Object.entries(state.phases).filter(([op]) => !ops.some(item => item === op)));
}
export function useReviewController(client: Client, issueKey: string) {
  const [state, dispatch] = useReducer(reducer, initial);
  const generation = useRef(0);
  const active = useRef(new Map<Operation, number>());
  const mounted = useRef(false);
  const writeAttempts = useRef(new Set<string>());
  const patch = (value: Partial<State>) => dispatch({ patch: value });
  const invalidate = (...operations: Operation[]) => operations.forEach(operation => active.current.delete(operation));

  async function run<T>(op: Operation, request: () => Promise<Result<T>>, apply: (data: T) => Partial<State>) {
    if (active.current.has(op)) return;
    const version = ++generation.current;
    active.current.set(op, version);
    dispatch({ op, phase: { pending: true } });
    let result: Result<T>;
    try { result = await request(); }
    catch { result = failure("INTERNAL_ERROR"); }
    if (!mounted.current || active.current.get(op) !== version) return;
    active.current.delete(op);
    if (result.ok) dispatch({ op, phase: {}, patch: apply(result.data) });
    else {
      let reset: Partial<State> = {};
      if (result.error.code === "RESOURCE_UNAVAILABLE") {
        active.current.clear();
        reset = { ...initial, context: undefined, review: undefined, source: undefined, rows: undefined, selected: undefined, simulation: undefined, preview: undefined, creation: undefined };
      } else if (result.error.code === "STALE_ANALYSIS") {
        invalidate(...descendants);
        reset = { stale: true, simulation: undefined, preview: undefined, evidence: {}, alternative: false, phases: cleared(state, descendants) };
      }
      dispatch({ op, phase: { error: result.error }, patch: reset });
    }
  }
  function load() {
    void run("context", () => client.getIssueContext(issueKey), context => ({ context,
      ...(context.proposal ? { source: context.proposal, rows: proposalRows(context.proposal.proposed) } : {}),
    }));
  }
  function latest() {
    void run("latest", () => client.getLatestAnalysis(issueKey), review => {
      const source = state.source ?? review?.proposal;
      return { review: review ?? undefined, selected: review?.findings.at(0)?.id, stale: review?.freshness === "STALE", writeAttempted: !!review?.analysisId && writeAttempts.current.has(review.analysisId),
        ...(source ? { source, rows: proposalRows(source.proposed) } : {}),
      };
    });
  }
  useEffect(() => {
    mounted.current = true;
    load();
    return () => { mounted.current = false; active.current.clear(); };
    // The keyed issue panel owns this controller for one host issue.
  }, [client, issueKey]);
  useEffect(() => { if (state.context) latest(); }, [state.context]);

  const draft = state.source && state.rows ? toProposal(state.source, state.rows) : {};
  const dirty = !!state.review && (!draft.proposal || !sameProposal(draft.proposal, state.review.proposal));
  const current = !!state.review && !dirty && !state.stale && !state.phases.analysis?.pending;
  const saved = current ? state.review?.analysisId ?? undefined : undefined;
  const candidate: Candidate | undefined = saved ? {
    analysisId: saved,
    ...(state.alternative && state.simulation ? {
      scenario: state.simulation.scenario, ...(state.simulation.simulationId ? { simulationId: state.simulation.simulationId } : {}),
    } : {}),
  } : undefined;
  const reset = { evidence: {}, preview: undefined, simulation: undefined, alternative: false, phases: cleared(state, descendants) };
  return {
    state, draft, current, saved, candidate, load, latest,
    edit(rows: Draft) {
      if (active.current.has("creation") || active.current.has("analysis")) return;
      invalidate(...descendants);
      patch({ ...reset, rows });
    },
    analyze() {
      if (!draft.proposal || active.current.has("analysis") || active.current.has("creation") || active.current.has("latest")) return;
      invalidate(...descendants);
      patch(reset);
      const request = structuredClone(draft.proposal);
      void run("analysis", () => client.analyzeChange(request), review => {

        return {
          review, stale: review.freshness === "STALE", selected: review.findings[0]?.id, creation: review.analysisId === state.review?.analysisId ? state.creation : undefined, writeAttempted: !!review.analysisId && writeAttempts.current.has(review.analysisId),
        };
      });
    },
    select(id: string) {
      if (id === state.selected) return;
      invalidate("evidence");
      patch({ selected: id, phases: cleared(state, ["evidence"]) });
    },
    hydrate(id: string) {
      if (!saved || state.evidence[id] || state.selected !== id) return;
      void run("evidence", () => client.getEvidence({ analysisId: saved, findingId: id }), result =>
        ({ evidence: { ...state.evidence, [id]: result } }));
    },
    setScenario(scenario: Scenario) {
      if (active.current.has("creation")) return;
      invalidate("simulation", "preview");
      patch({ scenario, alternative: false, simulation: undefined, preview: undefined, phases: cleared(state, ["simulation", "preview"]) });
    },
    simulate() {
      if (!saved || active.current.has("creation") || active.current.has("simulation")) return;
      const { scenario } = state;
      invalidate("preview");
      patch({ simulation: undefined, alternative: false, preview: undefined, phases: cleared(state, ["preview"]) });
      void run("simulation", async () => {
        const result = await client.simulateChange({ analysisId: saved, scenario });
        return result.ok && (result.data.analysisId !== saved || result.data.scenario !== scenario) ?
          failure("MALFORMED_RESPONSE") : result;
      }, simulation => ({ simulation }));
    },
    useAlternative(alternative: boolean) {
      if (active.current.has("creation") || (alternative && !state.simulation) || alternative === state.alternative) return;
      invalidate("preview");
      patch({ alternative, preview: undefined, phases: cleared(state, ["preview"]) });
    },
    prepare() {
      if (!candidate || active.current.has("creation") || active.current.has("preview")) return;
      patch({ preview: undefined });
      void run("preview", async () => {
        const result = await client.prepareMitigation(candidate);
        if (result.ok && (result.data.candidate.analysisId !== candidate.analysisId ||
          result.data.candidate.scenario !== candidate.scenario || result.data.candidate.simulationId !== candidate.simulationId)) return failure("MALFORMED_RESPONSE");
        return result;
      }, preview => ({ preview }));
    },
    create(input: CreateInput) {
      const batch = state.preview;
      if (!candidate || !batch?.eligible || batch.previewId !== input.previewId || !state.context?.canCreate ||
        writeAttempts.current.has(candidate.analysisId) || !input.selectedTaskIds.length || new Set(input.selectedTaskIds).size !== input.selectedTaskIds.length ||
        input.selectedTaskIds.some(id => !batch.tasks.some(task => task.id === id)) ||
        (batch.expiresAt && !(Date.parse(batch.expiresAt) > Date.now()))) return;
      writeAttempts.current.add(candidate.analysisId);
      patch({ writeAttempted: true });
      void run("creation", () => client.createMitigationTasks(input), creation => ({ creation, preview: undefined }));
    },
  };
}
export type Controller = ReturnType<typeof useReviewController>;
