# FinPay Confluence test evidence

Put each JSON object below in a separate Confluence code block on one page. The page reader replaces the decision source page ID and version with the actual page metadata.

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
    "payment_id": {
      "type": "string",
      "required": true
    },
    "amount": {
      "type": "number",
      "required": true
    },
    "status": {
      "type": "string",
      "required": true
    }
  }
}
```

```json
{
  "kind": "consumer",
  "id": "consumer-checkout",
  "consumerId": "checkout-service",
  "providerContractId": "payment-api-v1",
  "expectedResponseFields": {
    "amount": "number",
    "status": "string"
  },
  "allowsAdditionalFields": true,
  "evidenceIds": [
    "ev-consumer-checkout"
  ]
}
```

```json
{
  "kind": "consumer",
  "id": "consumer-refund",
  "consumerId": "refund-service",
  "providerContractId": "payment-api-v1",
  "expectedResponseFields": {
    "payment_id": "string",
    "amount": "number"
  },
  "allowsAdditionalFields": true,
  "evidenceIds": [
    "ev-consumer-refund"
  ]
}
```

```json
{
  "kind": "consumer",
  "id": "consumer-mobile",
  "consumerId": "mobile-service",
  "providerContractId": "payment-api-v1",
  "expectedResponseFields": {
    "amount": "number",
    "status": "string"
  },
  "allowsAdditionalFields": true,
  "evidenceIds": [
    "ev-consumer-mobile"
  ]
}
```

```json
{
  "kind": "decision",
  "id": "ADR-017",
  "title": "Backward Compatibility Policy",
  "status": "ACTIVE",
  "ruleType": "BACKWARD_COMPATIBILITY",
  "applicableServiceIds": [
    "payment-service"
  ],
  "minimumDeprecationCycles": 2,
  "severity": "HIGH",
  "sourcePageId": "17",
  "sourceVersion": 3
}
```
