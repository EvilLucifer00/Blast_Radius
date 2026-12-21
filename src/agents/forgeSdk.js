import api, { getAppContext } from "@forge/api";

// Keep the vendor declaration conflict at the SDK boundary. Callers validate returned data.
export function readForgeInstallation() {
  const context = getAppContext();
  return {
    installationId: context.installationAri.toString(),
    cloudIds: context.installation?.contexts.map(resource => resource.cloudId) ?? [],
    remainingMs: context.invocationRemainingTimeInMillis(),
  };
}

export function requestViewerGraph(query, variables) {
  return api.asUser().requestTeamworkGraph(query, { ...variables, kinds: [...variables.kinds] });
}
