export interface RelatedWorkItem {
  key: string;
  title: string;
  url?: string;
}

export interface DevelopmentArtifact {
  id: string;
  type: string;
  title: string;
  url?: string;
}

export interface TeamworkGraphProvider {
  getRelatedWorkItems(issueKey: string): Promise<RelatedWorkItem[]>;
  getRelatedWork?(issueKey: string): Promise<{ items: RelatedWorkItem[]; complete: boolean; warnings: readonly string[];
    retrievedAt?: string }>;
  getDevelopmentArtifacts(issueKey: string): Promise<DevelopmentArtifact[]>;
}

/** Ships as default optional provider when Member 1's Teamwork Graph provider is unavailable. */
export class NullTeamworkGraphProvider implements TeamworkGraphProvider {
  readonly unavailable = true;

  async getRelatedWorkItems(_issueKey: string): Promise<RelatedWorkItem[]> {
    return [];
  }

  async getDevelopmentArtifacts(_issueKey: string): Promise<DevelopmentArtifact[]> {
    return [];
  }
}
