import { buildPaymentDemoConfig } from "../config/demo.config";
import type { StorageRepository } from "../repositories/storage.repository";
import { AppError } from "../shared/errors";
import type { JiraIssue, ProjectConfig, Service } from "../shared/types";
import { parseProjectConfig, parseProjectKey } from "../validators/schemas";
import type { AuthorizationService } from "./authorization.service";

export interface ConfigurationService {
  getConfiguration(projectKey: string): Promise<ProjectConfig | null>;
  saveConfiguration(config: unknown): Promise<ProjectConfig>;
  loadDemo(projectKey: string): Promise<ProjectConfig>;
  resolveSourceService(issue: JiraIssue, config: ProjectConfig): Service;
}

export function createConfigurationService(params: {
  storage: StorageRepository;
  auth: AuthorizationService;
}): ConfigurationService {
  const { storage, auth } = params;

  async function getConfiguration(projectKey: string): Promise<ProjectConfig | null> {
    const key = parseProjectKey(projectKey);
    return storage.getConfig(key);
  }

  async function saveConfiguration(rawConfig: unknown): Promise<ProjectConfig> {
    const config = parseProjectConfig(rawConfig);
    await auth.assertCanAdministerProject(config.projectKey);
    await storage.saveConfig(config);
    return config;
  }

  async function loadDemo(projectKey: string): Promise<ProjectConfig> {
    const key = parseProjectKey(projectKey);
    await auth.assertCanAdministerProject(key);
    const demoConfig = buildPaymentDemoConfig(key);
    await storage.saveConfig(demoConfig);
    return demoConfig;
  }

  function resolveSourceService(issue: JiraIssue, config: ProjectConfig): Service {
    const byId = new Map(config.services.map((s) => [s.id, s]));

    // 1. Resolve by Jira component mapping
    for (const component of issue.components) {
      const mappedId = config.componentServiceMap[component];
      if (mappedId && byId.has(mappedId)) {
        return byId.get(mappedId)!;
      }
      const byComponentId = config.services.find((s) => s.componentId === component);
      if (byComponentId) return byComponentId;
    }

    // 2. Fallback to configured defaultServiceId
    if (config.defaultServiceId && byId.has(config.defaultServiceId)) {
      return byId.get(config.defaultServiceId)!;
    }

    throw new AppError(
      "INSUFFICIENT_CONTEXT",
      `Could not map Jira issue '${issue.key}' to a configured service. Configure componentServiceMap or defaultServiceId for project '${config.projectKey}'.`,
      false,
    );
  }

  return {
    getConfiguration,
    saveConfiguration,
    loadDemo,
    resolveSourceService,
  };
}
