import { isDeepStrictEqual } from "node:util";
import type { AgentDependencies } from "../shared/ports";
import type { RelatedWorkResult, Scenario } from "../shared/models";
import { currentSnapshot, verifiedComparison } from "./guardrails";
import { resolveScenario } from "./scenarioResolver";
import { ActionError } from "./types";
import { checked, outputs } from "./validators";

export function investigation({ backend, graph }: AgentDependencies) {
  async function issue(key: string) {
    const current = checked(outputs.issue, await backend.getJiraIssue(key));
    if (current.key !== key) throw new ActionError("RESOURCE_UNAVAILABLE");
    return current;
  }

  async function stored(id: string, issueKey?: string) {
    const snapshot = checked(outputs.snapshot, await backend.getAuthorizedSnapshot(id));
    if (issueKey !== undefined && snapshot.issue.key !== issueKey) throw new ActionError("RESOURCE_UNAVAILABLE");
    return currentSnapshot(snapshot, await issue(snapshot.issue.key), id);
  }

  async function related(issueKey: string): Promise<RelatedWorkResult> {
    return checked(outputs.graph, await graph.getRelatedWorkItems(issueKey));
  }

  return {
    related,
    stored,
    async investigate(issueKey: string, id?: string) {
      if (id !== undefined) return { snapshot: await stored(id, issueKey) };
      const authorized = await issue(issueKey);
      const latest = await backend.getLatestAuthorizedAnalysis(issueKey);
      if (latest) {
        if (!latest.analysisId) throw new ActionError("SNAPSHOT_REQUIRED");
        return { snapshot: currentSnapshot(latest, authorized) };
      }
      const proposal = await backend.getCurrentProposal(issueKey);
      if (!proposal) throw new ActionError("PROPOSAL_REQUIRED");
      checked(outputs.proposal, proposal);
      if (proposal.issueKey !== issueKey) throw new ActionError("RESOURCE_UNAVAILABLE");
      const relationships = await related(issueKey);
      const snapshot = currentSnapshot(await backend.analyzeReadOnly(proposal, relationships), authorized);
      if (!isDeepStrictEqual(snapshot.proposal, proposal)) throw new ActionError("STALE_ANALYSIS");
      if (snapshot.analysisId !== null) {
        // An adapter may reuse an existing durable result. Verify the identifier can be retrieved.
        const persisted = await stored(snapshot.analysisId, issueKey);
        if (!isDeepStrictEqual(persisted.proposal, proposal)) throw new ActionError("STALE_ANALYSIS");
        return { snapshot: persisted, relationships };
      }
      return { snapshot, relationships };
    },
    async simulate(analysisId: string, scenario: Scenario) {
      const snapshot = await stored(analysisId);
      const transformation = resolveScenario(snapshot.proposal.baseline, snapshot.proposal.proposed, scenario);
      const comparison = verifiedComparison(
        await backend.simulateReadOnly(structuredClone(snapshot), structuredClone(transformation.candidate)), snapshot,
      );
      return { snapshot, transformation, comparison };
    },
  };
}

export type InvestigationService = ReturnType<typeof investigation>;
