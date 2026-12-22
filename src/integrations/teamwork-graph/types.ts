export const relationshipKinds = ["BLOCKS", "BLOCKED_BY", "LINKED"] as const;
export const unsupportedRelationshipQuery = "Teamwork Graph does not support this relationship query.";
export type RelationshipKind = typeof relationshipKinds[number];

export interface GraphVariables {
  readonly id: string;
  readonly kinds: readonly [RelationshipKind];
  readonly after: string | null;
}

export interface GraphResponse {
  readonly status: number;
  json(): Promise<unknown>;
}

export type GraphTransport = (query: string, variables: GraphVariables) => Promise<GraphResponse>;
