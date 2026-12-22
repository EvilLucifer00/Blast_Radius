import { z } from "zod";
import type { Scenario } from "../shared/models";
import type { ActionEvent } from "../shared/ports";
import { ActionError } from "./types";

const unsafeKeys = new Set(["__proto__", "constructor", "prototype"]);
const key = z.string().max(128).min(1).refine(value => !unsafeKeys.has(value) && !/[\u0000-\u001f\u007f-\u009f]/u.test(value));
const version = key;
const text = z.string().min(1);
const issueKey = z.string().max(100).trim().toUpperCase().regex(/^[A-Z][A-Z0-9_]*-[1-9][0-9]*$/);
const scenario = z.enum([
  "RESTORE_REMOVED_FIELDS", "RESTORE_ORIGINAL_TYPES", "RESTORE_BASELINE",
] satisfies Scenario[]);

export const inputs = {
  investigate: z.strictObject({ issueKey, analysisId: key.optional() }),
  related: z.strictObject({ issueKey }),
  evidence: z.strictObject({ analysisId: key, findingId: key }),
  simulate: z.strictObject({ analysisId: key, scenario }),
  mitigate: z.strictObject({ analysisId: key, scenario: scenario.optional() }),
};

type InputDiagnostic = NonNullable<ActionEvent["inputDiagnostic"]>;

export class InvalidActionInput extends ActionError {
  constructor(readonly diagnostic: InputDiagnostic) {
    super("INVALID_INPUT");
  }
}

function valueType(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return typeof value;
}

export function parseInputs<T>(schema: z.ZodType<T>, input: unknown, source: "direct" | "forge"): T {
  const declared = schema instanceof z.ZodObject ? Object.keys(schema.shape) : [];
  function invalid(reason: InputDiagnostic["reason"], issues: readonly z.core.$ZodIssue[] = []) {
    const record = input !== null && typeof input === "object" ? input : {};
    // Only names from the application's schema may appear in logs. Never copy values or Zod messages.
    const fieldTypes = Object.fromEntries(declared.map(name => {
      const descriptor = Object.getOwnPropertyDescriptor(record, name);
      return [name, descriptor ? ("value" in descriptor ? valueType(descriptor.value) : "accessor") : "missing"];
    }));
    return new InvalidActionInput({
      reason, payloadType: valueType(input), fieldTypes,
      unexpectedFieldCount: Object.keys(record).filter(name => name !== "context" && !declared.includes(name)).length,
      issues: issues.map(({ code, path }) => {
        const field = path[0];
        return typeof field === "string" && declared.includes(field) ? { code, field } : { code };
      }),
    });
  }
  if (input === null || typeof input !== "object" || Array.isArray(input)) {
    throw invalid("payload_type");
  }
  if (Object.getPrototypeOf(input) !== Object.prototype) {
    throw invalid("object_prototype");
  }
  const fields: Record<string, unknown> = {};
  for (const name of Object.keys(input)) {
    if (unsafeKeys.has(name)) throw invalid("unsafe_key");
    // Forge can attach top-level metadata. Only action arguments enter the backend.
    if (name === "context" || (source === "forge" && !declared.includes(name))) continue;
    fields[name] = (input as Record<string, unknown>)[name];
  }
  const parsed = schema.safeParse(fields);
  if (!parsed.success) throw invalid("schema", parsed.error.issues);
  return parsed.data;
}

const coverage = z.strictObject({
  complete: z.boolean(), missingSources: z.array(key).max(32), warnings: z.array(z.string().max(512)).max(24),
});
const issue = z.strictObject({ id: z.string().regex(/^[0-9]{1,64}$/), key: issueKey, version });
const field = z.strictObject({
  type: key, required: z.boolean(), nullable: z.boolean().optional(), deprecated: z.boolean().optional(),
});
const contract = z.strictObject({
  id: key, serviceId: key, endpoint: text, method: key, version,
  request: z.record(key, field), response: z.record(key, field),
});
const proposal = z.strictObject({ issueKey, baseline: contract, proposed: contract });
const finding = z.strictObject({
  id: key, fingerprint: key, type: key, severity: z.enum(["critical", "high", "medium", "low"]),
  confidence: key, serviceId: key, consumerId: key.optional(), field: key.optional(),
  evidenceIds: z.array(key).max(100), recommendation: text,
});
const reference = z.strictObject({
  id: key, source: z.enum(["JIRA", "CONFLUENCE", "TEAMWORK_GRAPH", "JSM", "CONTRACT", "DEMO"]),
  sourceId: z.string().min(1).max(256), version, title: text,
  retrievedAt: text.optional(), href: text.optional(),
});
const result = z.strictObject({
  risk: z.strictObject({
    score: z.number().nullable(), level: key, breakdown: z.record(key, z.number().nullable()),
    evaluatedWeight: z.number().optional(),
  }),
  recommendation: text, summary: text, coverage, findings: z.array(finding), evidence: z.array(reference),
});
export const outputs = {
  issue, proposal, contract,
  snapshot: z.strictObject({
    analysisId: key.nullable(), issue, proposal, result,
    freshness: z.enum(["CURRENT", "STALE"]),
    sourceRevisions: z.array(z.strictObject({ sourceId: z.string().min(1).max(256), version })),
  }),
  evidence: z.strictObject({
    finding, sources: z.array(reference), coverage, expected: text.optional(), proposed: text.optional(),
  }),
  comparison: z.strictObject({
    before: result, after: result, resolved: z.array(finding), remaining: z.array(finding),
    introduced: z.array(finding), comparableCoverage: z.boolean(), riskReduction: z.number().nullable(),
  }),
  tasks: z.array(z.strictObject({
    title: text, destination: key, findingIds: z.array(key).min(1).max(100), owner: key.optional(),
  })),
  graph: z.strictObject({
    items: z.array(z.strictObject({
      ari: z.string().regex(/^ari:cloud:jira:[a-zA-Z0-9-]{1,128}:issue\/[0-9]{1,64}$/),
      issueKey: issueKey.optional(), title: text, relationship: z.enum(["BLOCKS", "BLOCKED_BY", "LINKED", "PARENT", "CHILD"]),
      source: z.literal("TEAMWORK_GRAPH"),
    })).max(75),
    complete: z.boolean(), truncated: z.boolean(), retrievedAt: z.iso.datetime(), warnings: z.array(z.string().max(512)).max(24),
  }),
};

/** Validate authorized DTOs as strict objects while preserving their read-only type. */
export function checked<T>(schema: z.ZodType, value: T): T {
  if (!schema.safeParse(value).success) throw new ActionError("INTEGRATION_UNAVAILABLE");
  return value;
}
