export function issueAri(cloudId: string, numericId: string): string {
  if (!/^[a-zA-Z0-9-]{1,128}$/.test(cloudId) || !/^[0-9]{1,64}$/.test(numericId)) {
    throw new Error("INVALID_RESOURCE");
  }
  return `ari:cloud:jira:${cloudId}:issue/${numericId}`;
}
