import { randomUUID } from "node:crypto";
import type { ActionLogger } from "../shared/ports";
import { createTeamworkGraphProvider } from "../integrations/teamwork-graph/provider";
import type { GraphTransport } from "../integrations/teamwork-graph/types";
import { createBackendAdapter } from "./backendAdapter";
import type { BindAuthorizedBackend, InvocationScope } from "./backendAdapter";
import { createActions } from "./createActions";
import { ActionError, failure } from "./types";

interface InstallationContext {
  readonly installationId: string;
  readonly cloudIds: readonly (string | undefined)[];
  readonly remainingMs: number;
}

interface ForgeDependencies {
  readonly installation: () => InstallationContext;
  readonly graphTransport: GraphTransport;
  readonly logger: ActionLogger;
  readonly bindBackend?: BindAuthorizedBackend;
}

type ActionName = keyof ReturnType<typeof createActions>;
const accountIdPattern = /^[a-zA-Z0-9:_-]{1,128}$/;
const cloudIdPattern = /^[a-zA-Z0-9-]{1,128}$/;

function callerScope(platform: unknown, installation: InstallationContext, requestId: string): InvocationScope {
  const context = platform && typeof platform === "object" ? platform : {};
  const principal = "principal" in context ? context.principal : undefined;
  const accountId = principal && typeof principal === "object" && "accountId" in principal ? principal.accountId
    : "accountId" in context ? context.accountId : undefined;
  const sites = [...new Set(installation.cloudIds.filter((id): id is string => id !== undefined))];
  const [cloudId] = sites;
  if (typeof accountId !== "string" || !accountIdPattern.test(accountId) ||
      sites.length !== 1 || !cloudId || !cloudIdPattern.test(cloudId) ||
      !/^ari:cloud:ecosystem::installation\/[a-zA-Z0-9-]+$/.test(installation.installationId)) {
    throw new ActionError("RESOURCE_UNAVAILABLE");
  }
  return { accountId, cloudId, requestId, installationId: installation.installationId };
}

export function createForgeHandlers(deps: ForgeDependencies) {
  function handler(operation: ActionName) {
    return async (payload: unknown, platform: unknown) => {
      const requestId = randomUUID();
      let scope: InvocationScope;
      let installation: InstallationContext;
      const start = performance.now();
      try {
        installation = deps.installation();
        scope = callerScope(platform, installation, requestId);
      } catch {
        const result = failure(new ActionError("RESOURCE_UNAVAILABLE"));
        try {
          deps.logger.record({ operation, outcome: "failed", requestId,
            durationMs: Math.round(performance.now() - start), errorCode: result.code });
        } catch {
          // Logging cannot change access decisions.
        }
        return result;
      }

      const backend = createBackendAdapter(scope, deps.bindBackend);
      const graph = createTeamworkGraphProvider({
        cloudId: scope.cloudId, issues: backend, transport: deps.graphTransport,
        budgetMs: Math.max(0, Math.min(4_000, installation.remainingMs - 750)),
      });
      return createActions({ backend, graph, logger: deps.logger }, requestId)[operation](payload, "forge");
    };
  }
  return {
    investigateChange: handler("investigate-change"),
    discoverRelatedWork: handler("discover-related-work"),
    getRegressionEvidence: handler("get-regression-evidence"),
    simulateChange: handler("simulate-change"),
    prepareMitigation: handler("prepare-mitigation"),
  };
}
