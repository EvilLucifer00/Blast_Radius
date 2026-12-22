import { z } from "zod";

const graphError = z.object({
  message: z.string().optional(),
  extensions: z.object({
    statusCode: z.number().int().min(100).max(599).optional(),
    classification: z.string().optional(),
  }).optional(),
});
const knownClasses = new Set([
  "ValidationError", "DataFetchingException", "InvalidSyntax", "AuthenticationError",
  "AuthorizationError", "IncorrectAuthException", "PermissionDenied",
]);
// Keep only known GraphQL vocabulary. Upstream error text can contain user or tenant data.
const safePhrases = /\b(?:field ['"]?title['"]? in type ['"]?JiraWorkItem['"]? is undefined|not implemented|unsupported relationship(?: type)?|relationship(?: type)? (?:is )?not supported|unsupported operation|x-query-context|query context|operation name|invalid ari|invalid resource identifier|not found|permission denied|access denied|insufficient scope|missing scope|unauthenticated|unauthorized|forbidden|rate limit(?:ed| exceeded)?|bad request|internal server error|data fetching exception)\b/gi;

export function summarizeGraphError(input: unknown) {
  const parsed = graphError.safeParse(input).data;
  const code = parsed?.extensions?.classification;
  return {
    status: parsed?.extensions?.statusCode,
    classification: code && knownClasses.has(code) ? code : "other",
    message: (parsed?.message?.slice(0, 2048).match(safePhrases) ?? []).slice(0, 6).join(" | ") || "[redacted]",
  };
}
