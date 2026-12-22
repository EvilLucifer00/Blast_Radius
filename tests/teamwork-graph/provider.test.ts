import { describe, expect, it, vi } from "vitest";
import { issueAri } from "../../src/integrations/teamwork-graph/ariResolver";
import { createTeamworkGraphProvider } from "../../src/integrations/teamwork-graph/provider";
import { summarizeGraphError } from "../../src/integrations/teamwork-graph/responseDiagnostics";
import type { GraphTransport } from "../../src/integrations/teamwork-graph/types";

const source = issueAri("sample-site", "100");
const row = (id: number) => ({
  node: { id: issueAri("sample-site", String(id)), key: `PAY-${id}`, summary: "Related work" },
});
const page = (edges: unknown[], cursor: string | null = null, hasNextPage = cursor !== null) => ({
  data: { jiraWorkItemHierarchy: { edges, pageInfo: { hasNextPage, endCursor: cursor } } },
});
const reply = (body: unknown, status = 200) => ({ status, json: async () => body });
const provider = (transport: GraphTransport, budgetMs = 500) => createTeamworkGraphProvider({
  cloudId: "sample-site", budgetMs, transport,
  issues: { getJiraIssue: async (key) => ({ key, id: "100", version: "1" }) },
});

describe("Teamwork Graph provider", () => {
  it("builds a Jira issue ARI from installation and numeric issue ID", () => {
    expect(source).toBe("ari:cloud:jira:sample-site:issue/100");
    expect(() => issueAri("", "100")).toThrow("INVALID_RESOURCE");
    expect(() => issueAri("sample-site", "PAY-4")).toThrow("INVALID_RESOURCE");
  });

  it("reads page two, preserves direction and removes duplicate and self links", async () => {
    const transport = vi.fn<GraphTransport>(async (query, vars) => {
      expect(query).toMatch(/on JiraWorkItem\s*\{\s*id key summary\s*\}/);
      expect(vars.id).toBe(source);
      if (vars.kinds[0] !== "BLOCKS") return reply(page([row(101)]));
      return reply(vars.after ? page([row(101), row(102)]) : page([row(100), row(101)], "page-two"));
    });
    const result = await provider(transport).getRelatedWorkItems("PAY-4");
    expect(result.complete).toBe(true);
    expect(result.items[0]).toMatchObject({ issueKey: "PAY-101", title: "Related work", source: "TEAMWORK_GRAPH" });
    expect(result.items.map(({ relationship }) => relationship)).toEqual(["BLOCKED_BY", "BLOCKS", "LINKED", "BLOCKS"]);
    expect(transport.mock.calls.some(([, v]) => v.after === "page-two")).toBe(true);
  });

  it("distinguishes empty success from partial GraphQL data and malformed rows", async () => {
    expect(await provider(async () => reply(page([]))).getRelatedWorkItems("PAY-4"))
      .toMatchObject({ complete: true, items: [] });
    const result = await provider(async () => reply({
      ...page([row(101), {}, { node: { id: issueAri("different-site", "222"), summary: "Off-site" } }]),
      errors: [{ message: "private upstream text" }],
    })).getRelatedWorkItems("PAY-4");
    expect(result.complete).toBe(false);
    expect(result.items).toHaveLength(3);
    expect(JSON.stringify(result)).not.toContain("private upstream text");
  });

  it.each([403, 429])("reports HTTP %i without retries", async (status) => {
    const transport = vi.fn<GraphTransport>(async () => reply({}, status));
    const result = await provider(transport).getRelatedWorkItems("PAY-4");
    expect(result).toMatchObject({ complete: false, items: [] });
    expect(transport).toHaveBeenCalledTimes(2);
    expect(result.warnings.join()).toMatch(status === 403 ? /denied/ : /rate limited/);
  });

  it("keeps no-page GraphQL failures partial when HTTP succeeds", async () => {
    const response = (message: string, statusCode: number) => ({
      data: { jiraWorkItemHierarchy: null },
      errors: [{ message, extensions: { statusCode } }],
    });
    const transport = vi.fn<GraphTransport>(async (_query, vars) => {
      if (vars.kinds[0] === "BLOCKS") return reply(response("Not implemented for private tenant", 500));
      if (vars.kinds[0] === "LINKED") return reply(page([row(101)]));
      return reply({ data: {}, errors: [{ extensions: { statusCode: 400 } }, { extensions: { statusCode: 500 } }] });
    });
    const result = await provider(transport).getRelatedWorkItems("PAY-4");
    expect(result).toMatchObject({
      complete: false, items: [{ issueKey: "PAY-101", relationship: "LINKED", source: "TEAMWORK_GRAPH" }],
      warnings: ["Teamwork Graph does not support this relationship query.", "Teamwork Graph reported query errors."],
    });
    expect(await provider(async () => reply(response("Forbidden", 403))).getRelatedWorkItems("PAY-4"))
      .toMatchObject({ complete: false, items: [], warnings: ["Teamwork Graph access was denied."] });
  });

  it("retains safe error phrases and classifications without copying upstream values", () => {
    const diagnostic = summarizeGraphError({
      message: "Invalid ARI 'private-host/tenant-42' with credentials private-token in X-Query-Context",
      extensions: { statusCode: 400, classification: "private-classification" },
    });
    expect(diagnostic).toEqual({ status: 400, classification: "other", message: "Invalid ARI | X-Query-Context" });
  });

  it.each(["same", null])("stops on unusable continuation %s", async (cursor) => {
    const result = await provider(async (_q, vars) =>
      reply(page([row(101)], vars.after ? cursor : "same", true)),
    ).getRelatedWorkItems("PAY-4");
    expect(result).toMatchObject({ complete: false, truncated: true });
  });

  it("bounds total rows, validates pages and times out hung requests", async () => {
    const malformed = await provider(async () => reply({ data: {} })).getRelatedWorkItems("PAY-4");
    expect(malformed.warnings.join()).toMatch(/invalid page/);
    const invalidJson = await provider(async () => ({
      status: 200, json: async () => { throw new SyntaxError("private response"); },
    })).getRelatedWorkItems("PAY-4");
    expect(invalidJson.warnings).toEqual(["Teamwork Graph returned an invalid page."]);
    const capped = await provider(async (_q, vars) =>
      reply(page(Array.from({ length: 25 }, (_, i) => row((vars.after ? 200 : 300) + i)), vars.after ? null : "next")),
    ).getRelatedWorkItems("PAY-4");
    expect(capped.items).toHaveLength(75);
    expect(capped.truncated).toBe(true);
    const timed = await provider(async () => new Promise(() => {}), 5).getRelatedWorkItems("PAY-4");
    expect(timed.warnings.join()).toMatch(/time budget/);
  });
});
