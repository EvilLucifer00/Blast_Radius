export interface ForgeHttpResponse {
  status: number;
  headers: {
    get(name: string): string | null;
  };
  json(): Promise<unknown>;
  text(): Promise<string>;
}

export interface ForgeRequestInit {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
}

export function requestJiraPathAsUser(pathWithQuery: string, init?: ForgeRequestInit): Promise<ForgeHttpResponse>;
export function requestConfluencePathAsUser(pathWithQuery: string, init?: ForgeRequestInit): Promise<ForgeHttpResponse>;
