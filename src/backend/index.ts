import { createBackendActions } from "./actions/index";
import { createIssuePanelHandlers } from "./adapters/issuePanel.adapter";
import { createMember1BackendPort, adaptMember1GraphProvider } from "./adapters/member1.adapter";
import { buildPaymentDemoConfig } from "./config/demo.config";
import { createConfluenceClient } from "./integrations/confluence.client";
import { requestConfluencePathAsUser, requestJiraPathAsUser } from "./integrations/forgeSdk.js";
import { createHttpClient } from "./integrations/http";
import type { HttpTransport } from "./integrations/http";
import { createJiraClient } from "./integrations/jira.client";
import type { JiraClient } from "./integrations/jira.client";
import type { TeamworkGraphProvider } from "./integrations/teamworkGraph.interface";
import { NullTeamworkGraphProvider } from "./integrations/teamworkGraph.interface";
import type { KeyValueStore } from "./repositories/kvs.interface";
import { createStorageRepository } from "./repositories/storage.repository";
import { createBackendResolvers } from "./resolvers/index";
import type { BackendServices } from "./resolvers/index";
import { createAnalysisService } from "./services/analysis.service";
import { createAuthorizationService } from "./services/authorization.service";
import { createConfigurationService } from "./services/configuration.service";
import { createContextService } from "./services/context.service";
import { createMitigationService } from "./services/mitigation.service";
import { createMitigationApprovals } from "./services/mitigationApproval.service";
import { createSimulationService } from "./services/simulation.service";
import type { BackendLogger } from "./utils/logger";

export interface ComposeBackendOptions {
  kvs: KeyValueStore;
  jiraTransport?: HttpTransport;
  confluenceTransport?: HttpTransport;
  teamworkGraph?: TeamworkGraphProvider | ((jira: JiraClient) => TeamworkGraphProvider);
  logger?: BackendLogger;
  panelAccountId?: string;
  now?: () => string;
}

/**
 * Compose all Member 2 services, canonical resolvers, actions, and adapters.
 * Defaults to Forge `api.asUser()` transports when custom transports are omitted.
 */
export function composeBackend(options: ComposeBackendOptions) {
  const jiraHttp = createHttpClient({
    transport: options.jiraTransport ?? ((path, init) => requestJiraPathAsUser(path, init)),
  });
  const confluenceHttp = createHttpClient({
    transport: options.confluenceTransport ?? ((path, init) => requestConfluencePathAsUser(path, init)),
  });

  const jira = createJiraClient(jiraHttp);
  const confluence = createConfluenceClient(confluenceHttp);
  const storage = createStorageRepository(options.kvs);
  const auth = createAuthorizationService({ jira, confluence });
  const configService = createConfigurationService({ storage, auth });
  const contextService = createContextService({
    jira,
    confluence,
    configService,
    teamworkGraph: (typeof options.teamworkGraph === "function" ? options.teamworkGraph(jira) : options.teamworkGraph)
      ?? new NullTeamworkGraphProvider(),
  });
  const analysisService = createAnalysisService({
    contextService,
    storage,
    auth,
    ...(options.now ? { now: options.now } : {}),
  });
  const simulationService = createSimulationService({
    analysisService,
    storage,
    ...(options.now ? { now: options.now } : {}),
  });
  const mitigationService = createMitigationService({
    analysisService,
    jira,
    storage,
    ...(options.now ? { now: options.now } : {}),
  });

  const services: BackendServices = {
    contextService,
    configService,
    analysisService,
    simulationService,
    mitigationService,
    ...(options.logger ? { logger: options.logger } : {}),
  };

  return {
    services,
    clients: { jira, confluence },
    storage,
    resolvers: createBackendResolvers(services),
    actions: createBackendActions(services),
    issuePanelHandlers: createIssuePanelHandlers({
      storage,
      jira,
      contextService,
      configService,
      analysisService,
      simulationService,
      mitigationService,
      ...(options.panelAccountId && { approvals: createMitigationApprovals(options.kvs, jira, options.panelAccountId) }),
    }),
    member1BackendPort: createMember1BackendPort({
      jira,
      storage,
      contextService,
      analysisService,
      mitigationService,
      ...(options.now ? { now: options.now } : {}),
    }),
  };
}

export {
  adaptMember1GraphProvider,
  buildPaymentDemoConfig,
  createBackendActions,
  createBackendResolvers,
  createIssuePanelHandlers,
  createMember1BackendPort,
};
export { runAnalysisEngines } from "./engines/pipeline";
export { runSimulation, compareFindings } from "./engines/simulation.engine";
export { AppError, isAppError } from "./shared/errors";
export type { KeyValueStore } from "./repositories/kvs.interface";
export type { TeamworkGraphProvider } from "./integrations/teamworkGraph.interface";
