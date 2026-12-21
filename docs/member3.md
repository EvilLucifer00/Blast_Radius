# Member 3 handoff

The existing Jira module `blastradius-issue-panel` uses resource `issue-panel` at `dist/frontend` and function `issue-panel-resolver` → `index.handler`. The frontend lives in `src/frontend`, with tests in `tests/frontend`. The current branch was left as found.

| UI capability | Existing wire contract in src/shared/api.ts | Owner and outstanding work |
| --- | --- | --- |
| Issue identity | Forge view context extension.issue.key | Member 2 must provide authorized issue title, proposal/seeding and eligibility independently of a saved snapshot. No context resolver is declared. |
| Latest saved review | getLatestAnalysis({ issueKey }) → Observation<Snapshot or null> | Member 2 must export and implement the handler. |
| Analyze | analyzeChange({ proposal }) → Observation<Snapshot> | Member 2 owns authorization, draft limits and scoring. Snapshot needs graph, path and timestamps for corresponding UI sections. |
| Finding evidence | getEvidence({ analysisId, findingId }) → Observation<EvidenceResult> | Member 2 owns access, source paths, decision evaluation and test freshness. |
| Alternative | simulateChange({ analysisId, scenario }) → Observation<Simulation> | Member 2 owns same-snapshot checks and result; current DTO returns results/deltas without an alternative contract. |
| Preview | prepareMitigation({ analysisId, scenario? }) → Observation<Preview> | Current preview is read-only and has no stable task IDs, expiry or server approval token. |
| Commit | commitMitigation({ analysisId, scenario?, findingIds, approvalId }) → Observation of created issue keys | Live writes disabled pending durable server approval issuance, grants, revision checks, deduplication and partial/unknown reporting. |
| Native Radius | type forge, agentKey radius-agent, agentName Radius | Member 1 must verify access to UI-produced snapshots on the designated installation. Prompt includes validated issue, current saved analysis and optionally finding IDs. |

These are handoff notes for Members 1, 2 and 4. No live endpoint or teammate agreement is assumed.


## Local commands

Run from the repository root. Mock mode requires Vite development mode and an explicit mode argument.

~~~powershell
node node_modules/vite/bin/vite.js --mode mock --host 127.0.0.1
npm run typecheck
npm test
npm run build:frontend
node tests/frontend/browser.mjs 'C:/Program Files/Google/Chrome/Application/chrome.exe'
git diff --check
~~~

The browser test uses an isolated Chromium profile and loopback Vite server. On the managed Windows shell, Chromium's crash handler required an escalated launch. Tests use Vitest and a local Chromium harness. The npm registry was unavailable, so the map uses local SVG with a scrollable viewport, zoom controls and a keyboard-operable list. The diagram caps display at 80 nodes and 150 edges and provides incremental lists for retrieved records. No manifest CSP change was made. Native source opening and Rovo use the installed Forge Bridge types. [Forge Router](https://developer.atlassian.com/platform/forge/apis-reference/ui-api-bridge/router/) · [Forge Rovo](https://developer.atlassian.com/platform/forge/apis-reference/ui-api-bridge/rovo/) · [Forge View](https://developer.atlassian.com/platform/forge/apis-reference/ui-api-bridge/view/)

## Local behavior

- The FinPay fixture is synthetic and labeled throughout the session. The mock serves predeclared evaluations for the source proposal and three presets. Custom drafts can be edited and validated. Evaluation of custom drafts needs Member 2's engine. Strict-consumer and partial creation variants are available in the tests.
- Production boots through Forge Bridge. Source links use validated Jira keys or an authorized Confluence page path. The current shared evidence DTO has no path, excerpt, decision status, retrieval date or fixture metadata.
- The production adapter uses the canonical snapshot and read-only preview contracts. Graph and alternative contract display require additional wire fields from Member 2. Hosted candidate editing and starting a draft require an authorized proposal source and editing capability. The current adapter can rerun the stored proposal from a snapshot.
- Confirmation sends preview identity, selected IDs and a per-confirmation UUID to the injected client. The panel locks repeated submissions and ambiguous outcomes for that saved analysis. Live approval is disabled pending the server contract.

## Live status

| Check | Status | Owner / needed evidence |
| --- | --- | --- |
| Installed Jira panel, host context, CSP, resize and theme | BLOCKED | Member 4 needs the registered development app, installation and authorized smoke run. |
| Snapshot, authoritative risk and source authorization | BLOCKED | Member 2 must implement and export the declared resolver. |
| Graph, provenance, decision history and Confluence route | BLOCKED | Member 2 must supply wire data. Member 4 verifies Jira, TWG and Confluence on the test site. |
| Simulation and exact returned candidate | BLOCKED | Member 2 must supply the same-snapshot simulation and candidate contract. |
| Radius sidebar, real tool calls and snapshot continuity | BLOCKED | Members 1 and 4 must verify the installed agent with Member 2's saved snapshot. |
| Preview and approved Jira task creation | BLOCKED | Member 2 must issue and verify durable approvals, check permissions and freshness, and implement idempotency and result reconciliation. Member 4 coordinates the authorized write smoke check. |

Smoke order is panel, authorized proposal and saved analysis, directed graph and source navigation, alternative, Radius grounded in the saved analysis, preview and cancel, then authorized single-task creation and returned key verification. Repeat on a restricted user and narrow host panel where available. No Forge registration, deployment, installation or live Jira write was performed.

## Verification

- `npm run check` passed strict TypeScript and all 47 tests in 6 files, including 16 frontend tests.
- Chromium passed the complete FinPay flow, keyboard tabs and dialog focus restoration, dark mode, and the dependency map at 1200, 760 and 420 CSS pixels. The injected browser harness passed missing-context recovery, draft validation and reset, issue and evidence races, stale preview invalidation, exact candidate selection, cancel with zero writes, duplicate confirmation prevention, mixed task results and access-loss clearing. No external requests or uncaught runtime exceptions were reported in either mock browser case.
- The normal Vite build and a production build with both mock indicators enabled passed. Both generated the same relative asset names in `dist/frontend/index.html`. The flagged build contained no fixture sentinel, demo issue/task keys, mock banner or mock client chunk. Output is approximately 475 kB before gzip including CSS. Rollup reported two upstream Zod pure-annotation warnings.
- `git diff --check` passed. Member 3 changes are confined to `src/frontend/`, `tests/frontend/` and this handoff. The supplied untracked plan remains as provided.

- Forge CLI 16.2.0 lint ran using Node 24.22.3 with process-local telemetry disabled. It stopped with "Invalid app details in the manifest.yml file" because the shared draft has no registered app ID. Member 4 owns that prerequisite. The available default Node 23.10.0 ran the local checks and is outside the project's declared Node 22 range.
