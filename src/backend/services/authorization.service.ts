import type { ConfluenceClient } from "../integrations/confluence.client";
import type { JiraClient } from "../integrations/jira.client";
import { AppError } from "../shared/errors";
import type { Evidence, JiraIssue } from "../shared/types";

export interface AuthorizationService {
  assertCanReadIssue(issueKey: string): Promise<JiraIssue>;
  assertCanReadEvidencePages(evidence: readonly Evidence[]): Promise<void>;
  assertCanReadGraphEvidence(evidence: readonly Evidence[]): Promise<void>;
  assertFreshSources(issueKey: string, expectedIssueUpdatedAt: string, evidence: readonly Evidence[]): Promise<void>;
  assertCanAdministerProject(projectKey: string): Promise<void>;
}

export function createAuthorizationService(params: {
  jira: JiraClient;
  confluence: ConfluenceClient;
}): AuthorizationService {
  const { jira, confluence } = params;

  async function assertCanReadIssue(issueKey: string): Promise<JiraIssue> {
    return jira.getJiraIssue(issueKey);
  }

  async function assertCanReadEvidencePages(evidence: readonly Evidence[]): Promise<void> {
    const pageIds = [...new Set(
      evidence.filter((e) => e.source === "CONFLUENCE").map((e) => e.sourceId),
    )];
    if (pageIds.length === 0) return;

    const checks = await Promise.allSettled(pageIds.map((id) => confluence.getPageVersion(id)));
    for (let i = 0; i < checks.length; i += 1) {
      const check = checks[i]!;
      const pageId = pageIds[i]!;
      if (check.status === "rejected") {
        throw new AppError(
          "ACCESS_DENIED",
          `Current user cannot read Confluence evidence page '${pageId}'.`,
          false,
        );
      }
      if (check.value === null) {
        throw new AppError(
          "ACCESS_DENIED",
          `Confluence evidence page '${pageId}' is inaccessible or no longer exists.`,
          false,
        );
      }
    }
  }

  async function assertFreshSources(
    issueKey: string,
    expectedIssueUpdatedAt: string,
    evidence: readonly Evidence[],
  ): Promise<void> {
    const currentIssue = await jira.getJiraIssue(issueKey);
    if (expectedIssueUpdatedAt && currentIssue.updatedAt !== expectedIssueUpdatedAt) {
      throw new AppError(
        "STALE_ANALYSIS",
        `Jira issue '${issueKey}' changed since the analysis was created. Re-run analysis before mitigation.`,
        false,
      );
    }

    const confluenceItems = evidence.filter((e) => e.source === "CONFLUENCE" && e.version !== undefined);
    const seen = new Map<string, string>();
    for (const item of confluenceItems) {
      seen.set(item.sourceId, item.version!);
    }

    for (const [pageId, expectedVersion] of seen.entries()) {
      const currentVersion = await confluence.getPageVersion(pageId);
      if (currentVersion === null) {
        throw new AppError(
          "ACCESS_DENIED",
          `Confluence evidence page '${pageId}' is no longer accessible.`,
          false,
        );
      }
      if (String(currentVersion) !== expectedVersion) {
        throw new AppError(
          "STALE_ANALYSIS",
          `Confluence page '${pageId}' changed from version ${expectedVersion} to ${currentVersion}. Re-run analysis.`,
          false,
        );
      }
    }
  }

  async function assertCanReadGraphEvidence(evidence: readonly Evidence[]): Promise<void> {
    const related = new Set<string>();
    for (const item of evidence) {
      const isGraph = item.source === "TEAMWORK_GRAPH";
      const isJiraLink = item.source === "JIRA" && item.id.startsWith("jira-link:");
      if (!isGraph && !isJiraLink) continue;
      const ari = isGraph ? /^ari:cloud:jira:[a-zA-Z0-9-]{1,128}:issue\/([0-9]{1,64})$/.exec(item.sourceId) : null;
      if (ari?.[1]) related.add(ari[1]);
      else if (/^[A-Z][A-Z0-9_]*-[1-9][0-9]*$/.test(item.sourceId)) related.add(item.sourceId);
      else throw new AppError("ACCESS_DENIED", "Stored graph evidence cannot be authorized.");
    }
    const issueIds = [...related];
    try {
      for (let offset = 0; offset < issueIds.length; offset += 8) {
        await Promise.all(issueIds.slice(offset, offset + 8).map(id => jira.getJiraIssue(id)));
      }
    } catch {
      throw new AppError("ACCESS_DENIED", "A related Jira issue is unavailable.");
    }
  }

  async function assertCanAdministerProject(projectKey: string): Promise<void> {
    const allowed = await jira.hasProjectAdminPermission(projectKey);
    if (!allowed) {
      throw new AppError(
        "ACCESS_DENIED",
        `ADMINISTER_PROJECTS permission is required for project '${projectKey}'.`,
        false,
      );
    }
  }

  return {
    assertCanReadIssue,
    assertCanReadEvidencePages,
    assertCanReadGraphEvidence,
    assertFreshSources,
    assertCanAdministerProject,
  };
}
