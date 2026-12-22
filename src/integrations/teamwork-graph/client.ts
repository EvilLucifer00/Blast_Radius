import { z } from "zod";
import { relatedWorkQuery } from "./queries";
import { summarizeGraphError } from "./responseDiagnostics";
import { unsupportedRelationshipQuery } from "./types";
import type { GraphTransport, GraphVariables } from "./types";

const connection = z.object({
  edges: z.array(z.unknown()),
  pageInfo: z.object({ hasNextPage: z.boolean(), endCursor: z.string().max(4096).nullable() }),
});
const responseSchema = z.object({
  data: z.object({ jiraWorkItemHierarchy: connection.nullable().optional() }).nullish(),
  errors: z.array(z.unknown()).optional(),
});

export class GraphReadError extends Error {
  constructor(readonly warning: string) { super(warning); }
}

export async function readPage(transport: GraphTransport, variables: GraphVariables, deadline: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const remaining = deadline - Date.now();
  const timeout = new GraphReadError("Teamwork Graph time budget exhausted.");
  if (remaining <= 0) throw timeout;
  async function request() {
    const response = await transport(relatedWorkQuery, variables);
    if (response.status === 401 || response.status === 403) {
      throw new GraphReadError("Teamwork Graph access was denied.");
    }
    if (response.status === 429) throw new GraphReadError("Teamwork Graph rate limited the request.");
    if (response.status < 200 || response.status >= 300) throw new GraphReadError("Teamwork Graph is unavailable.");
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new GraphReadError("Teamwork Graph returned an invalid page.");
    }
    const parsed = responseSchema.safeParse(body);
    if (!parsed.success) throw new GraphReadError("Teamwork Graph returned an invalid page.");
    const page = parsed.data.data?.jiraWorkItemHierarchy;
    const errors = parsed.data.errors ?? [];
    const partial = errors.length > 0;
    if (!page) {
      const diagnostics = errors.map(summarizeGraphError);
      if (diagnostics.some(error => error.status === 401 || error.status === 403)) {
        throw new GraphReadError("Teamwork Graph access was denied.");
      }
      if (diagnostics.some(error => error.status === 429)) throw new GraphReadError("Teamwork Graph rate limited the request.");
      if (diagnostics.some(error => error.status === 501 || /not implemented|unsupported relationship|relationship(?: type)? (?:is )?not supported/i.test(error.message))) {
        throw new GraphReadError(unsupportedRelationshipQuery);
      }
      throw new GraphReadError(partial ? "Teamwork Graph reported query errors." : "Teamwork Graph returned an invalid page.");
    }
    return { ...page, partial };
  }
  try {
    return await Promise.race([
      request(),
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(timeout), remaining); }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
