# Member 1 integration

The shared contracts are in `src/shared/models.ts`, `api.ts`, and `ports.ts`. The checkout contains no Member 2 engine, authorized REST clients, snapshot resolver, or Member 4 logger implementation. Member 1 consumes the read-only `BackendPort` and `ActionLogger` interfaces. Member 2 receives `createTeamworkGraphProvider` from `src/integrations/teamwork-graph/provider.ts`, which implements `getRelatedWorkItems(issueKey): Promise<RelatedWorkResult>`. Bind both to the same caller and installation. Pass the resulting relationships into the read-only analysis once and retain their provenance as Jira context.

The draft manifest already reserves Radius, the five actions, and a single MCP module. The frontend resolver belongs to Member 2 and the built panel to Member 3. Forge app registration and tenant verification require an authorized shared environment.

## Bindings and owners

| Boundary | Implementation and handoff |
| --- | --- |
| Forge and Rovo | `src/index.ts` exports the five functions referenced by the manifest. `src/agents/index.ts` creates the Forge runtime dependencies. `forgeHandlers.ts` uses the second Forge function argument for the account ID and `getAppContext()` for installation, cloud, and time budget. It requires a single unambiguous cloud from the installation contexts. Confirm both Jira and standalone Rovo Studio supply this metadata during live verification. |
| Member 2 backend | Provide `BindAuthorizedBackend` in `src/agents/backendAdapter.ts` and pass it to `createForgeHandlers` in `src/agents/index.ts`. The binder receives account, cloud, installation, and request IDs per call. The port currently returns `INTEGRATION_UNAVAILABLE` because there are no concrete exports to map. |
| Member 2 snapshot and engine | Use the Jira UI's authorized snapshot retrieval path for `getLatestAuthorizedAnalysis` and `getAuthorizedSnapshot`. Recheck issue access and source revisions on every call, and reproject authorized findings, evidence, and derived data after permission changes. Map known failures to `ActionError` codes without adding upstream content to the message. Pass relationships into the pure analysis once through `analyzeReadOnly(proposal, graph)`. Do not use the persistence-writing Jira resolver for this port. |
| Member 2 simulation and commit | Simulate against the same input evidence revisions with `simulateReadOnly`. Return the exact authorized original result in `before`, with candidate findings and source references from the same evidence revision. `prepareReadOnly` must return tasks for exactly the evaluated candidate and revalidate permissions. Approval and Jira writes belong to the existing UI/backend boundary. |
| Member 3 issue panel | Use `rovo.isEnabled()` and `rovo.open({ type: "forge", agentName: "Radius", agentKey: "radius-agent", prompt })`. Build the panel into `dist/frontend`. Suggested startup prompt is “Investigate [ISSUE] using BlastRadius analysis [ANALYSIS]. Explain verified breaks and missing evidence.” Populate placeholders using the authorized issue and saved analysis. |
| Member 4 operations | Replace the sanitized console sink with the shared `ActionLogger` when available. Events include operation, request ID, handler duration, outcome, and a safe failure code or visible count. Correlate the same request ID passed to the backend binder. Handler timing does not measure Rovo conversational latency. |

The Graph provider uses the viewer's Forge identity and the granular issue scope. The repository pins `@forge/api@8.6.1` because 5.3.0 lacked `requestTeamworkGraph`. The current SDK's permission class declarations fail under `exactOptionalPropertyTypes`. A narrow JavaScript boundary in `forgeSdk.js` calls `getAppContext()` and `api.asUser().requestTeamworkGraph(query, variables)`, with unknown results validated by the TypeScript adapter. The project's strict settings stay enabled. Coordinate with Member 2 before adding another SDK import to a strict TypeScript file. Query arguments and hierarchy directions follow the current [curated queries](https://developer.atlassian.com/platform/teamwork-graph/curated-queries/), [scope reference](https://developer.atlassian.com/platform/teamwork-graph/scopes/), and [Forge API guide](https://developer.atlassian.com/platform/forge/call-the-teamwork-graph-api/).

Development artifacts are conditional on an authorized tenant with linked synthetic Bitbucket artifacts. That tenant and live schema were unavailable, so this build omits the optional artifact query and scopes. Graph relationships remain context for analysis. Empty visible results leave service-consumer coverage to Member 2.

## Local gates

- Gate A uses `npm test -- tests/teamwork-graph` for direction, mapping, second-page retrieval, deadlines, caps, and partial errors.
- Gate B uses `npm run typecheck` and `npm test -- tests/agent` for the five tool behaviors, authorization failures, immutable scenarios, evidence bounds, and preview-only mitigation.
- Gate C verifies the manifest's five action exports, single MCP module with four tools, prompt, existing Jira panel references, and authorized Forge composition against injected ports. Run `npm run check` to include the shared tests.
- The FinPay fixture is synthetic. It models declared consumer requirements, the policy's zero-cycle and unknown-history inputs, and older QA evidence. The tests exercise orchestration against stubbed engine results. Execute the real-engine contract test once Member 2 exposes the authorized pure engine. The fixture is absent from production imports.
- Local Forge lint requires the CLI, a real shared app ID, Member 2's Jira resolver export at `index.handler`, and Member 3's built issue-panel resource. Tenant checks remain independent of local manifest-reference tests.

Observed on Node.js 22.22.0 with the locked Vitest 3.2.7. Strict `tsc --noEmit` passed. The full Vitest run passed 31 tests in five files, including 8 Graph, 16 action, 4 Forge composition, 1 SDK adapter, and 2 shared scaffold tests. `git diff --check` and whitespace checks for new files passed. The shell could not resolve `forge`, so no Forge CLI lint result is available. No app registration, deployment, installation, or tenant invocation occurred.

## Live verification after authorization

| Check | Status | Evidence or prerequisite |
| --- | --- | --- |
| Radius in Jira | BLOCKED | Requires shared registration, test installation, panel, backend binder, and a retrievable analysis. |
| Teamwork Graph | BLOCKED | Requires an authorized Jira site, connected-app admin consent for the graph scope, and two synthetic work items with a known link direction. |
| Simulation and preview | BLOCKED | Requires Member 2's authorized snapshot, pure engine, and preview exports. |
| Rovo Studio MCP | BLOCKED | Requires the registered app in the designated test site, Rovo Studio access, and a second Studio agent. |

1. Member 4 obtains explicit permission for the shared development environment and designated Jira test site, verifies Rovo and Forge usage can stay within the free allowance, and uses the real shared app ID. Keep external MCP client access disabled.
2. Integrate the Member 2 backend and Jira resolver and the Member 3 panel. Install the locked dependencies with `npm ci`. Run `npm run check`, `npm run build:frontend`, and `forge lint` from the app root.
3. After approval run `forge deploy --environment development` and `forge install --environment development --product jira --site YOUR-TEST-SITE.atlassian.net`. For an existing installation use `forge install --upgrade --environment development --product jira --site YOUR-TEST-SITE.atlassian.net`. Have the organization administrator confirm the Graph scope.
4. In the test site, prepare two linked Jira work items, a stored analysis from Analyze Impact, versioned evidence, and a restricted account. Record Jira issue state and the saved baseline before invoking Radius.
5. Run all 16 prompts in plan section 10 as independent turns and as follow-ups. Record each tool and observed claim, compare the two query directions, verify stale and restricted reads, and confirm the compatible metadata case does not repeat old findings. Use `forge logs --environment development --since 30m --grouped` to correlate sanitized outcomes and durations. Verify Jira and the saved baseline did not change, and count successful tool choices and grounded statements with denominators. No live counts have been measured.
6. In a second Rovo Studio agent, discover BlastRadius Engineering Tools and invoke `discover-related-work` and `simulate-change` with the same permitted identifiers. Confirm the four expected tools are available and mitigation is not exposed there. Record the MCP result separately from the Radius conversation.

For the demo, replace the bracketed values with authorized live identifiers and use these three prompts in sequence.

1. “Investigate [ISSUE] using BlastRadius analysis [ANALYSIS]. Explain verified breaks, cited evidence, and missing coverage.”
2. “Which work does this issue block, and why is Checkout affected?”
3. “Keep both response fields, tell me what still needs verification, and draft mitigation tasks for that alternative.”
