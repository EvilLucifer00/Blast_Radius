# Test suites

Run `npm run check` from the repository root for TypeScript and the full Vitest suite. Run a subset with `npm test -- tests/<directory>`.

| Directory | Coverage |
| --- | --- |
| [`agent/`](agent) | Radius actions, Forge invocation context, SDK adapter, and read-only behavior |
| [`backend/`](backend) | Analysis engines, product adapters, storage, authorization, and mitigation |
| [`frontend/`](frontend) | Panel transport and contract checks, plus a separate browser harness |
| [`integration/`](integration) | Shared contracts and scaffold wiring |
| [`teamwork-graph/`](teamwork-graph) | Query pagination, relationship direction, bounds, and partial results |

For the browser smoke test, provide the executable for an installed Chromium browser. The harness starts a loopback Vite server and uses an isolated browser profile.

```sh
node tests/frontend/browser.mjs "<path-to-chromium-executable>"
```

The automated suites use synthetic inputs. Hosted Jira, Confluence, Rovo, and MCP checks are in the [demo and release guide](../docs/demo-and-release.md).
