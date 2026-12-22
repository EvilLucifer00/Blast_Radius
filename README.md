# BlastRadius

**Investigate API changes before they ship — directly inside Jira, Confluence, Teamwork Graph, Rovo, and MCP.**

BlastRadius is a native **Atlassian Forge** app (`nodejs22.x`, **Runs on Atlassian** eligible) that analyzes proposed API changes, maps confirmed breaking consumers and potential downstream impact, cites Confluence contracts and ADRs, simulates safer alternatives, and keeps humans in control of every Jira write.

> When someone opens a ticket like *"rename `amount` to `total_amount` on `POST /payments`"*, it looks harmless in isolation. BlastRadius catches the exact breaking consumers (`checkout-service`, `mobile-service`, `refund-service`), the downstream blast radius (`order-service`, `invoice-service`, `notification-service`), and the violated Confluence policy (`ADR-017`) before anything ships.

## Key Features

- **Impact Analysis & Overview** — Deterministic weighted engineering heuristic (`0–100`) across Contract (`30`), Dependency (`20`), Decision (`20`), Incident (`15`), Testing (`10`), and Conflict (`5`), paired with recommendation status and explicit coverage warnings.
- **Interactive Impact Map (Dagre)** — Visualizes the source service, confirmed direct breaks, potential transitive impacts, directed propagation paths, and **Related Jira work** from Atlassian **Teamwork Graph** (with graceful fallback to viewer-visible Jira issue links when needed).
- **Evidence & ADR Provenance** — Cites provider contracts, consumer expectations, Jira issue links, and live Confluence pages (such as `ADR-017` Backward Compatibility Policy). Saved snapshots are re-authorized on subsequent reads and fail closed if viewer access is lost.
- **Counterfactual Simulation** — Safely compare alternatives (e.g., `RESTORE_REMOVED_FIELDS`, `RESTORE_ORIGINAL_TYPES`, `RESTORE_BASELINE`) on a cloned contract against the same evidence revisions, showing resolved, remaining, and introduced findings.
- **Human-Approved Mitigation** — Previews concrete follow-up Jira tasks tied to a saved analysis ID. Creating tasks requires `CREATE_ISSUES` permission, explicit human confirmation in the UI, a 10-minute approval record bound to the caller's `accountId`, and idempotency protection.
- **Radius Rovo Agent** — Native `rovo:agent` (`radius-agent`) with five read-only `GET` actions: `investigate-change`, `discover-related-work`, `get-regression-evidence`, `simulate-change`, and `prepare-mitigation`.
- **Reusable MCP Server** — Exposes `rovo:mcp` (`blastradius-mcp`, *BlastRadius Engineering Tools*) with the **four** read-only investigation tools (`prepare-mitigation` stays inside Radius for least privilege).

## Architecture & Runs on Atlassian

BlastRadius runs entirely on Atlassian Forge with **no external backend servers, no external databases, no third-party LLM API keys, no external analytics, and no configured egress URLs**.

- **App ID:** `ari:cloud:ecosystem::app/bd89e183-c93d-41f5-9eb5-43586df60ff0`
- **Runtime:** `nodejs22.x`
- **Minimal OAuth scopes (5):**
  - `read:jira-work` — read viewer-accessible Jira issues, fields, and links
  - `write:jira-work` — create/link mitigation tasks only after explicit human approval in the UI
  - `read:page:confluence` — read configured Confluence contract, consumer, and decision pages
  - `read:graph:issue:jira` — query viewer-visible Jira relationships via Teamwork Graph
  - `storage:app` — store config, snapshots, simulations, idempotency records, and 10-minute approvals in `@forge/kvs`
- **Access control:** All Jira, Confluence, and Teamwork Graph reads run under `asUser()`. Project configuration updates require `ADMINISTER_PROJECTS`.

See [docs/architecture.md](docs/architecture.md) for module ownership, dependency boundaries, and composition details.

## Honest Caveats

- The risk score (e.g., `65/100`) is a deterministic engineering heuristic, **not** an outage probability.
- Simulations (e.g., `65 → 0`) are counterfactual — they do not edit code, deploy services, or satisfy elapsed deprecation cycles.
- Linked Jira issues provide investigation context, not proof of a runtime dependency or production failure.
- If Teamwork Graph returns transient or unsupported errors during tenant indexing, BlastRadius falls back to viewer-visible Jira issue links (`source: "JIRA"`) while keeping `TEAMWORK_GRAPH` coverage honestly marked incomplete/partial.
- Radius and MCP tools are strictly read-only; mitigation tasks are created only after explicit human approval in the BlastRadius UI.

## Local Setup & Verification

Use **Node.js 22.x** (`>=22.12 <23`) and **npm 10+**.

```sh
npm ci
npm run check   # tsc --noEmit + vitest run (8 test files, 78 tests)
npm run build   # builds the Jira issue panel into dist/frontend
forge lint      # requires @forge/cli
```

Local tests use synthetic data and injected dependencies. Hosted verification requires authorized Forge deployment and Jira/Confluence site access.

## Documentation & Links

- [Demo and release guide (judge setup)](docs/demo-and-release.md)
- [Confluence demo evidence JSON blocks](docs/demo-confluence-evidence.md)
- [Demo video script (5-min & 3-min cuts)](docs/demo-video-script.md)
- [Module ownership and architecture](docs/architecture.md)
- [Remaining tasks & handoff plan](docs/remaining-plan.md)
- [Privacy policy](PRIVACY.md)
- [Original Member 1 implementation plan](plan.md)
