# BlastRadius architecture

The [Forge manifest](../manifest.yml) binds the Jira issue panel, Radius agent, and MCP tools to exports in [`src/index.ts`](../src/index.ts). The [root README](../README.md) shows the runtime architecture and review state diagrams.

## Request paths

| Entry point | Runtime path |
| --- | --- |
| Jira issue panel | Vite serves built Custom UI assets from `dist/frontend`. Forge Bridge invokes `panelResolver.ts`, which validates context and payload and calls the typed issue-panel adapter. |
| Radius in Rovo | The manifest exposes five `GET` actions. Each establishes caller and installation context, validates input, and invokes an authorized backend port or the Graph provider. |
| Rovo MCP | The manifest reuses four of the Radius action definitions under `blastradius-mcp`. |
| Backend | `forgeRuntime.ts` injects Forge KVS and the viewer-scoped Graph transport. `composeBackend` connects services, product clients, storage, and the public-surface adapters. |

## Analysis and persistence

1. The context service resolves the Jira issue and its project's configuration, gathers contract and consumer inputs, reads configured Confluence pages, and retrieves related Jira work.
2. The pipeline evaluates API regressions and policy rules, propagates potential effects across declared service dependencies, and returns findings, bounded graphs, evidence, risk, and coverage.
3. The panel analysis service saves the result and input snapshot in Forge KVS. Subsequent snapshot reads re-authorize the issue and cited Confluence and related-work evidence. Freshness-sensitive operations also check issue revision, evidence revisions, and project configuration.
4. Counterfactual simulations use the stored input snapshot and a cloned contract candidate. The panel persists its simulation record. Radius and MCP run through the read-only port.

## Authorization and writes

- Jira, Confluence, and Teamwork Graph access uses the viewer's Forge identity. The issue panel validates the signed-in account and installation cloud. Radius and MCP validate the caller and require a single unambiguous cloud for the installation.
- Saving project configuration requires Jira `ADMINISTER_PROJECTS`. Configuration is stored by project within the installation.
- Preparing mitigation in the panel creates an approval only when there are tasks and the viewer has `CREATE_ISSUES` in the destination project. The approval binds the account, analysis, optional scenario, destination, and eligible task IDs.
- The panel confirmation submits the approval reference and selected task IDs. The backend checks the binding, expiry, and selection, then atomically reserves the approval for one submission. Task creation rechecks access and freshness and uses per-task operation records to handle retries and uncertain Jira responses.
- The Rovo and MCP action port has read and counterfactual operations; Radius's mitigation action returns a preview for review in Jira.

## Dependency boundaries

The browser imports the shared wire contracts and uses an injectable client for panel operations. Backend engines accept typed context and can run independently of Forge, REST, and KVS. Backend and agent adapters translate between internal domain models and [shared DTOs and ports](../src/shared). Teamwork Graph maps viewer-visible Jira relationships as separate context; service impact paths come from configured dependencies and consumer findings.
