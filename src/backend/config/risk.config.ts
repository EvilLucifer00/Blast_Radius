import type { FactorKey, Severity } from "../shared/types";

export const RISK_WEIGHTS: Readonly<Record<FactorKey, number>> = {
  contract: 30,
  dependency: 20,
  decision: 20,
  incident: 15,
  testing: 10,
  conflict: 5,
};

export const SEVERITY_SCORES: Readonly<Record<Severity, number>> = {
  CRITICAL: 1,
  HIGH: 0.75,
  MEDIUM: 0.5,
  LOW: 0.25,
};

export const CRITICALITY_WEIGHTS: Readonly<Record<Severity, number>> = {
  CRITICAL: 4,
  HIGH: 3,
  MEDIUM: 2,
  LOW: 1,
};

export const RISK_THRESHOLDS = {
  CRITICAL: 75,
  HIGH: 50,
  MEDIUM: 25,
} as const;

export const ESSENTIAL_SOURCES = new Set<string>(["JIRA", "CONTRACT", "CONFLUENCE"]);

export const FACTOR_KEYS: readonly FactorKey[] = [
  "contract",
  "dependency",
  "decision",
  "incident",
  "testing",
  "conflict",
];
