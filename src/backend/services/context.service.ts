import type { ConfluenceClient, ConfluencePageData } from "../integrations/confluence.client";
import type { JiraClient } from "../integrations/jira.client";
import type { TeamworkGraphProvider } from "../integrations/teamworkGraph.interface";
import { NullTeamworkGraphProvider } from "../integrations/teamworkGraph.interface";
import { unsupportedRelationshipQuery } from "../../integrations/teamwork-graph/types";
import { graphEvidenceId, jiraLinkEvidenceId, sha256Hex } from "../utils/helpers";
import { AppError } from "../shared/errors";
import type {
  AnalysisContext,
  ApiContract,
  ArchitectureDecision,
  ConsumerContract,
  Evidence,
  JiraIssue,
  ProjectConfig,
  Service,
} from "../shared/types";
import type { ConfigurationService } from "./configuration.service";

export interface IssueAndService {
  issue: JiraIssue;
  service: Service;
  config: ProjectConfig;
}

export interface ContextService {
  getIssueContext(issueKey: string): Promise<IssueAndService>;
  collectAnalysisContext(params: {
    issueKey: string;
    proposedContract?: ApiContract;
    retrievedAt: string;
  }): Promise<AnalysisContext>;
}

export function createContextService(params: {
  jira: JiraClient;
  confluence: ConfluenceClient;
  configService: ConfigurationService;
  teamworkGraph?: TeamworkGraphProvider;
}): ContextService {
  const { jira, confluence, configService } = params;
  const teamworkGraph: TeamworkGraphProvider = params.teamworkGraph ?? new NullTeamworkGraphProvider();

  async function getIssueContext(issueKey: string): Promise<IssueAndService> {
    const issue = await jira.getJiraIssue(issueKey);
    const config = await configService.getConfiguration(issue.projectKey);
    if (!config) {
      throw new AppError(
        "INSUFFICIENT_CONTEXT",
        `Project '${issue.projectKey}' is not configured in BlastRadius.`,
        false,
      );
    }
    const service = configService.resolveSourceService(issue, config);
    return { issue, service, config };
  }

  async function collectAnalysisContext(input: {
    issueKey: string;
    proposedContract?: ApiContract;
    retrievedAt: string;
  }): Promise<AnalysisContext> {
    const { issue, service, config } = await getIssueContext(input.issueKey);
    const unavailableSources: string[] = [];
    const warnings: string[] = [];
    const evidence: Evidence[] = [
      {
        id: `jira:${issue.key}`,
        source: "JIRA",
        sourceId: issue.key,
        title: issue.summary || issue.key,
        version: issue.updatedAt,
        retrievedAt: input.retrievedAt,
      },
    ];

    // Add dependency evidence references so configured graph edges resolve
    for (const dep of config.dependencies) {
      for (const evId of dep.evidenceIds) {
        if (!evidence.some((e) => e.id === evId)) {
          evidence.push({
            id: evId,
            source: "DEMO",
            sourceId: dep.id,
            title: `Dependency ${dep.consumerId} -> ${dep.providerId}`,
            retrievedAt: input.retrievedAt,
          });
        }
      }
    }

    // Add test evidence references
    for (const te of config.testEvidence) {
      for (const evId of te.evidenceIds) {
        if (!evidence.some((e) => e.id === evId)) {
          evidence.push({
            id: evId,
            source: "DEMO",
            sourceId: te.id,
            title: `Test evidence ${te.id} (v${te.testedVersion})`,
            version: te.testedVersion,
            retrievedAt: input.retrievedAt,
          });
        }
      }
    }

    const allPageIds = [
      ...new Set([
        ...config.contractPageIds,
        ...config.consumerPageIds,
        ...config.decisionPageIds,
      ]),
    ];

    const contracts: ApiContract[] = [];
    const consumers: ConsumerContract[] = [];
    const decisions: ArchitectureDecision[] = [];

    // Fetch optional Confluence pages and Teamwork Graph in parallel
    const [pageResults, twgItemsResult] = await Promise.all([
      Promise.allSettled(allPageIds.map((id) => confluence.getPage(id, input.retrievedAt))),
      Promise.allSettled([
        input.proposedContract ? (teamworkGraph.getRelatedWork?.(issue.key) ??
          teamworkGraph.getRelatedWorkItems(issue.key).then(items => ({ items, complete: true, warnings: [], retrievedAt: input.retrievedAt })))
          : Promise.resolve({ items: [], complete: true, warnings: [], retrievedAt: input.retrievedAt }),
        input.proposedContract ? teamworkGraph.getDevelopmentArtifacts(issue.key) : Promise.resolve([]),
      ]),
    ]);

    let confluenceFailed = false;
    const loadedPages: ConfluencePageData[] = [];
    for (let i = 0; i < pageResults.length; i += 1) {
      const res = pageResults[i]!;
      const pageId = allPageIds[i]!;
      if (res.status === "fulfilled" && res.value !== null) {
        const page = res.value;
        loadedPages.push(page);
        warnings.push(...page.warnings);
        evidence.push(page.evidence);
        contracts.push(...page.contracts);
        consumers.push(...page.consumers);
        decisions.push(...page.decisions);
      } else {
        confluenceFailed = true;
        warnings.push(`Confluence page '${pageId}' could not be retrieved.`);
      }
    }

    if (confluenceFailed) {
      unavailableSources.push("CONFLUENCE");
    }

    // Inline configured fallback when Confluence pages didn't supply data
    if (contracts.length === 0 && config.inlineContracts && config.inlineContracts.length > 0) {
      contracts.push(...structuredClone(config.inlineContracts));
    }
    if (consumers.length === 0 && config.inlineConsumers && config.inlineConsumers.length > 0) {
      consumers.push(...structuredClone(config.inlineConsumers));
      for (const c of config.inlineConsumers) {
        for (const evId of c.evidenceIds) {
          if (!evidence.some((e) => e.id === evId)) {
            evidence.push({
              id: evId,
              source: "CONTRACT",
              sourceId: c.id,
              title: `Consumer contract ${c.id}`,
              retrievedAt: input.retrievedAt,
            });
          }
        }
      }
    }
    if (decisions.length === 0 && config.inlineDecisions && config.inlineDecisions.length > 0) {
      decisions.push(...structuredClone(config.inlineDecisions));
    }

    // Add canonical evidence entries for contracts and decisions
    for (const c of contracts) {
      const evId = `contract:${c.id}`;
      if (!evidence.some((e) => e.id === evId)) {
        evidence.push({
          id: evId,
          source: "CONTRACT",
          sourceId: c.id,
          title: `Contract ${c.id} (${c.method} ${c.endpoint})`,
          version: c.version,
          retrievedAt: input.retrievedAt,
        });
      }
    }
    for (const d of decisions) {
      const evId = `decision:${d.id}`;
      if (!evidence.some((e) => e.id === evId)) {
        const page = loadedPages.find((p) => p.id === d.sourcePageId);
        const ev: Evidence = {
          id: evId,
          source: page ? "CONFLUENCE" : "CONTRACT",
          sourceId: page ? page.id : d.id,
          title: `${d.id}: ${d.title}`,
          version: String(d.sourceVersion),
          retrievedAt: input.retrievedAt,
        };
        if (page?.url) ev.url = page.url;
        evidence.push(ev);
      }
    }

    // Record consumer contract evidence IDs for Confluence-loaded consumers
    for (const c of consumers) {
      for (const evId of c.evidenceIds) {
        if (!evidence.some((e) => e.id === evId)) {
          evidence.push({
            id: evId,
            source: "CONTRACT",
            sourceId: c.id,
            title: `Consumer contract ${c.id}`,
            retrievedAt: input.retrievedAt,
          });
        }
      }
    }

    // Teamwork Graph (optional enrichment)
    let shouldFallbackToJiraLinks = false;
    if (teamworkGraph instanceof NullTeamworkGraphProvider && teamworkGraph.unavailable) {
      unavailableSources.push("TEAMWORK_GRAPH");
      warnings.push("Teamwork Graph provider is not configured (optional source).");
    } else {
      const [relatedRes, artifactsRes] = twgItemsResult;
      if (relatedRes.status === "fulfilled") {
        const { items, complete, warnings: graphWarnings } = relatedRes.value;
        if (!complete) unavailableSources.push("TEAMWORK_GRAPH");
        warnings.push(...graphWarnings);
        shouldFallbackToJiraLinks =
          Boolean(input.proposedContract) &&
          !complete &&
          items.length === 0 &&
          graphWarnings.length > 0 &&
          graphWarnings.every((warning) => warning === unsupportedRelationshipQuery);
        for (const item of items) {
          const ev: Evidence = {
            id: graphEvidenceId(item.key, item.title),
            source: "TEAMWORK_GRAPH",
            sourceId: item.key,
            title: item.title,
            retrievedAt: relatedRes.value.retrievedAt ?? input.retrievedAt,
          };
          if (item.url) ev.url = item.url;
          evidence.push(ev);
        }
      } else {
        unavailableSources.push("TEAMWORK_GRAPH");
        warnings.push("Teamwork Graph related work could not be retrieved.");
      }

      if (artifactsRes.status === "fulfilled") {
        for (const art of artifactsRes.value) {
          const ev: Evidence = {
            id: `twg-art:${art.id}`,
            source: "TEAMWORK_GRAPH",
            sourceId: art.id,
            title: art.title,
            retrievedAt: input.retrievedAt,
          };
          if (art.url) ev.url = art.url;
          evidence.push(ev);
        }
      }
    }

    // Fall back to viewer-visible Jira issue links only when Teamwork Graph reports an unsupported query.
    // Jira links remain context only with source "JIRA" and TEAMWORK_GRAPH stays in unavailableSources.
    if (shouldFallbackToJiraLinks) {
      const links = issue.links.filter((link) => link.key !== issue.key && link.type.trim());
      if (links.length > 0) {
        try {
          const keys = [...new Set(links.map((link) => link.key))].slice(0, 25);
          const visibleIssues = await jira.getLinkedIssues(keys);
          const visibleByKey = new Map(visibleIssues.map((item) => [item.key, item]));
          let added = 0;
          for (const link of links) {
            const linked = visibleByKey.get(link.key);
            if (!linked) continue;
            const relationship = link.type.trim().slice(0, 128);
            const id = jiraLinkEvidenceId(linked.key, link.direction, relationship);
            if (evidence.some((existing) => existing.id === id)) continue;
            const directionLabel = link.direction === "inward" ? "Inward" : "Outward";
            const summary = linked.summary.trim().slice(0, 200) || linked.key;
            const ev: Evidence = {
              id,
              source: "JIRA",
              sourceId: linked.key,
              title: `${directionLabel} (${relationship}): ${summary}`,
              retrievedAt: input.retrievedAt,
            };
            if (linked.updatedAt) ev.version = linked.updatedAt;
            evidence.push(ev);
            added += 1;
          }
          if (added > 0) {
            warnings.push("Related work was checked in Jira issue links.");
          }
        } catch {
          warnings.push("Jira issue links could not be retrieved.");
        }
      }
    }

    // Jira issue links are context only — never create confirmed runtime dependencies!
    if (issue.links.length > 0) {
      warnings.push(`Jira issue '${issue.key}' has ${issue.links.length} link(s) treated as context only.`);
    }

    // Resolve baseline contract matching proposedContract.id or service contractIds
    const existingContract =
      contracts.find((c) => c.serviceId === service.id && service.contractIds.includes(c.id) &&
        (!input.proposedContract || c.id === input.proposedContract.id));

    if (!existingContract) {
      throw new AppError(
        "CONTRACT_NOT_FOUND",
        `A matching baseline contract was not found for service '${service.id}'.`,
        false,
      );
    }

    if (input.proposedContract && (input.proposedContract.serviceId !== service.id ||
        input.proposedContract.method !== existingContract.method || input.proposedContract.endpoint !== existingContract.endpoint)) {
      throw new AppError(
        "INVALID_CONTRACT",
        "The proposal does not match the baseline service, method and endpoint.",
        false,
      );
    }

    const ctx: AnalysisContext = {
      configurationRevision: sha256Hex(JSON.stringify(config)),
      issue,
      sourceService: service,
      services: structuredClone(config.services),
      dependencies: structuredClone(config.dependencies),
      existingContract,
      proposedContract: input.proposedContract ?? existingContract,
      consumers,
      decisions,
      exceptions: structuredClone(config.exceptions),
      testEvidence: structuredClone(config.testEvidence),
      evidence,
      unavailableSources: [...new Set(unavailableSources)].sort((a, b) => a.localeCompare(b)),
      warnings: [...new Set(warnings)].sort((a, b) => a.localeCompare(b)),
    };
    if (config.currentRelease !== undefined) {
      ctx.currentRelease = config.currentRelease;
    }
    return ctx;
  }

  return { getIssueContext, collectAnalysisContext };
}
