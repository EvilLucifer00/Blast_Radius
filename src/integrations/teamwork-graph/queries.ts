export const relatedWorkQuery = `
query BlastRadius_relatedWork($id: ID!, $kinds: [JiraWorkItemHierarchyKind!], $after: String) {
  jiraWorkItemHierarchy(id: $id, kinds: $kinds, first: 25, after: $after) {
    edges { node { ... on JiraWorkItem { id key summary } } }
    pageInfo { hasNextPage endCursor }
  }
}
`;
