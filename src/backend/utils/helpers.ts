import { createHash, randomBytes } from "node:crypto";
import { STORAGE_LIMITS } from "../config/graph.config";

export function graphEvidenceId(ari: string, label: string): string {
  return `twg:${createHash("sha256").update(ari).update("\0").update(label).digest("hex").slice(0, 32)}`;
}

export function jiraLinkEvidenceId(issueKey: string, direction: string, relationship: string): string {
  return `jira-link:${createHash("sha256").update(issueKey).update("\0").update(direction).update("\0").update(relationship).digest("hex").slice(0, 32)}`;
}
export const KVS_KEY_REGEX = /^(?!\s+$)[a-zA-Z0-9:._\s#-]+$/;

export function isValidKvsKey(key: string): boolean {
  return key.length > 0 && key.length <= STORAGE_LIMITS.maxKeyLength && KVS_KEY_REGEX.test(key);
}

export function isSafeRecordKey(key: string): boolean {
  return key !== "__proto__" && key !== "constructor" && key !== "prototype";
}

export function sha256Hex(input: string): string {
  return createHash("sha256").update(input, "utf8").digest("hex");
}

export function buildOperationId(
  issueKey: string,
  fingerprint: string,
  destinationProjectKey: string,
  type: "CONTRACT_BREAK" | "STALE_TEST",
): string {
  return sha256Hex(`${issueKey}|${fingerprint}|${destinationProjectKey}|${type}`).slice(0, 32);
}

export function createAnalysisId(issueKey: string, nowMs = Date.now(), randomPart?: string): string {
  const rand = randomPart ?? randomBytes(4).toString("hex");
  return `AN-${issueKey}-${nowMs.toString(36)}-${rand}`;
}

export function createSimulationId(analysisId: string, nowMs = Date.now(), randomPart?: string): string {
  const rand = randomPart ?? randomBytes(3).toString("hex");
  return `SIM-${analysisId}-${nowMs.toString(36)}-${rand}`;
}

export function createRequestId(): string {
  return `req-${Date.now().toString(36)}-${randomBytes(4).toString("hex")}`;
}

export function parseIssueKeyFromAnalysisId(analysisId: string): { projectKey: string; issueKey: string } | null {
  const match = /^AN-(([A-Z][A-Z0-9_]*)-[1-9][0-9]*)-[0-9a-z]+-[0-9a-z]+$/.exec(analysisId);
  if (!match || !match[1] || !match[2]) return null;
  return { issueKey: match[1], projectKey: match[2] };
}

export function extractProjectKey(issueKey: string): string {
  const idx = issueKey.indexOf("-");
  return idx > 0 ? issueKey.slice(0, idx) : issueKey;
}

export function serializedByteSize(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value), "utf8");
}

export function compareById<T extends { id: string }>(a: T, b: T): number {
  return a.id.localeCompare(b.id);
}

export function uniqueSorted(values: Iterable<string>): string[] {
  return [...new Set(values)].sort((a, b) => a.localeCompare(b));
}

export function nowIso(): string {
  return new Date().toISOString();
}
