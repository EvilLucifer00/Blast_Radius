# BlastRadius backend API contracts

The resolver and action factory examples below describe internal backend interfaces. The deployed Jira Custom UI uses [the issue panel resolver contract](#deployed-issue-panel-resolvers). The [Radius guide](../src/agents/README.md#tool-reference) lists the deployed Rovo and MCP actions.

## Response envelope

Every internal resolver returns:

```ts
type ApiResponse<T> =
  | { success: true; data: T; requestId: string }
  | { success: false; error: { code: string; message: string; retryable: boolean }; requestId: string };
```

Error codes: `INVALID_INPUT`, `ISSUE_NOT_FOUND`, `ACCESS_DENIED`, `CONTRACT_NOT_FOUND`, `INVALID_CONTRACT`, `CONFLUENCE_UNAVAILABLE`, `GRAPH_UNAVAILABLE`, `INSUFFICIENT_CONTEXT`, `ANALYSIS_NOT_FOUND`, `RATE_LIMITED`, `MITIGATION_PENDING`, `STALE_ANALYSIS`, `INTERNAL_ERROR`.

---

## Internal resolver handlers

### 1. `getIssueContext`
- Request:
```json
{ "issueKey": "PAY-142" }
```
- Response:
```json
{
  "success": true,
  "requestId": "req-m9abc-1234",
  "data": {
    "issue": {
      "id": "10042",
      "key": "PAY-142",
      "summary": "Rename amount to total_amount",
      "descriptionText": "Update payment response field.",
      "issueType": "Story",
      "status": "In Progress",
      "projectKey": "PAY",
      "components": ["payment-api"],
      "labels": [],
      "links": [],
      "fixVersions": [],
      "updatedAt": "2026-12-22T04:00:00.000Z"
    },
    "service": {
      "id": "payment-service",
      "name": "Payment Service",
      "teamName": "Payments Team",
      "criticality": "CRITICAL",
      "contractIds": ["payment-api-v1"]
    }
  }
}
```

### 2. `getConfiguration`
- Request:
```json
{ "projectKey": "PAY" }
```
- Response:
```json
{
  "success": true,
  "requestId": "req-m9abc-1235",
  "data": {
    "projectKey": "PAY",
    "services": [],
    "dependencies": [],
    "componentServiceMap": { "payment-api": "payment-service" },
    "defaultServiceId": "payment-service",
    "currentRelease": 5,
    "contractPageIds": ["10001"],
    "consumerPageIds": ["10002"],
    "decisionPageIds": ["10003"],
    "testEvidence": [],
    "exceptions": []
  }
}
```
Returns `data: null` if no configuration exists yet.

### 3. `saveConfiguration` (requires `ADMINISTER_PROJECTS`)
- Request:
```json
{
  "config": {
    "projectKey": "PAY",
    "services": [],
    "dependencies": [],
    "componentServiceMap": { "payment-api": "payment-service" },
    "contractPageIds": [],
    "consumerPageIds": [],
    "decisionPageIds": [],
    "testEvidence": [],
    "exceptions": []
  }
}
```
- Response:
```json
{
  "success": true,
  "requestId": "req-m9abc-1236",
  "data": {
    "projectKey": "PAY",
    "services": [],
    "dependencies": [],
    "componentServiceMap": { "payment-api": "payment-service" },
    "contractPageIds": [],
    "consumerPageIds": [],
    "decisionPageIds": [],
    "testEvidence": [],
    "exceptions": []
  }
}
```

### 4. `analyzeChange`
- Request:
```json
{
  "issueKey": "PAY-142",
  "proposedContract": {
    "id": "payment-api-v1",
    "serviceId": "payment-service",
    "version": "2.0",
    "endpoint": "/payments",
    "method": "POST",
    "request": {},
    "response": {
      "payment_id": { "type": "string", "required": true },
      "total_amount": { "type": "number", "required": true },
      "status": { "type": "string", "required": true }
    }
  }
}
```
- Response:
```json
{
  "success": true,
  "requestId": "req-m9abc-1237",
  "data": {
    "analysisId": "AN-PAY-142-m9abc-1a2b3c4d",
    "issueKey": "PAY-142",
    "serviceId": "payment-service",
    "createdAt": "2026-12-22T04:00:00.000Z",
    "status": "PARTIAL",
    "risk": {
      "score": 75,
      "level": "CRITICAL",
      "recommendation": "HOLD_FOR_REVIEW",
      "breakdown": { "contract": 1, "dependency": 1, "decision": 0.75, "testing": 1 },
      "evaluatedWeight": 80,
      "missing": ["incident", "conflict"]
    },
    "summary": {
      "affectedServices": 6,
      "affectedTeams": 5,
      "confirmedBreaks": 3,
      "potentialImpacts": 3,
      "decisionViolations": 1
    },
    "graph": { "nodes": [], "edges": [] },
    "findings": [],
    "evidence": [],
    "appliedExceptions": [],
    "coverage": {
      "complete": false,
      "missingSources": [],
      "warnings": []
    }
  }
}
```

### 5. `getAnalysis`
- Request:
```json
{ "analysisId": "AN-PAY-142-m9abc-1a2b3c4d" }
```
- Response: `{ "success": true, "requestId": "...", "data": AnalysisResult }` (same shape as `analyzeChange`).

### 6. `getImpactGraph`
- Request:
```json
{ "analysisId": "AN-PAY-142-m9abc-1a2b3c4d" }
```
- Response:
```json
{
  "success": true,
  "requestId": "req-m9abc-1239",
  "data": {
    "nodes": [
      {
        "id": "payment-service",
        "label": "Payment Service",
        "type": "SERVICE",
        "depth": 0,
        "impact": "SOURCE",
        "path": ["payment-service"]
      }
    ],
    "edges": [
      {
        "id": "dep-checkout-payment",
        "source": "payment-service",
        "target": "checkout-service",
        "type": "IMPACTS",
        "evidenceIds": ["ev-dep-checkout"]
      }
    ]
  }
}
```

### 7. `getFindingEvidence`
- Request:
```json
{ "analysisId": "AN-PAY-142-m9abc-1a2b3c4d", "findingId": "finding-1" }
```
- Response:
```json
{
  "success": true,
  "requestId": "req-m9abc-1240",
  "data": [
    {
      "id": "ev-checkout-contract",
      "source": "CONTRACT",
      "sourceId": "checkout-consumer",
      "title": "Checkout Consumer Contract",
      "retrievedAt": "2026-12-22T04:00:00.000Z"
    }
  ]
}
```

### 8. `simulateChange`
- Request:
```json
{
  "analysisId": "AN-PAY-142-m9abc-1a2b3c4d",
  "scenarioName": "Keep amount and add total_amount",
  "proposedContract": {
    "id": "payment-api-v1",
    "serviceId": "payment-service",
    "version": "2.0",
    "endpoint": "/payments",
    "method": "POST",
    "request": {},
    "response": {
      "payment_id": { "type": "string", "required": true },
      "amount": { "type": "number", "required": true },
      "total_amount": { "type": "number", "required": true },
      "status": { "type": "string", "required": true }
    }
  }
}
```
- Response:
```json
{
  "success": true,
  "requestId": "req-m9abc-1241",
  "data": {
    "simulationId": "SIM-AN-PAY-142-m9abc-1a2b3c4d-m9abd-abc123",
    "analysisId": "AN-PAY-142-m9abc-1a2b3c4d",
    "scenarioName": "Keep amount and add total_amount",
    "createdAt": "2026-12-22T04:01:00.000Z",
    "before": { "score": 75, "level": "CRITICAL", "recommendation": "HOLD_FOR_REVIEW", "summary": { "affectedServices": 6, "affectedTeams": 5, "confirmedBreaks": 3, "potentialImpacts": 3, "decisionViolations": 1 }, "coverageComplete": false },
    "after": { "score": 10, "level": "LOW", "recommendation": "CONDITIONAL_REVIEW", "summary": { "affectedServices": 0, "affectedTeams": 0, "confirmedBreaks": 0, "potentialImpacts": 0, "decisionViolations": 0 }, "coverageComplete": false },
    "comparableCoverage": true,
    "riskReduction": 65,
    "resolved": [],
    "introduced": [],
    "remaining": [],
    "proposedContract": { "id": "payment-api-v1", "serviceId": "payment-service", "version": "2.0", "endpoint": "/payments", "method": "POST", "request": {}, "response": {} },
    "afterResult": {}
  }
}
```

### 9. `prepareMitigation`
- Request:
```json
{ "analysisId": "AN-PAY-142-m9abc-1a2b3c4d", "destinationProjectKey": "PAY" }
```
- Response:
```json
{
  "success": true,
  "requestId": "req-m9abc-1242",
  "data": [
    {
      "taskRef": "a1b2c3d4e5f60718293a4b5c6d7e8f90",
      "operationId": "a1b2c3d4e5f60718293a4b5c6d7e8f90",
      "fingerprint": "CONTRACT_BREAK:payment-api-v1:checkout-service:amount",
      "type": "CONTRACT_BREAK",
      "title": "[BlastRadius] Mitigate payment-api-v1 break for checkout-service (amount)",
      "description": "Details, findings, and evidence IDs.",
      "sourceIssueKey": "PAY-142",
      "destinationProjectKey": "PAY",
      "priority": "CRITICAL",
      "findingIds": ["..."],
      "evidenceIds": ["..."],
      "serviceId": "payment-service",
      "consumerId": "checkout-service"
    }
  ]
}
```

### 10. `createMitigationTasks`
- Request:
```json
{
  "analysisId": "AN-PAY-142-m9abc-1a2b3c4d",
  "destinationProjectKey": "PAY",
  "taskRefs": ["a1b2c3d4e5f60718293a4b5c6d7e8f90"]
}
```
- Response:
```json
{
  "success": true,
  "requestId": "req-m9abc-1243",
  "data": [
    {
      "taskRef": "a1b2c3d4e5f60718293a4b5c6d7e8f90",
      "operationId": "a1b2c3d4e5f60718293a4b5c6d7e8f90",
      "state": "LINKED",
      "issueKey": "PAY-201",
      "alreadyExisted": false
    }
  ]
}
```

### 11. `getHistory`
- Request:
```json
{ "issueKey": "PAY-142", "cursor": "optional-cursor" }
```
- Response:
```json
{
  "success": true,
  "requestId": "req-m9abc-1244",
  "data": {
    "items": [
      {
        "analysisId": "AN-PAY-142-m9abc-1a2b3c4d",
        "issueKey": "PAY-142",
        "serviceId": "payment-service",
        "createdAt": "2026-12-22T04:00:00.000Z",
        "status": "PARTIAL",
        "score": 75,
        "level": "CRITICAL",
        "recommendation": "HOLD_FOR_REVIEW",
        "summary": { "affectedServices": 6, "affectedTeams": 5, "confirmedBreaks": 3, "potentialImpacts": 3, "decisionViolations": 1 }
      }
    ],
    "nextCursor": null
  }
}
```

### 12. `loadDemo` (requires `ADMINISTER_PROJECTS`)
- Request:
```json
{ "projectKey": "PAY" }
```
- Response: `{ "success": true, "requestId": "...", "data": ProjectConfig }`.

---

## Internal read-only action handlers (`src/backend/actions/index.ts`)

Read-only action handlers accepting primitive inputs (contracts passed as `proposedContractJson` string). No action creates Jira issues. At most 10 findings are returned per action response alongside `risk`, `summary`, and `coverage`.

- `getChangeContext({ issueKey })`
- `analyzeImpact({ issueKey, proposedContractJson })`
- `getDependencies({ analysisId })`
- `getEvidence({ analysisId, findingId })`
- `compareContracts({ analysisId, proposedContractJson })`
- `checkDecisions({ analysisId })`
- `simulateChange({ analysisId, scenarioName, proposedContractJson })`
- `generateMitigationPlan({ analysisId, destinationProjectKey })`
- `revalidateChange({ analysisId })`

---

## Deployed issue panel resolvers

The [Forge resolver](../src/backend/panelResolver.ts) exposes the following operations through the [shared panel API](../src/shared/api.ts). The panel submits Jira writes through `commitMitigation` with a viewer-bound approval.

- `getIssueContext({ issueKey })` -> authorized issue and editable baseline when the project is configured
- `saveProjectConfiguration({ issueKey, config })` -> replaces the current issue's project configuration after a Jira project-admin permission check
- `getLatestAnalysis({ issueKey })` -> `Observation<Snapshot | null>`
- `analyzeChange({ proposal })` -> `Observation<Snapshot>`
- `getEvidence({ analysisId, findingId })` -> `Observation<EvidenceResult>`
- `simulateChange({ analysisId, scenario })` -> `Observation<Simulation>`
- `prepareMitigation({ analysisId, scenario? })` -> `Observation<Preview>`
- `commitMitigation({ approvalId, selectedTaskIds })` -> reports created, failed and unknown tasks. The app issues an expiring approval with the preview and checks the viewer and task selection when the panel confirms it.
