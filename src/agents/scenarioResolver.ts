import { isDeepStrictEqual } from "node:util";
import type { ApiContract, ContractField, Scenario } from "../shared/models";
import { ActionError } from "./types";
import { checked, outputs } from "./validators";

export function resolveScenario(base: ApiContract, proposed: ApiContract, scenario: Scenario) {
  checked(outputs.contract, base);
  checked(outputs.contract, proposed);
  for (const fields of [base.request, base.response, proposed.request, proposed.response]) {
    if (["__proto__", "constructor", "prototype"].some(key => Object.hasOwn(fields, key))) {
      throw new ActionError("INVALID_INPUT", "This proposal uses unsupported fields. Use the BlastRadius contract editor.");
    }
  }
  if (base.id !== proposed.id || base.serviceId !== proposed.serviceId ||
      base.endpoint !== proposed.endpoint || base.method !== proposed.method) {
    throw new ActionError("INVALID_INPUT", "This proposal changes the operation. Use the BlastRadius contract editor.");
  }
  const target = structuredClone(scenario === "RESTORE_BASELINE" ? base : proposed);
  const response: Record<string, ContractField> = { ...target.response };
  if (scenario !== "RESTORE_BASELINE") {
    for (const [name, prior] of Object.entries(base.response)) {
      const field = Object.hasOwn(response, name) ? response[name] : undefined;
      if (scenario === "RESTORE_REMOVED_FIELDS" && !field) response[name] = structuredClone(prior);
      if (scenario === "RESTORE_ORIGINAL_TYPES" && field) response[name] = { ...field, type: prior.type };
    }
  }
  const changedResponseFields = changedFields(proposed.response, response);
  const changedRequestFields = changedFields(proposed.request, target.request);
  return {
    candidate: { ...target, response },
    changedResponseFields,
    changedRequestFields,
    noOp: changedResponseFields.length === 0 && changedRequestFields.length === 0,
  };
}

function changedFields(before: ApiContract["response"], after: ApiContract["response"]) {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(
    field => !isDeepStrictEqual(before[field], after[field]),
  ).sort();
}
