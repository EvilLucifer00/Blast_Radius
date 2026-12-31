# Analysis backend

The backend collects viewer-authorized context, evaluates proposed API contracts, stores review data in Forge KVS, and creates Jira mitigation tasks after panel confirmation.

## Code map

| Path | Responsibility |
| --- | --- |
| [`panelResolver.ts`](panelResolver.ts), [`forgeRuntime.ts`](forgeRuntime.ts), [`index.ts`](index.ts) | Forge request validation and dependency composition |
| [`services/`](services) | Project configuration, evidence collection, analysis, authorization, simulation, and mitigation |
| [`engines/`](engines) | Deterministic contract, dependency, policy, evidence, risk, and simulation logic |
| [`integrations/`](integrations), [`repositories/`](repositories) | Jira and Confluence clients, Graph port, KVS storage, and atomic reservations |
| [`adapters/`](adapters), [`validators/`](validators) | Panel and agent DTO mapping and runtime schema validation |
| [`resolvers/`](resolvers), [`actions/`](actions) | Internal handler factories used by backend callers and tests |

## Evidence and analysis

The project configuration declares services, dependency edges, API contracts, consumer expectations, and references to Confluence pages. The context service reads JSON blocks from those pages with `kind` set to `contract`, `consumer`, or `decision`. See the [configuration shape](../../docs/api-contracts.md#3-saveconfiguration-requires-administer_projects) and [FinPay evidence examples](../../docs/demo-confluence-evidence.md).

Contracts support flat request and response field dictionaries. A rename appears as a field removal and addition. Consumer regression checks compare the baseline and candidate, and service dependency paths propagate potential impact from affected consumers. Related Jira work keeps its Jira or Teamwork Graph provenance. Unavailable inputs and missing risk factors are reflected in coverage.

The service stores analysis results and their input snapshots. Freshness-sensitive reads recheck the Jira issue, cited sources, and configuration before using those inputs. A simulation applies a candidate to a copy of the saved evidence context and compares finding fingerprints to report resolved, remaining, and introduced findings.

## Mitigation

The deployed panel uses `prepareMitigation` and `commitMitigation`. Preview generation determines eligible tasks for the saved proposal or selected preset. If Jira permits creation, the backend issues a viewer-bound approval for 10 minutes. On commit, it validates selected IDs, consumes the approval atomically, and creates or links issues using deterministic per-task operation IDs. Results distinguish confirmed creation, failures such as incomplete linking, and uncertain Jira outcomes.

The [API reference](../../docs/api-contracts.md) distinguishes the deployed panel contract from internal handlers.

## Verify

```sh
npm test -- tests/backend
npm run typecheck
```

The suite uses injected product transports and storage. See the [release guide](../../docs/demo-and-release.md) for hosted configuration and verification.
