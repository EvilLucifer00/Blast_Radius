import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { radiusAgent } from "../../src/shared/api";
import { createAgentMocks } from "../support/mocks";

describe("shared scaffold", () => {
  it("keeps the planned Rovo tools read-only and excludes mitigation from MCP", () => {
    const manifest = parse(readFileSync(new URL("../../manifest.yml", import.meta.url), "utf8"));
    expect(manifest.app.runtime.name).toBe("nodejs22.x");
    expect(manifest.app.id).toMatch(/^ari:cloud:ecosystem::app\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i);
    expect(manifest).not.toHaveProperty("remotes");
    expect(manifest.permissions).not.toHaveProperty("external");

    const modules = manifest.modules;
    const [agent] = modules["rovo:agent"];
    expect(agent).toMatchObject(radiusAgent);
    expect(modules.action.map((action: { key: string }) => action.key)).toEqual(agent.actions);
    expect(agent.actions).toHaveLength(5);
    expect(modules["rovo:mcp"]).toHaveLength(1);
    expect(modules["rovo:mcp"][0].tools).toEqual([
      "investigate-change",
      "discover-related-work",
      "get-regression-evidence",
      "simulate-change",
    ]);

    const functions = new Set(modules.function.map((entry: { key: string }) => entry.key));
    for (const action of modules.action) {
      expect(action.actionVerb).toBe("GET");
      expect(functions.has(action.function)).toBe(true);
    }
    const panel = modules["jira:issuePanel"][0];
    expect(functions.has(panel.resolver.function)).toBe(true);
    expect(manifest.resources.map((resource: { key: string }) => resource.key)).toContain(panel.resource);
  });

  it("supports explicitly injected service responses", async () => {
    const { backend } = createAgentMocks();
    expect(() => backend.getJiraIssue("DEMO-1")).toThrow("Configure this dependency");
    backend.getJiraIssue.mockResolvedValue({ id: "10001", key: "DEMO-1", version: "1" });
    await expect(backend.getJiraIssue("DEMO-1")).resolves.toMatchObject({ key: "DEMO-1" });
  });
});
