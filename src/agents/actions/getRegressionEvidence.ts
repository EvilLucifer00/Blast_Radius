import type { BackendPort } from "../../shared/ports";
import { evidenceView } from "../formatters";
import { verifiedEvidence } from "../guardrails";
import type { InvestigationService } from "../investigation.service";
import { ActionError } from "../types";

export function makeGetRegressionEvidence(service: InvestigationService, backend: BackendPort) {
  return async ({ analysisId, findingId }: { analysisId: string; findingId: string }) => {
    const snapshot = await service.stored(analysisId);
    if (!snapshot.result.findings.some(finding => finding.id === findingId)) throw new ActionError("RESOURCE_UNAVAILABLE");
    const evidence = await backend.getAuthorizedEvidence(analysisId, findingId);
    return evidenceView(verifiedEvidence(evidence, snapshot, findingId));
  };
}
