# BlastRadius module ownership

| Owner | Paths | Responsibilities |
| --- | --- | --- |
| Member 1 | `src/agents/`, `src/integrations/teamwork-graph/`, `resources/agents/`, `tests/agent/`, `tests/teamwork-graph/` | Radius prompt, five read-only actions, graph provider, and four tools for Rovo Studio. Follow `plan.md` in order. |
| Member 2 | `src/backend/`, `tests/backend/` | Atlassian product clients, authorization and source revision checks, snapshots, engine, UI resolvers, and approved Jira writes. |
| Member 3 | `src/frontend/`, `tests/frontend/` | React issue panel, Forge Bridge, analysis and simulation views, and explicit approval UI. Build assets into `dist/frontend`. |
| Member 4 | `tests/support/`, `tests/integration/`, `tests/setup.ts`, `vitest.config.ts` | Test doubles and fixtures, sanitized observability, integration checks, and authorized deployment coordination. |
| Shared | `src/shared/`, `src/index.ts`, `manifest.yml`, npm and TypeScript configuration | Coordinate changes to DTOs, endpoint names, composition, manifest keys, and dependency versions in review. |

## Dependency boundaries

- **Frontend → resolver contract.** Member 3 injects an `Invoke<IssuePanelApi>` adapter backed by Forge Bridge. Frontend unit tests can pass a resolver double from `tests/support/mocks.ts`. The browser never imports backend, agent, or Forge server code.
- **Rovo and MCP → agent → backend port.** Member 1 accepts `AgentDependencies` and maps Member 2's authorized services in a single adapter. Forge-specific context is established by server composition for each call and kept outside action arguments. Deny lookups without a verified installation, principal, and current access. Agent code has no commit endpoint.
- **Backend → graph port.** Member 2 accepts `TeamworkGraphProvider`. Member 1 implements it with the caller's permissions. Agree on one look-up per analysis and preserve Jira links as directional evidence of related work. Consumer requirements establish API incompatibilities.
- **Approval → backend resolver only.** Member 3 owns the confirmation interaction. Member 2 must establish approval server-side, verify it binds the caller, analysis, scenario, and selected findings, recheck permissions and source revisions, and handle retries without duplicate Jira writes. An `approvalId` from the browser is an opaque reference and carries no authority by itself. Design approval issuance and storage with Members 2 and 3 before wiring the commit endpoint.
- **Shared contracts** use plain TypeScript with no Forge or React imports. They describe allowed wire data and injectable behavior. Validate untrusted input and service output at runtime in the owning adapter. Verify finding membership and evidence visibility on each read. Treat transient analyses as `analysisId: null` and require a retrievable snapshot for follow-up actions.
- **Composition** belongs in the eventual `src/index.ts` Forge entry point and frontend entry point. Keep imports of live SDK adapters separate from testable factories. Mock ports explicitly in unit tests. The shared mocks fail on unconfigured service calls.

## Forge draft and zero-cost constraints

The draft manifest reserves module keys and function names. The real App ID, Forge handler exports, the prompt, built panel assets, and any additional least-privilege backend scopes are deployment prerequisites. Member 4 coordinates their integration after owners supply the files and verify current permissions. Forge lint on the complete app and live Atlassian tests are later gates.

Develop locally with mocks and synthetic data. The hosted design uses Forge functions and static assets, Jira and Confluence APIs, Teamwork Graph, and Rovo. Do not add remotes, external egress, third-party model APIs, external storage, paid infrastructure, or external MCP clients. Keep local checks credential-free. Before any shared test installation, Member 4 must verify that tenant entitlements and usage can stay within free allowances. Leave hosted testing off where zero cost cannot be enforced. Atlassian-hosted usage can incur charges above the free allowance. [Forge platform limits and usage](https://developer.atlassian.com/platform/forge/platform-quotas-and-limits/)

## Parallel development

Build and test under your assigned paths. Coordinate shared changes through small reviews before wiring each adapter. Run `npm run check` before handing off, or run a focused suite with `npm test -- tests/agent` once the suite has tests. Member 4 owns cross-module smoke tests and keeps tenant verification separate from unit test results.
