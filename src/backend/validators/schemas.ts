import { z } from "zod";
import { CONTRACT_LIMITS } from "../config/graph.config";
import { AppError } from "../shared/errors";
import type {
  ApiContract,
  ArchitectureDecision,
  ConsumerContract,
  ContractField,
  DecisionException,
  Dependency,
  Evidence,
  ProjectConfig,
  Service,
  TestEvidence,
} from "../shared/types";
import { isSafeRecordKey, KVS_KEY_REGEX } from "../utils/helpers";

export const severitySchema = z.enum(["LOW", "MEDIUM", "HIGH", "CRITICAL"]);
export const confidenceSchema = z.enum(["CONFIRMED", "POTENTIAL", "UNKNOWN"]);
export const fieldTypeSchema = z.enum(["string", "number", "integer", "boolean", "object", "array"]);
export const httpMethodSchema = z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]);
export const issueKeySchema = z.string().trim().regex(/^[A-Z][A-Z0-9_]{0,29}-[1-9][0-9]{0,15}$/);
export const projectKeySchema = z.string().trim().regex(/^[A-Z][A-Z0-9_]{0,29}$/);
export const kvsIdSchema = z.string().min(1).max(500).regex(KVS_KEY_REGEX);
export const isoDateSchema = z.string().min(1).refine((val) => !Number.isNaN(Date.parse(val)), {
  message: "Must be a valid ISO 8601 timestamp.",
});

const fieldNameSchema = z
  .string()
  .min(CONTRACT_LIMITS.minFieldNameLength)
  .max(CONTRACT_LIMITS.maxFieldNameLength)
  .refine(isSafeRecordKey, { message: "Unsafe object key." });

const allowedContractFieldKeys = new Set([
  "type",
  "required",
  "nullable",
  "deprecated",
  "deprecatedSinceRelease",
]);

function assertFlatContractFieldRecord(raw: unknown, location: string): void {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    throw new AppError("INVALID_CONTRACT", `${location} must be a flat field dictionary.`);
  }
  const entries = Object.entries(raw as Record<string, unknown>);
  if (entries.length > CONTRACT_LIMITS.maxFieldsPerContract) {
    throw new AppError(
      "INVALID_CONTRACT",
      `${location} exceeds maximum of ${CONTRACT_LIMITS.maxFieldsPerContract} fields.`,
    );
  }
  for (const [name, value] of entries) {
    if (!fieldNameSchema.safeParse(name).success) {
      throw new AppError("INVALID_CONTRACT", `Invalid field name in ${location}.`);
    }
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
      throw new AppError("INVALID_CONTRACT", `Field '${name}' in ${location} must be an object.`);
    }
    for (const [propKey, propVal] of Object.entries(value as Record<string, unknown>)) {
      if (!allowedContractFieldKeys.has(propKey)) {
        throw new AppError(
          "INVALID_CONTRACT",
          `Nested or unsupported property '${propKey}' on field '${name}' in ${location}.`,
        );
      }
      if (propVal !== null && typeof propVal === "object") {
        throw new AppError(
          "INVALID_CONTRACT",
          `Nested field definition is not supported for '${name}.${propKey}' in ${location}.`,
        );
      }
    }
  }
}

export const contractFieldSchema = z.strictObject({
  type: fieldTypeSchema,
  required: z.boolean(),
  nullable: z.boolean().optional(),
  deprecated: z.boolean().optional(),
  deprecatedSinceRelease: z.number().int().min(0).optional(),
});

export const fieldDictionarySchema = z
  .record(fieldNameSchema, contractFieldSchema)
  .refine((dict) => Object.keys(dict).length <= CONTRACT_LIMITS.maxFieldsPerContract, {
    message: `Maximum of ${CONTRACT_LIMITS.maxFieldsPerContract} fields per section.`,
  });

export const apiContractSchema = z.strictObject({
  id: kvsIdSchema,
  serviceId: kvsIdSchema,
  version: z.string().min(1).max(100),
  endpoint: z.string().min(1).max(300).refine((e) => e.startsWith("/"), {
    message: "Endpoint must start with '/'.",
  }),
  method: httpMethodSchema,
  request: fieldDictionarySchema,
  response: fieldDictionarySchema,
  sourcePageId: kvsIdSchema.optional(),
});

export const serviceSchema = z.strictObject({
  id: kvsIdSchema,
  name: z.string().min(1).max(200),
  teamId: kvsIdSchema.optional(),
  teamName: z.string().min(1).max(200).optional(),
  criticality: severitySchema,
  jiraProjectKey: projectKeySchema.optional(),
  componentId: kvsIdSchema.optional(),
  contractIds: z.array(kvsIdSchema),
});

export const dependencySchema = z.strictObject({
  id: kvsIdSchema,
  consumerId: kvsIdSchema,
  providerId: kvsIdSchema,
  contractId: kvsIdSchema.optional(),
  relation: z.enum(["DEPENDS_ON", "CONSUMES"]),
  requiredFields: z.array(fieldNameSchema),
  evidenceIds: z.array(kvsIdSchema),
  confidence: z.enum(["CONFIRMED", "INFERRED", "UNKNOWN"]),
});

export const consumerContractSchema = z.strictObject({
  id: kvsIdSchema,
  consumerId: kvsIdSchema,
  providerContractId: kvsIdSchema,
  expectedResponseFields: z
    .record(fieldNameSchema, fieldTypeSchema)
    .refine((dict) => Object.keys(dict).length <= CONTRACT_LIMITS.maxFieldsPerContract, {
      message: `Maximum of ${CONTRACT_LIMITS.maxFieldsPerContract} expected fields.`,
    }),
  sentRequestFields: z.array(fieldNameSchema).optional(),
  allowsAdditionalFields: z.boolean(),
  evidenceIds: z.array(kvsIdSchema),
});

export const architectureDecisionSchema = z.strictObject({
  id: kvsIdSchema,
  title: z.string().min(1).max(300),
  status: z.enum(["ACTIVE", "SUPERSEDED", "DEPRECATED"]),
  ruleType: z.enum(["BACKWARD_COMPATIBILITY", "IDEMPOTENCY_REQUIRED", "TESTING_REQUIRED"]),
  applicableServiceIds: z.array(kvsIdSchema),
  minimumDeprecationCycles: z.number().int().min(0).optional(),
  severity: severitySchema,
  sourcePageId: kvsIdSchema,
  sourceVersion: z.number().int().min(1),
});

export const decisionExceptionSchema = z.strictObject({
  id: kvsIdSchema,
  decisionId: kvsIdSchema,
  serviceId: kvsIdSchema,
  expiresAt: isoDateSchema,
  evidenceIds: z.array(kvsIdSchema),
});

export const testEvidenceSchema = z.strictObject({
  id: kvsIdSchema,
  contractId: kvsIdSchema,
  testedVersion: z.string().min(1).max(100),
  evidenceIds: z.array(kvsIdSchema),
});

export const evidenceSchema = z.strictObject({
  id: kvsIdSchema,
  source: z.enum(["JIRA", "CONFLUENCE", "TEAMWORK_GRAPH", "JSM", "CONTRACT", "DEMO"]),
  sourceId: z.string().min(1).max(200),
  title: z.string().min(1).max(300),
  url: z.string().min(1).max(500).optional(),
  version: z.string().min(1).max(100).optional(),
  retrievedAt: isoDateSchema,
});

export const projectConfigSchema = z.strictObject({
  projectKey: projectKeySchema,
  services: z.array(serviceSchema),
  dependencies: z.array(dependencySchema),
  componentServiceMap: z.record(z.string().min(1).refine(isSafeRecordKey), kvsIdSchema),
  defaultServiceId: kvsIdSchema.optional(),
  currentRelease: z.number().int().min(0).optional(),
  contractPageIds: z.array(kvsIdSchema),
  consumerPageIds: z.array(kvsIdSchema),
  decisionPageIds: z.array(kvsIdSchema),
  testEvidence: z.array(testEvidenceSchema),
  exceptions: z.array(decisionExceptionSchema),
  inlineContracts: z.array(apiContractSchema).optional(),
  inlineConsumers: z.array(consumerContractSchema).optional(),
  inlineDecisions: z.array(architectureDecisionSchema).optional(),
});

// Confluence ADF codeBlock payload schemas (must carry "kind")
export const confluenceContractBlockSchema = apiContractSchema.extend({
  kind: z.literal("contract"),
});

export const confluenceConsumerBlockSchema = consumerContractSchema.extend({
  kind: z.literal("consumer"),
});

export const confluenceDecisionBlockSchema = architectureDecisionSchema.extend({
  kind: z.literal("decision"),
});

export const confluenceBlockSchema = z.discriminatedUnion("kind", [
  confluenceContractBlockSchema,
  confluenceConsumerBlockSchema,
  confluenceDecisionBlockSchema,
]);

// Resolver request schemas
export const getIssueContextInputSchema = z.strictObject({ issueKey: issueKeySchema });
export const getConfigurationInputSchema = z.strictObject({ projectKey: projectKeySchema });
export const saveConfigurationInputSchema = z.strictObject({ config: projectConfigSchema });
export const getAnalysisInputSchema = z.strictObject({ analysisId: kvsIdSchema });
export const getImpactGraphInputSchema = z.strictObject({ analysisId: kvsIdSchema });
export const getFindingEvidenceInputSchema = z.strictObject({
  analysisId: kvsIdSchema,
  findingId: kvsIdSchema,
});
export const prepareMitigationInputSchema = z.strictObject({
  analysisId: kvsIdSchema,
  destinationProjectKey: projectKeySchema,
});
export const createMitigationTasksInputSchema = z.strictObject({
  analysisId: kvsIdSchema,
  destinationProjectKey: projectKeySchema,
  taskRefs: z.array(z.string().regex(/^[0-9a-f]{32}$/)).min(1).max(100),
});
export const getHistoryInputSchema = z.strictObject({
  issueKey: issueKeySchema,
  cursor: z.string().min(1).max(500).optional(),
});
export const loadDemoInputSchema = z.strictObject({ projectKey: projectKeySchema });

/** Remove keys whose value is `undefined` so results satisfy exactOptionalPropertyTypes and plain JSON rules. */
export function stripUndefined<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefined(item)) as unknown as T;
  }
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = stripUndefined(v);
      }
    }
    return out as T;
  }
  return value;
}

export function parseContractField(raw: unknown): ContractField {
  const parsed = contractFieldSchema.safeParse(raw);
  if (!parsed.success) {
    throw new AppError("INVALID_CONTRACT", `Invalid contract field: ${parsed.error.issues[0]?.message ?? "invalid"}`);
  }
  return stripUndefined(parsed.data) as ContractField;
}

export function parseApiContract(raw: unknown): ApiContract {
  if (raw !== null && typeof raw === "object" && !Array.isArray(raw)) {
    const record = raw as Record<string, unknown>;
    assertFlatContractFieldRecord(record["request"], "request");
    assertFlatContractFieldRecord(record["response"], "response");
  }
  const parsed = apiContractSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new AppError(
      "INVALID_CONTRACT",
      `Invalid API contract at '${issue?.path.join(".") || "root"}': ${issue?.message ?? "validation failed"}.`,
    );
  }
  return stripUndefined(parsed.data) as ApiContract;
}

export function parseConsumerContract(raw: unknown): ConsumerContract {
  const parsed = consumerContractSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new AppError("INVALID_INPUT", `Invalid consumer contract at '${issue?.path.join(".") || "root"}'.`);
  }
  return stripUndefined(parsed.data) as ConsumerContract;
}

export function parseArchitectureDecision(raw: unknown): ArchitectureDecision {
  const parsed = architectureDecisionSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new AppError("INVALID_INPUT", `Invalid architecture decision at '${issue?.path.join(".") || "root"}'.`);
  }
  return stripUndefined(parsed.data) as ArchitectureDecision;
}

export function parseDecisionException(raw: unknown): DecisionException {
  const parsed = decisionExceptionSchema.safeParse(raw);
  if (!parsed.success) {
    throw new AppError("INVALID_INPUT", "Invalid decision exception.");
  }
  return stripUndefined(parsed.data) as DecisionException;
}

export function parseTestEvidence(raw: unknown): TestEvidence {
  const parsed = testEvidenceSchema.safeParse(raw);
  if (!parsed.success) {
    throw new AppError("INVALID_INPUT", "Invalid test evidence record.");
  }
  return stripUndefined(parsed.data) as TestEvidence;
}

export function parseEvidence(raw: unknown): Evidence {
  const parsed = evidenceSchema.safeParse(raw);
  if (!parsed.success) {
    throw new AppError("INVALID_INPUT", "Invalid evidence record.");
  }
  return stripUndefined(parsed.data) as Evidence;
}

export function parseService(raw: unknown): Service {
  const parsed = serviceSchema.safeParse(raw);
  if (!parsed.success) {
    throw new AppError("INVALID_INPUT", "Invalid service definition.");
  }
  return stripUndefined(parsed.data) as Service;
}

export function parseDependency(raw: unknown): Dependency {
  const parsed = dependencySchema.safeParse(raw);
  if (!parsed.success) {
    throw new AppError("INVALID_INPUT", "Invalid dependency definition.");
  }
  return stripUndefined(parsed.data) as Dependency;
}

export function parseProjectConfig(raw: unknown): ProjectConfig {
  if (raw !== null && typeof raw === "object" && !Array.isArray(raw)) {
    const inlineContracts = (raw as Record<string, unknown>)["inlineContracts"];
    if (Array.isArray(inlineContracts)) {
      for (const c of inlineContracts) {
        parseApiContract(c);
      }
    }
  }
  const parsed = projectConfigSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new AppError(
      "INVALID_INPUT",
      `Invalid project configuration at '${issue?.path.join(".") || "root"}': ${issue?.message ?? "validation failed"}.`,
    );
  }
  return stripUndefined(parsed.data) as ProjectConfig;
}

export function parseIssueKey(raw: unknown): string {
  const parsed = issueKeySchema.safeParse(raw);
  if (!parsed.success) {
    throw new AppError("INVALID_INPUT", "Invalid Jira issue key.");
  }
  return parsed.data;
}

export function parseProjectKey(raw: unknown): string {
  const parsed = projectKeySchema.safeParse(raw);
  if (!parsed.success) {
    throw new AppError("INVALID_INPUT", "Invalid Jira project key.");
  }
  return parsed.data;
}

export function parseKvsId(raw: unknown, label = "identifier"): string {
  const parsed = kvsIdSchema.safeParse(raw);
  if (!parsed.success) {
    throw new AppError("INVALID_INPUT", `Invalid ${label}.`);
  }
  return parsed.data;
}
