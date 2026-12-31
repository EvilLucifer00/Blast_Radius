# BlastRadius

BlastRadius is an Atlassian Forge app for reviewing proposed API changes inside Jira. It identifies consumer regressions, traces downstream impact, cites contract and policy evidence, and lets reviewers compare safer alternatives before deciding which mitigation tasks to create.

For example, renaming `amount` to `total_amount` in a payment response can break consumers that still require `amount`. The FinPay demo shows those findings alongside potentially affected downstream services and the applicable Confluence compatibility policy.

## Review a change

1. Open **BlastRadius** on a Jira issue in a configured project. Edit the candidate contract and select **Analyze impact**.
2. Use **Overview**, **Impact map**, and **Evidence** to inspect the score, trace directed dependencies, and open the sources behind individual findings.
3. In **Simulate**, restore removed response fields, restore original field types, or restore the baseline. Compare resolved, remaining, and introduced findings against the saved review.
4. In **Mitigation**, preview tasks for the original proposal or the selected alternative. Select the tasks to create and explicitly confirm in the panel.
5. Use **Radius** to investigate the saved review in Rovo. The **BlastRadius Engineering Tools** MCP module exposes four investigation tools to supported consumers.

## Architecture

```mermaid
flowchart LR
    JiraPanel["Jira issue panel<br/>React Custom UI"]
    Radius["Radius<br/>Rovo agent"]
    MCP["BlastRadius Engineering Tools<br/>Rovo MCP"]
    subgraph Forge["Forge · Node.js 22"]
        Resolver["Issue panel resolver"]
        Agent["Read-only action handlers"]
        Services["Backend services and authorization"]
        Engines["Deterministic analysis engines"]
        Graph["Teamwork Graph provider"]
        Storage["Forge KVS"]
        Resolver --> Services
        Agent --> Services
        Agent --> Graph
        Services --> Engines
        Services --> Graph
        Services --> Storage
    end
    JiraPanel -->|Forge Bridge| Resolver
    Radius -->|Five GET actions| Agent
    MCP -->|Four GET tools| Agent
    Services -->|Viewer context| Jira["Jira REST"]
    Services -->|Viewer reads| Confluence["Confluence REST"]
    Graph -->|Viewer reads| TG["Teamwork Graph"]
```

Jira and Confluence supply work items and versioned evidence. Forge KVS stores project configuration, saved analyses, panel simulations, approvals, and task creation records. The manifest configures five scopes and no external egress. Project configuration requires `ADMINISTER_PROJECTS`. The [architecture guide](docs/architecture.md) explains composition and authorization boundaries. The [privacy policy](PRIVACY.md) lists the stored data and scopes.

## Review state

```mermaid
stateDiagram-v2
    state "Proposal ready" as Draft
    state "Saved review available" as Review
    state "Alternative evaluated" as Alternative
    state "Preview ready for confirmation" as Preview
    state "Submitting selected tasks" as Submitting
    state "Creation outcome" as Outcome
    state "Review needs reanalysis" as Stale

    [*] --> Draft: Load configured baseline
    [*] --> Review: Open authorized saved review
    Draft --> Review: Analyze and save
    Review --> Alternative: Simulate a preset
    Review --> Preview: Prepare original proposal
    Alternative --> Preview: Prepare selected alternative
    Preview --> Preview: Dismiss confirmation
    Preview --> Submitting: Confirm selected tasks
    Submitting --> Outcome: Report created, failed, or unknown
    Preview --> Stale: Approval expires
    Review --> Stale: Edit proposal or detect stale sources
    Stale --> Review: Analyze and save again
```

Simulation and mitigation require a saved review. Task creation requires Jira `CREATE_ISSUES` permission and a single-use approval bound to the viewer, analysis, candidate scenario, and allowed tasks. The approval expires after 10 minutes. The backend rechecks access and source freshness before creating and linking tasks.

## Interpreting results

- The **0–100 risk score** is a weighted engineering heuristic. Contract, dependency, decision, incident, testing, and conflict factors contribute up to 30, 20, 20, 15, 10, and 5 points respectively. Missing factors appear in the coverage details.
- **Consumer contracts** establish compatibility findings. Declared service dependencies trace potential downstream effects. **Related Jira work** provides investigation context. Eligible Teamwork Graph failures can fall back to visible Jira issue links while retaining incomplete Graph coverage.
- **Simulations** evaluate a cloned candidate against the saved evidence. Review coverage and source revisions alongside the score delta before acting on a result.

## Local development

Use Node.js 22 (`>=22.12 <23`) and npm 10 or later. Run from the repository root.

```sh
npm ci
npm run check
npm run build
```

`npm run check` runs TypeScript and Vitest. `npm run build` produces the Jira Custom UI resource in `dist/frontend`. The [frontend guide](src/frontend/README.md) includes the local mock preview. For hosted setup, Forge lint, and demo verification, follow the [demo and release guide](docs/demo-and-release.md).

## Repository guide

| Path | What it contains |
| --- | --- |
| [`src/frontend/`](src/frontend/README.md) | Jira issue panel, review workflow, Forge Bridge, and local mock |
| [`src/backend/`](src/backend/README.md) | Analysis engines, integrations, authorization, storage, and mitigation |
| [`src/agents/`](src/agents/README.md) | Radius actions, runtime validation, and MCP tool mapping |
| [`src/integrations/teamwork-graph/`](src/integrations/teamwork-graph/README.md) | Viewer-scoped related-work queries and relationship mapping |
| [`src/shared/`](src/shared) | Transport types and injectable ports |
| [`tests/`](tests/README.md) | Unit, integration, and local browser checks |
| [`docs/`](docs/README.md) | Architecture, API reference, demo evidence, and release instructions |
