# BlastRadius Backend (`src/backend/`)

Member 2 backend implementation: pure analysis engines, Atlassian REST integrations, KVS storage repository, authorization, simulation, idempotent Jira mitigation, canonical resolvers, and read-only action handlers.

## Directory Layout

- `shared/` — Domain types (`types.ts`), API envelopes (`contracts.ts`), error codes (`errors.ts`)
- `config/` — Heuristic risk weights (`risk.config.ts`), graph/HTTP/storage limits (`graph.config.ts`), explicit admin-only demo config (`demo.config.ts`)
- `validators/` — Zod v4 schemas rejecting nested contract fields and enforcing KVS key & size limits
- `engines/` — Pure analysis engines (zero Forge imports, zero network, zero storage, zero clock/random calls): `graph`, `contract`, `decision`, `evidence`, `risk`, `simulation`, `pipeline`
- `integrations/` — Shared HTTP wrapper (`http.ts`), ADF helpers (`adf.ts`), Jira REST v3 client (`jira.client.ts`), Confluence REST v2 client (`confluence.client.ts`), `TeamworkGraphProvider` interface + `NullTeamworkGraphProvider`, narrow JS SDK boundary (`forgeSdk.js`)
- `repositories/` — `KeyValueStore` port matching `@forge/kvs` + `storage.repository.ts` (200 KiB overflow guard, key builders, history cursor, atomic `FAIL_IF_EXISTS` reservation)
- `services/` — `authorization`, `configuration`, `context`, `analysis`, `simulation`, `mitigation`
- `resolvers/` — Canonical `ApiResponse<T>` resolvers (12 endpoints documented in `docs/api-contracts.md`)
- `actions/` — Read-only action handlers for Member 1 (no Jira writes; max 10 findings)
- `adapters/` — Bridges to Member 1 (`BackendPort` / `TeamworkGraphProvider`) and Member 3 (`IssuePanelApi`)
- `utils/` — Safe structured logger and deterministic helpers

## Local Setup & Verification

```bash
npm ci
npm run typecheck
npm test -- tests/backend
```

No live Atlassian credentials or Forge deployment are required to run local tests.

## Demo Configuration

Admins can call `loadDemo({ projectKey: "PAY" })` (requires `ADMINISTER_PROJECTS`) to persist the synthetic Section 7 demo configuration:
- Provider: `payment-service` (CRITICAL, Payments Team), contract `payment-api-v1` v1.0, `POST /payments`
- Direct consumers: `checkout-service` (CRITICAL), `refund-service` (HIGH), `mobile-service` (HIGH)
- Downstream: `order-service` (HIGH), `invoice-service` (MEDIUM), `notification-service` (LOW)
- Decision: `ADR-017` (ACTIVE, `BACKWARD_COMPATIBILITY`, HIGH, 2 deprecation cycles)
- Test evidence: `test-payment-v1` covering version `1.0`

## Confluence Page Templates

Embed JSON inside Confluence `codeBlock` nodes. Every block must carry `"kind": "contract" | "consumer" | "decision"` and pass its Zod schema.

### API Contract Block
```json
{
  "kind": "contract",
  "id": "payment-api-v1",
  "serviceId": "payment-service",
  "version": "1.0",
  "endpoint": "/payments",
  "method": "POST",
  "request": {},
  "response": {
    "payment_id": { "type": "string", "required": true },
    "amount": { "type": "number", "required": true },
    "status": { "type": "string", "required": true }
  }
}
```

### Consumer Contract Block
```json
{
  "kind": "consumer",
  "id": "consumer-checkout",
  "consumerId": "checkout-service",
  "providerContractId": "payment-api-v1",
  "expectedResponseFields": { "amount": "number", "status": "string" },
  "allowsAdditionalFields": true,
  "evidenceIds": ["ev-consumer-checkout"]
}
```

### Architecture Decision Block
```json
{
  "kind": "decision",
  "id": "ADR-017",
  "title": "Backward Compatibility Policy",
  "status": "ACTIVE",
  "ruleType": "BACKWARD_COMPATIBILITY",
  "applicableServiceIds": ["payment-service"],
  "minimumDeprecationCycles": 2,
  "severity": "HIGH",
  "sourcePageId": "17",
  "sourceVersion": 3
}
```

## Remaining Human Actions (Do Not Automate)

1. Install `@forge/kvs` in root `package.json` and add scopes `read:jira-work`, `write:jira-work`, `read:page:confluence`, `storage:app` in `manifest.yml`.
2. Wire `composeBackend` into `src/index.ts` and `createMember1BackendPort` into `src/agents/index.ts`.
3. `forge login`, `forge deploy`, and `forge install` on Jira and Confluence.
4. Create Jira project `PAY`, issue `PAY-142`, and components; create Confluence pages using the templates above and configure page IDs.
5. Verify live end-to-end: analyze, simulate, create tasks, repeat create (no duplicates).

## Known Limitations (P0)

- P1 factors (`incident` and `conflict`) return `null` and appear in `risk.missing`.
- Nested contract field definitions and OpenAPI import are deferred to P2.
- `commitMitigation` in `IssuePanelApi` adapter returns `INTEGRATION_UNAVAILABLE` until server-issued approval tokens are finalized across Members 2 and 3.
- Live Jira/Confluence API calls and Forge KVS behavior have not been verified against a live Atlassian site in this environment.
