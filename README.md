# BlastRadius

Shared TypeScript workspace for an Atlassian Forge app that investigates Jira API changes. See [module ownership and architecture](docs/architecture.md) and the [Member 1 implementation plan](plan.md).

## Local setup

Use Node.js 22.12 or newer within the 22.x line and npm 10 or newer. From the repository root, run `npm install` for initial dependency resolution if there is no lockfile, or `npm ci` once a lockfile is available. Run `npm run check` for typechecking and tests. Once Member 3 adds the panel entry at `src/frontend/index.html`, run `npm run build:frontend` to build the Forge resource.

Local checks use synthetic data and injected dependencies. A Forge CLI session and Jira credentials are unnecessary for these checks. The draft manifest requires the real shared application ID, implemented handlers, and built assets before hosted verification.
