import { z } from "zod";
import { AppError } from "../shared/errors";
import type {
  ApiContract,
  ArchitectureDecision,
  ConsumerContract,
  Evidence,
} from "../shared/types";
import { confluenceBlockSchema, parseApiContract, parseArchitectureDecision, parseConsumerContract } from "../validators/schemas";
import { extractAdfCodeBlocks } from "./adf";
import type { HttpClient } from "./http";

const rawConfluencePageSchema = z.object({
  id: z.string(),
  title: z.string().default("Confluence Page"),
  version: z.object({ number: z.number().int().min(1) }).optional(),
  body: z
    .object({
      atlas_doc_format: z.object({ value: z.string() }).optional(),
    })
    .optional(),
  _links: z.object({ webui: z.string().optional() }).optional(),
});

export interface ConfluencePageData {
  id: string;
  title: string;
  version: number;
  url?: string;
  contracts: ApiContract[];
  consumers: ConsumerContract[];
  decisions: ArchitectureDecision[];
  warnings: string[];
  evidence: Evidence;
}

export interface ConfluenceClient {
  getPage(pageId: string, retrievedAt: string): Promise<ConfluencePageData | null>;
  getPageVersion(pageId: string): Promise<number | null>;
}

export function createConfluenceClient(http: HttpClient): ConfluenceClient {
  async function getPage(pageId: string, retrievedAt: string): Promise<ConfluencePageData | null> {
    const raw = await http.requestJsonOrNull(
      `/wiki/api/v2/pages/${encodeURIComponent(pageId)}?body-format=atlas_doc_format`,
    );
    if (raw === null) return null;

    const parsed = rawConfluencePageSchema.safeParse(raw);
    if (!parsed.success) {
      throw new AppError("CONFLUENCE_UNAVAILABLE", `Malformed Confluence response for page '${pageId}'.`, false);
    }

    const page = parsed.data;
    const version = page.version?.number ?? 1;
    const warnings: string[] = [];
    const contracts: ApiContract[] = [];
    const consumers: ConsumerContract[] = [];
    const decisions: ArchitectureDecision[] = [];

    const adfString = page.body?.atlas_doc_format?.value;
    if (adfString) {
      let adfJson: unknown;
      try {
        adfJson = JSON.parse(adfString) as unknown;
      } catch {
        warnings.push(`Confluence page '${pageId}' contained invalid ADF JSON.`);
        adfJson = null;
      }

      if (adfJson !== null) {
        const blocks = extractAdfCodeBlocks(adfJson);
        for (const blockText of blocks) {
          let candidate: unknown;
          try {
            candidate = JSON.parse(blockText) as unknown;
          } catch {
            // Non-JSON code block in page text; ignore safely (treat page text as data only).
            continue;
          }

          if (candidate === null || typeof candidate !== "object" || !("kind" in candidate)) {
            continue;
          }
          const kind = (candidate as Record<string, unknown>)["kind"];
          if (kind !== "contract" && kind !== "consumer" && kind !== "decision") {
            continue;
          }

          const check = confluenceBlockSchema.safeParse(candidate);
          if (!check.success) {
            warnings.push(`Ignored invalid '${String(kind)}' block on Confluence page '${pageId}'.`);
            continue;
          }

          const payload = { ...(candidate as Record<string, unknown>) };
          delete payload["kind"];

          try {
            if (kind === "contract") {
              contracts.push({
                ...parseApiContract(payload),
                sourcePageId: page.id,
              });
            } else if (kind === "consumer") {
              consumers.push(parseConsumerContract(payload));
            } else {
              decisions.push({
                ...parseArchitectureDecision(payload),
                sourcePageId: page.id,
                sourceVersion: version,
              });
            }
          } catch {
            warnings.push(`Rejected '${kind}' block on Confluence page '${pageId}' during validation.`);
          }
        }
      }
    }

    const evidence: Evidence = {
      id: `confluence:${page.id}`,
      source: "CONFLUENCE",
      sourceId: page.id,
      title: page.title,
      version: String(version),
      retrievedAt,
    };
    if (page._links?.webui) {
      evidence.url = page._links.webui;
    }

    const result: ConfluencePageData = {
      id: page.id,
      title: page.title,
      version,
      contracts,
      consumers,
      decisions,
      warnings,
      evidence,
    };
    if (page._links?.webui) result.url = page._links.webui;
    return result;
  }

  async function getPageVersion(pageId: string): Promise<number | null> {
    const raw = await http.requestJsonOrNull(
      `/wiki/api/v2/pages/${encodeURIComponent(pageId)}`,
    );
    if (raw === null) return null;
    const parsed = z.object({ version: z.object({ number: z.number().int().min(1) }).optional() }).safeParse(raw);
    if (!parsed.success || !parsed.data.version) return null;
    return parsed.data.version.number;
  }

  return { getPage, getPageVersion };
}
