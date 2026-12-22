import { randomUUID } from "node:crypto";
import type { MitigationCreation } from "../../shared/api";
import type { Scenario } from "../../shared/models";
import type { JiraClient } from "../integrations/jira.client";
import { KvsKeyExistsError } from "../repositories/kvs.interface";
import type { KeyValueStore } from "../repositories/kvs.interface";
import { AppError } from "../shared/errors";
import type { MitigationTaskPreview, MitigationTaskResult } from "../shared/types";

interface Approval {
  accountId: string;
  analysisId: string;
  destinationProjectKey: string;
  scenario?: Scenario;
  taskIds: string[];
  expiresAt: string;
}

const ttl = { value: 10, unit: "MINUTES" } as const;

export function createMitigationApprovals(kvs: KeyValueStore, jira: JiraClient, accountId: string) {
  return {
    async issue(input: Omit<Approval, "accountId" | "taskIds" | "expiresAt">, tasks: readonly MitigationTaskPreview[]) {
      if (!tasks.length || !(await jira.hasProjectPermission(input.destinationProjectKey, "CREATE_ISSUES"))) return undefined;
      const id = randomUUID();
      const expiresAt = new Date(Date.now() + ttl.value * 60_000).toISOString();
      const approval: Approval = { ...input, accountId, expiresAt, taskIds: tasks.map(task => task.taskRef) };
      await kvs.set(`approval:${id}`, approval, { ttl });
      return { id, expiresAt };
    },
    async commit(id: string, selectedTaskIds: readonly string[], run: (approval: Approval) => Promise<MitigationTaskResult[]>): Promise<MitigationCreation> {
      const approval = await kvs.get<Approval>(`approval:${id}`);
      if (!approval || approval.accountId !== accountId || Date.parse(approval.expiresAt) <= Date.now()) {
        throw new AppError("ACCESS_DENIED", "The mitigation approval is unavailable or has expired.");
      }
      if (!selectedTaskIds.length || new Set(selectedTaskIds).size !== selectedTaskIds.length ||
          selectedTaskIds.some(taskId => !approval.taskIds.includes(taskId))) {
        throw new AppError("INVALID_INPUT", "Select tasks from the current preview.");
      }
      try {
        await kvs.set(`approval-used:${id}`, true, { ttl, keyPolicy: "FAIL_IF_EXISTS" });
      } catch (error) {
        if (error instanceof KvsKeyExistsError) throw new AppError("MITIGATION_PENDING", "This approval has already been submitted.");
        throw error;
      }
      const results = await run(approval);
      const outcome: MitigationCreation = { created: [], failed: [], unknown: [] };
      for (const result of results) {
        if (result.issueKey) {
          try {
            const issue = await jira.getJiraIssue(result.issueKey);
            outcome.created.push({ taskId: result.taskRef, issueKey: issue.key });
            if (result.state !== "LINKED") outcome.failed.push({ taskId: result.taskRef, message: "Issue created but linking did not complete." });
          } catch {
            outcome.unknown.push({ taskId: result.taskRef, message: "The Jira issue could not be verified." });
          }
        } else {
          outcome.unknown.push({ taskId: result.taskRef, message: "Jira task creation could not be confirmed." });
        }
      }
      return outcome;
    },
  };
}
