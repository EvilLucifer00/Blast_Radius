# BlastRadius Backend Decisions Log

This document records repository inspection findings (Task A1), architectural choices made while implementing Member 2's backend inside `src/backend/`, and integration notes for Members 1, 3, and 4.

## A1 Repository Inspection (2026-12-22)

### Existing Repository Layout & Ownership
- `plan.md` in the repository root is **Member 1's plan**, not Member 2's plan. It is left unmodified. Member 2's task checklist is tracked at the bottom of this file.
- `docs/architecture.md` assigns:
  - Member 1: `src/agents/`, `src/integrations/teamwork-graph/`, `resources/agents/`, `tests/agent/`, `tests/teamwork-graph/`
  - Member 2: `src/backend/`, `tests/backend/`
  - Member 3: `src/frontend/`, `tests/frontend/`
  - Member 4: `tests/support/`, `tests/integration/`, `tests/setup.ts`, `vitest.config.ts`
  - Shared: `src/shared/`, `src/index.ts`, `manifest.yml`, `package.json`, `tsconfig.json`
- User constraint: **"do only the backend part inside src/backend folder. Get some reference from fromend folder for api,structure etc"**.
  - All Member 2 implementation lives strictly inside `src/backend/`.
  - All Member 2 tests live strictly inside `tests/backend/`.
  - No edits are made to `src/agents/`, `src/frontend/`, `src/integrations/teamwork-graph/`, `src/shared/`, `src/index.ts`, `manifest.yml`, `package.json`, `tsconfig.json`, or `plan.md`.

### Existing Dependencies & Runtime
- Node.js runtime: `v22.22.0` (`package.json` requires `>=22.12 <23`; `manifest.yml` declares `nodejs22.x`).
- `manifest.yml` already has:
  - App ID: `ari:cloud:ecosystem::app/bd89e183-c93d-41f5-9eb5-43586df60ff0`
  - Module `jira:issuePanel` (`blastradius-issue-panel`) pointing to function `issue-panel-resolver` (`index.handler`)
  - Five Rovo actions + `rovo:agent` (`radius-agent`) + `rovo:mcp` (`blastradius-mcp`)
  - Scope: `read:graph:issue:jira` (needs backend scopes merged by human/shared PR: `read:jira-work`, `write:jira-work`, `read:page:confluence`, `storage:app`).
- `package.json` already has:
  - `@forge/api`: `8.6.1`
  - `@forge/bridge`: `^5.0.0`
  - `@forge/resolver`: `^1.6.0`
  - `zod`: `^4.0.0`
  - `typescript`: `~5.9.3`
  - `vitest`: `^3.2.6`
  - `@types/node`: `^22.0.0`
- **Gap:** `@forge/kvs` is not yet listed in `package.json`. Because `package.json` is outside Member 2's edit boundary for this task, `src/backend/repositories/kvs.interface.ts` defines a clean `KeyValueStore` port matching Forge KVS (`get`, `set` with `keyPolicy: "FAIL_IF_EXISTS"`, `delete`, prefix `query`). An adapter wiring `@forge/kvs` should be connected when `@forge/kvs` is installed in `package.json`.
- `npm ci --offline` installed all 191 locked packages cleanly into `node_modules/`.
- `forge` CLI is available locally at `/Users/brihans-macbook-m4/.nvm/versions/node/v22.22.0/bin/forge`.

### TypeScript Configuration
- Existing `tsconfig.json` enforces: `strict: true`, `noUncheckedIndexedAccess: true`, `exactOptionalPropertyTypes: true`, `noImplicitOverride: true`, `isolatedModules: true`, `verbatimModuleSyntax: true`, `noEmit: true`.
- As documented in `docs/member1.md`, `@forge/api@8.6.1` declarations have a conflict under `exactOptionalPropertyTypes: true`. We mirror Member 1's pattern with a narrow JS boundary at `src/backend/integrations/forgeSdk.js` + `src/backend/integrations/forgeSdk.d.ts`, keeping strict TypeScript everywhere else.

### Zod v4 Notes
- Installed Zod is `^4.0.0`.
- All schemas use Zod v4 APIs (`z.strictObject`, `z.record(keySchema, valueSchema)`, `z.enum`, `z.discriminatedUnion`) and pass through `stripUndefined` so validated outputs satisfy `exactOptionalPropertyTypes: true` and plain JSON rules.

### Compatibility with Member 1 & Member 3
- **Member 1 (`src/shared/ports.ts` & `src/agents/backendAdapter.ts`)**:
  - `src/backend/adapters/member1.adapter.ts` implements `BackendPort` and adapts Member 1's `TeamworkGraphProvider` (`getRelatedWorkItems` returning `RelatedWorkResult`) into Member 2's backend context.
  - Because `src/shared/models.ts` uses lowercase `Severity` (`"critical" | "high" | "medium" | "low"`) while Member 2's domain model uses uppercase (`"CRITICAL" | "HIGH" | "MEDIUM" | "LOW"`), conversions are isolated inside `src/backend/adapters/`.
- **Member 3 (`src/shared/api.ts` & `src/frontend/forgeClient.ts`)**:
  - `src/frontend/forgeClient.ts` expects `IssuePanelApi` resolver keys: `getLatestAnalysis`, `analyzeChange`, `getEvidence`, `simulateChange`, `prepareMitigation`, `commitMitigation`, returning `Observation<T>` envelopes.
  - Member 2's spec defines `ApiResponse<T>` resolvers: `getIssueContext`, `getConfiguration`, `saveConfiguration`, `analyzeChange`, `getAnalysis`, `getImpactGraph`, `getFindingEvidence`, `simulateChange`, `prepareMitigation`, `createMitigationTasks`, `getHistory`, `loadDemo`.
  - Both are supported cleanly: `src/backend/resolvers/index.ts` exports Member 2's canonical resolvers, and `src/backend/adapters/issuePanel.adapter.ts` exposes an `IssuePanelApi`-compatible handler factory for `src/index.ts` wiring.

## Design Decisions

1. **Nested contract fields**: Rejected with `AppError("INVALID_CONTRACT")` by inspecting raw `request`/`response` records before Zod parsing, enforcing flat dictionaries, field name length 1–100, safe keys (no `__proto__`, `constructor`, `prototype`), and max 200 fields per section.
2. **Contract diff compatibility rule**: `integer` satisfies expected `number`, not vice versa. Rename = `FIELD_REMOVED` + `FIELD_ADDED`. Baseline vs candidate regression filtering ensures pre-existing consumer failures produce warnings, not new `CONTRACT_BREAK` findings.
3. **Request change handling**:
   - Newly required request field: absent from `sentRequestFields` -> `CONFIRMED` break; present -> no finding; `sentRequestFields` unknown -> `POTENTIAL`.
   - Request field type changed (incompatible): present in `sentRequestFields` -> `CONFIRMED` break; absent -> no finding; unknown -> `POTENTIAL`.
   - Endpoint or method change -> `CONFIRMED` break for every consumer of the contract.
4. **Consumer-less direct dependents**: When a contract change removes, retypes, changes endpoint/method, or tightens (`required: false->true` or `nullable: false->true`), any direct dependent without a `ConsumerContract` receives an `UNKNOWN` finding and a warning, and the `contract` risk factor becomes `null` if no consumer contracts were evaluated.
5. **Impact propagation**: Starts strictly from consumers that received a `CONTRACT_BREAK` finding (CONFIRMED, POTENTIAL, or UNKNOWN). A compatible change affects 0 services even when dependency edges exist in the graph. Transitive downstream services receive `DEPENDENCY_IMPACT` with confidence `POTENTIAL` (never `CONFIRMED`).
6. **Simulation & Scenario presets**: Member 2's `simulateChange` accepts a full replacement `proposedContract` (validated, same `id` and `serviceId`) and `structuredClone`s the stored context so originals are never mutated. The `IssuePanelApi`/`Member 1` adapters also support scenario presets (`RESTORE_REMOVED_FIELDS`, `RESTORE_ORIGINAL_TYPES`, `RESTORE_BASELINE`).
7. **Risk factor calculation**: Exact weights from spec (`contract: 30, dependency: 20, decision: 20, incident: 15, testing: 10, conflict: 5`). P1 factors `incident` and `conflict` are always `null` in P0 and reported in `risk.missing`. Score is `Math.round(sum(weight * value))` over non-null factors.
8. **Storage key & overflow policy**: Keys validated with `KVS_KEY_REGEX`. Serialized limit 200 KiB. If snapshot exceeds 200 KiB, strip `issue.descriptionText` and retry. If result or stripped snapshot still exceeds 200 KiB, return the analysis result with a coverage warning that it was not persisted.
9. **Mitigation idempotency & stale protection**: `operationId` = first 32 hex chars of SHA-256 of `issueKey|fingerprint|destinationProjectKey|type`. State reserved atomically with `FAIL_IF_EXISTS`. Label `br-op-{operationId}` added on Jira issue create; timed-out creates search by label once before reporting `UNCERTAIN`. If linking fails after creation, keep `createdIssueKey` and retry only the link. `STALE_ANALYSIS` returned when Jira `updatedAt` or cited Confluence page version changed.
10. **Authorization**: Every read of stored analysis/snapshot/evidence checks Jira issue visibility and Confluence page visibility for cited Confluence evidence via `api.asUser()`. `saveConfiguration` and `loadDemo` require `ADMINISTER_PROJECTS` permission via `/rest/api/3/mypermissions`.

## Required Shared-File Integration Steps (Outside Member 2's Edit Boundary)

When integrating into the shared app, Member 4 / repo owner should apply:
1. `package.json`: install `@forge/kvs`.
2. `manifest.yml`: add scopes `read:jira-work`, `write:jira-work`, `read:page:confluence`, `storage:app` under `permissions.scopes` (keeping `read:graph:issue:jira`).
3. `src/index.ts`: export `handler` from `./backend/index` (choosing either Member 2 canonical resolver or `issuePanel.adapter` depending on `forgeClient.ts` contract).
4. `src/agents/index.ts`: pass `bindBackend` wired to `createMember1BackendBinder` from `src/backend/adapters/member1.adapter.ts`.
5. `src/backend/repositories/kvs.interface.ts`: wire real `@forge/kvs` client instance in `src/index.ts`.

## Member 2 Task Checklist

**Phase A: foundation**
- [x] A1 Inspect repo; record what exists in `docs/decisions-log.md`
- [x] A2 Dependencies verified offline (`node_modules` installed); scripts/TS/Vitest inspected (no edits to shared configs)
- [x] A3 Types, Zod schemas, errors, config (`src/backend/`)
- [x] A4 `docs/api-contracts.md`

**Phase B: offline engine**
- [x] B1 Fixtures from Section 7
- [x] B2 Graph engine and tests
- [x] B3 Contract engine and tests
- [x] B4 Decision, testing and evidence engines
- [x] B5 Risk engine and pipeline
- [x] B6 Simulation and comparator

**Phase C: Atlassian integration**
- [x] C1 HTTP wrapper, Jira client, ADF
- [x] C2 Confluence client and extraction
- [x] C3 Repository, configuration, authorization
- [x] C4 Context service and orchestrator
- [x] C5 Resolvers and `src/backend/index.ts`

**Phase D: mitigation and actions**
- [x] D1 Previews
- [x] D2 Idempotent create and link
- [x] D3 History and Simulation resolvers
- [x] D4 Action handlers

**Phase E: hand-off**
- [x] E1 Backend README with setup, demo config, Confluence page templates with example JSON
- [x] E2 List of remaining human actions and known limitations
