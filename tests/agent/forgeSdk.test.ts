import { expect, it, vi } from "vitest";
import { readForgeInstallation, requestViewerGraph } from "../../src/agents/forgeSdk.js";

const sdk = vi.hoisted(() => ({
  getAppContext: vi.fn(),
  asUser: vi.fn(),
  asApp: vi.fn(),
  requestTeamworkGraph: vi.fn(),
}));

vi.mock("@forge/api", () => ({
  default: { asUser: sdk.asUser, asApp: sdk.asApp },
  getAppContext: sdk.getAppContext,
}));

it("uses the current viewer for Graph and reads installation metadata from Forge", async () => {
  sdk.getAppContext.mockReturnValue({
    installationAri: { toString: () => "ari:cloud:ecosystem::installation/example" },
    installation: { contexts: [{ cloudId: "test-site" }] },
    invocationRemainingTimeInMillis: () => 9_000,
  });
  const response = { status: 200, json: async () => ({ data: {} }) };
  sdk.requestTeamworkGraph.mockResolvedValue(response);
  sdk.asUser.mockReturnValue({ requestTeamworkGraph: sdk.requestTeamworkGraph });
  expect(readForgeInstallation()).toEqual({
    installationId: "ari:cloud:ecosystem::installation/example",
    cloudIds: ["test-site"],
    remainingMs: 9_000,
  });
  const variables = { id: "ari:cloud:jira:test-site:issue/100", kinds: ["BLOCKS"], after: null } as const;
  await expect(requestViewerGraph("query { synthetic }", variables)).resolves.toBe(response);
  expect(sdk.asUser).toHaveBeenCalledWith();
  expect(sdk.requestTeamworkGraph).toHaveBeenCalledWith("query { synthetic }", variables);
  expect(sdk.asApp).not.toHaveBeenCalled();
});
