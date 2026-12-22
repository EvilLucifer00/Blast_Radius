# BlastRadius Privacy Policy

**Effective date:** December 22, 2026  
**App:** BlastRadius (Atlassian Forge app ID `bd89e183-c93d-41f5-9eb5-43586df60ff0`)  
**Repository & support:** https://github.com/EvilLucifer00/Blast_Radius/issues

## 1. Where BlastRadius runs

BlastRadius is built entirely on **Atlassian Forge** (`nodejs22.x`) and is eligible for the **Runs on Atlassian** program. All compute and storage remain inside Atlassian's Forge platform. BlastRadius has **no external backend servers, no external databases, no third-party AI/LLM inference APIs, no external analytics, and no configured egress URLs**.

## 2. Permissions (OAuth scopes)

BlastRadius requests only the scopes declared in `manifest.yml`:

- `read:jira-work` — read viewer-accessible Jira issues, fields, and issue links for impact analysis and authorization checks.
- `write:jira-work` — create and link mitigation tasks **only after** explicit human review and approval in the BlastRadius UI. Rovo/MCP actions are read-only.
- `read:page:confluence` — read configured Confluence pages containing API contracts, consumer requirements, and architecture decisions.
- `read:graph:issue:jira` — query viewer-visible Jira work-item relationships through the Atlassian Teamwork Graph API.
- `storage:app` — store project configuration, analysis snapshots, simulations, mitigation task creation state, and short-lived approval records inside Atlassian Forge storage (`@forge/kvs`).

## 3. Data BlastRadius stores in Forge storage

BlastRadius stores the following inside Atlassian-managed Forge KVS (scoped to each site and environment):

1. **Project configuration** — service definitions, dependency edges, component mappings, Confluence page IDs, test evidence metadata, exceptions, and any configured inline contracts, consumers, or decisions.
2. **Analysis results and snapshots** — risk scores, findings, evidence references, baseline/proposed contracts, and `AnalysisContext` snapshots derived from Jira issues and Confluence pages. Snapshots may include the Jira issue's `assigneeId` (an Atlassian `accountId`) and are stored **without an automatic TTL (longer than 24 hours)** so saved reviews, simulations, and authorization rechecks continue to work. If a snapshot exceeds 200 KiB, `descriptionText` is omitted before saving.
3. **Simulation results** — saved counterfactual scenario comparisons tied to an analysis ID.
4. **Short-lived mitigation approval records** — when a user previews mitigation tasks, BlastRadius stores an approval record containing the approving user's `accountId`, analysis ID, destination project key, optional scenario, and approved task IDs. These records expire automatically after **10 minutes**.
5. **Mitigation task creation records** — idempotency/state records used to prevent duplicate Jira task creation during confirmed writes.

## 4. Personal data declaration

BlastRadius declares **Yes** for storing personal data in the Atlassian Developer Console because saved analysis snapshots persist Jira `assigneeId` (Atlassian `accountId`) references in Forge KVS without a TTL shorter than 24 hours. BlastRadius does **not** copy or store user emails, passwords, or personal profiles outside Atlassian.

## 5. Logging

BlastRadius emits sanitized operational logs inside Forge (operation name, request ID, duration, outcome, counts, safe error codes, and GraphQL error classifications/trace IDs). Raw chat prompts, issue descriptions, document contents, credentials, and raw upstream error bodies are not intentionally logged.

## 6. Security and access control

- All Jira, Confluence, and Teamwork Graph reads execute under the calling user's Atlassian context (`asUser()`).
- Saved analyses, evidence, and linked Jira issues are re-authorized on subsequent reads. If a viewer loses access to a referenced Jira issue or Confluence page, BlastRadius fails closed.
- Only users with `ADMINISTER_PROJECTS` permission can update project configuration.
- Only users with `CREATE_ISSUES` permission and an unexpired approval bound to their own `accountId` can commit mitigation tasks.

## 7. Data retention, deletion, and contact

- Approval records expire automatically after **10 minutes**.
- Uninstalling BlastRadius from an Atlassian site removes the app's access to that site.
- Site or project administrators who want assistance, data questions, or removal requests can contact the maintainers through https://github.com/EvilLucifer00/Blast_Radius/issues.

## 8. Changes to this policy

Updates to this policy will be committed directly to this file in the repository alongside any corresponding manifest or storage changes.
