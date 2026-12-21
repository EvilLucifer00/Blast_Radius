import type { Scenario, TaskPreview } from "../../shared/models";
import type { BackendPort } from "../../shared/ports";
import { bounded, findingCoverage, mergeCoverage, rank } from "../formatters";
import type { InvestigationService } from "../investigation.service";
import { ActionError } from "../types";
import { checked, outputs } from "../validators";

export function makePrepareMitigation(service: InvestigationService, backend: BackendPort) {
  return async ({ analysisId, scenario }: { analysisId: string; scenario?: Scenario | undefined }) => {
    const simulation = scenario === undefined ? undefined : await service.simulate(analysisId, scenario);
    const snapshot = simulation?.snapshot ?? await service.stored(analysisId);
    const result = simulation?.comparison.after ?? snapshot.result;
    const findings = new Map(result.findings.map(finding => [finding.id, finding]));
    const tasks = checked(outputs.tasks, await backend.prepareReadOnly(
      structuredClone(snapshot), simulation ? structuredClone(simulation.transformation.candidate) : undefined,
    ));
    const unique = new Map<string, TaskPreview>();
    for (const task of tasks) {
      if (task.findingIds.some(id => !findings.has(id))) throw new ActionError("RESOURCE_UNAVAILABLE");
      const findingIds = [...new Set(task.findingIds)].sort();
      unique.set(JSON.stringify([task.destination, task.title, task.owner, findingIds]), { ...task, findingIds });
    }
    const previews = [...unique.values()];
    const covered = new Set(previews.flatMap(task => task.findingIds));
    const unaddressed = rank(result.findings.filter(finding => !covered.has(finding.id)));
    const coverage = mergeCoverage(result.coverage, findingCoverage(result.findings, result.evidence));
    return bounded(coverage, (limit, clip) => {
      const groups = new Map<string, { consumerId: string; change: string; taskIndexes: number[] }>();
      const visible = previews.slice(0, limit).map((task, taskIndex) => {
        for (const id of task.findingIds) {
          const finding = findings.get(id);
          if (!finding) continue;
          const consumerId = finding.consumerId ?? finding.serviceId;
          const change = finding.field ?? finding.type;
          const key = JSON.stringify([consumerId, change]);
          const group = groups.get(key) ?? { consumerId, change, taskIndexes: [] };
          if (!group.taskIndexes.includes(taskIndex)) group.taskIndexes.push(taskIndex);
          groups.set(key, group);
        }
        return { ...task, title: clip(task.title) };
      });
      const createdIssues: readonly [] = [];
      return {
        data: {
          tasks: visible, groups: [...groups.values()], totalVisibleTasks: previews.length,
          unaddressedFindings: unaddressed.slice(0, limit).map(({ id, type, severity }) => ({ id, type, severity })),
          totalUnaddressedFindings: unaddressed.length,
          approvalRequired: true as const, createdIssues,
          analysisId, ...(scenario === undefined ? {} : { scenario }),
          nextStep: "Review and approve any Jira work in the BlastRadius issue panel.",
        },
        truncated: visible.length < previews.length || limit < unaddressed.length,
      };
    }, 10);
  };
}
