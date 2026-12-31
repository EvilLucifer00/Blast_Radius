# Radius and MCP tools

Radius is the Forge Rovo agent for investigating BlastRadius reviews. The [manifest](../../manifest.yml) registers five `GET` actions for Radius and exposes four through the `blastradius-mcp` module, **BlastRadius Engineering Tools**. Each uses the caller's Atlassian access.

## Tool reference

| Action | Inputs | Result | MCP |
| --- | --- | --- | --- |
| `investigate-change` | `issueKey`, optional `analysisId` | Authorized review, findings, and coverage. Uses the latest saved review when no ID is supplied and one is available. | Yes |
| `discover-related-work` | `issueKey` | Viewer-visible Jira relationships, direction, provenance, and coverage. | Yes |
| `get-regression-evidence` | `analysisId`, `findingId` | Source references for a finding in the authorized saved review. | Yes |
| `simulate-change` | `analysisId`, `scenario` | Comparison of the saved proposal with a supported alternative. | Yes |
| `prepare-mitigation` | `analysisId`, optional `scenario` | Candidate task preview for human review in the Jira issue panel. | Radius only |

Supported scenarios are `RESTORE_REMOVED_FIELDS`, `RESTORE_ORIGINAL_TYPES`, and `RESTORE_BASELINE`. Evidence, simulation, and mitigation use a retrievable analysis ID. The Jira panel handles approval and Jira issue creation.

## Invocation path

[`forgeHandlers.ts`](forgeHandlers.ts) resolves the caller and installation from Forge context. [`createActions.ts`](createActions.ts) composes the action handlers and wrappers, [`investigation.service.ts`](investigation.service.ts) checks issue and snapshot identity, and [`backendAdapter.ts`](backendAdapter.ts) binds the read-only backend port. Guardrails and formatters validate results, bound tool output, and preserve coverage and provenance for the [Radius prompt](../../resources/agents/prompts/radius.txt).

The [Teamwork Graph provider](../integrations/teamwork-graph/README.md) supplies related Jira work. When Graph reports an unsupported relationship query and returns no items, the discovery action can use viewer-visible Jira issue links and retains incomplete Graph coverage.

## Verify

```sh
npm test -- tests/agent tests/teamwork-graph
```

To verify the hosted tools, save an analysis in Jira, ask Radius to investigate that issue using its analysis ID, and use a returned finding ID for evidence lookup. The [release guide](../../docs/demo-and-release.md#radius-and-mcp-verification) documents the tool checks in Rovo Studio and a supported MCP client.
