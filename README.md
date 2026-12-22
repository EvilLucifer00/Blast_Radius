# BlastRadius

Shared TypeScript workspace for an Atlassian Forge app that investigates Jira API changes. See [module ownership and architecture](docs/architecture.md) and the [Member 1 implementation plan](plan.md).

## Local setup

Use Node.js 22.12 or newer within the 22.x line and npm 10 or newer. From the repository root, run `npm ci` to install locked dependencies and `npm run check` for typechecking and tests. Run `npm run build` (or `npm run build:frontend`) to generate the Jira panel resource in `dist/frontend`.

Local tests use synthetic data and injected dependencies. The manifest identifies the registered shared Forge app. Hosted verification requires the issue-panel resolver export and authorized backend services for the panel and Radius actions.
