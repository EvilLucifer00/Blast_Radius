# Jira issue panel

The panel is a React Custom UI resource built by Vite into `dist/frontend`. In Jira, it reads the issue key from Forge Bridge, applies the host theme, and calls the [typed panel API](../shared/api.ts). An authorized project administrator can save project configuration from the panel.

## Run locally

From the repository root, install dependencies with `npm ci`, then run:

```sh
npm exec -- vite --mode mock --host 127.0.0.1
```

Open the URL printed by Vite. The mock uses synthetic FinPay scenarios and predeclared results. It is enabled only in Vite development mode. A production build starts through Forge Bridge inside Jira.

## Code map

| Path | Responsibility |
| --- | --- |
| [`main.tsx`](main.tsx), [`forgeClient.ts`](forgeClient.ts) | Bootstrap, host context, resolver transport, source navigation, and Radius launch |
| [`App.tsx`](App.tsx), [`proposal.tsx`](proposal.tsx) | Project configuration, contract draft, and review tabs |
| [`reviewController.ts`](reviewController.ts) | Issue-scoped request state, draft changes, stale reviews, and candidate selection |
| [`Overview.tsx`](Overview.tsx), [`graph.tsx`](graph.tsx), [`EvidencePanel.tsx`](EvidencePanel.tsx) | Risk and coverage, Dagre impact map with an accessible list, and finding-level evidence |
| [`SimulationPanel.tsx`](SimulationPanel.tsx), [`MitigationPanel.tsx`](MitigationPanel.tsx) | Scenario comparisons, task previews, explicit confirmation, and creation results |

A changed draft clears the panel's evidence, simulation, and preview state for the previous proposal. Simulation and mitigation follow-ups use the current saved analysis. Selecting the original proposal or a simulated alternative changes which findings feed the next preview. The confirmation submits only the selected task IDs and server-issued approval reference through Forge Bridge.

## Verify

```sh
npm test -- tests/frontend
npm run build:frontend
```

See the [test guide](../../tests/README.md) for the Chromium smoke test and the [demo guide](../../docs/demo-and-release.md) for Jira verification.
