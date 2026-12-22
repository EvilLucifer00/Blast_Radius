import { z } from "zod";
import { AppError } from "../shared/errors";
import type { JiraIssue, JiraIssueLink } from "../shared/types";
import { adfToText, textToAdf } from "./adf";
import type { HttpClient } from "./http";

const rawJiraIssueSchema = z.object({
  id: z.string(),
  key: z.string(),
  fields: z.object({
    summary: z.string().default(""),
    description: z.unknown().optional(),
    issuetype: z.object({ name: z.string() }).optional(),
    status: z.object({ name: z.string() }).optional(),
    project: z.object({ key: z.string() }).optional(),
    assignee: z.object({ accountId: z.string() }).nullable().optional(),
    components: z.array(z.object({ id: z.string().optional(), name: z.string() })).optional(),
    labels: z.array(z.string()).optional(),
    issuelinks: z
      .array(
        z.object({
          type: z.object({ name: z.string(), inward: z.string().optional(), outward: z.string().optional() }).optional(),
          inwardIssue: z.object({ key: z.string() }).optional(),
          outwardIssue: z.object({ key: z.string() }).optional(),
        }),
      )
      .optional(),
    parent: z.object({ key: z.string() }).optional(),
    fixVersions: z.array(z.object({ name: z.string() })).optional(),
    updated: z.string().default(""),
  }),
});

const rawSearchResponseSchema = z.object({
  issues: z.array(rawJiraIssueSchema).default([]),
  nextPageToken: z.string().optional(),
  isLast: z.boolean().optional(),
});

export interface CreateIssueParams {
  projectKey: string;
  issueTypeName: string;
  summary: string;
  descriptionText: string;
  labels?: string[];
  priorityName?: string;
  extraFields?: Record<string, unknown>;
}

export interface CreateIssueFieldMeta {
  key: string;
  name: string;
  required: boolean;
  hasDefaultValue: boolean;
  allowedValues?: { id?: string; name?: string }[];
}

export interface CreateIssueTypeMeta {
  id: string;
  name: string;
  fields: CreateIssueFieldMeta[];
}

export interface JiraComponent {
  id: string;
  name: string;
}

export interface JiraIssueLinkType {
  id: string;
  name: string;
  inward: string;
  outward: string;
}

export interface JiraClient {
  getJiraIssue(issueKey: string): Promise<JiraIssue>;
  getLinkedIssues(keys: readonly string[]): Promise<JiraIssue[]>;
  searchIssues(jql: string, fields?: readonly string[], maxPages?: number): Promise<JiraIssue[]>;
  getProjectComponents(projectKey: string): Promise<JiraComponent[]>;
  getIssueLinkTypes(): Promise<JiraIssueLinkType[]>;
  getCreateIssueMetadata(projectKey: string): Promise<CreateIssueTypeMeta[]>;
  createIssue(params: CreateIssueParams): Promise<{ id: string; key: string }>;
  linkIssues(params: { typeName: string; inwardIssueKey: string; outwardIssueKey: string }): Promise<void>;
  addComment(issueKey: string, text: string): Promise<void>;
  hasProjectAdminPermission(projectKey: string): Promise<boolean>;
  hasProjectPermission(projectKey: string, permission: "ADMINISTER_PROJECTS" | "CREATE_ISSUES"): Promise<boolean>;
}

const DEFAULT_ISSUE_FIELDS = [
  "summary",
  "description",
  "issuetype",
  "status",
  "project",
  "assignee",
  "components",
  "labels",
  "issuelinks",
  "parent",
  "fixVersions",
  "updated",
] as const;

function mapJiraIssue(raw: z.infer<typeof rawJiraIssueSchema>): JiraIssue {
  const f = raw.fields;
  const links: JiraIssueLink[] = [];
  for (const link of f.issuelinks ?? []) {
    if (link.inwardIssue?.key) {
      links.push({
        key: link.inwardIssue.key,
        type: link.type?.inward ?? link.type?.name ?? "relates to",
        direction: "inward",
      });
    }
    if (link.outwardIssue?.key) {
      links.push({
        key: link.outwardIssue.key,
        type: link.type?.outward ?? link.type?.name ?? "relates to",
        direction: "outward",
      });
    }
  }

  const projectKey = f.project?.key ?? (raw.key.includes("-") ? raw.key.slice(0, raw.key.indexOf("-")) : raw.key);
  const issue: JiraIssue = {
    id: raw.id,
    key: raw.key,
    summary: f.summary,
    descriptionText: adfToText(f.description).trim(),
    issueType: f.issuetype?.name ?? "Task",
    status: f.status?.name ?? "Unknown",
    projectKey,
    components: (f.components ?? []).map((c) => c.name),
    labels: [...(f.labels ?? [])],
    links,
    fixVersions: (f.fixVersions ?? []).map((v) => v.name),
    updatedAt: f.updated,
  };
  if (f.assignee?.accountId) issue.assigneeId = f.assignee.accountId;
  if (f.parent?.key) issue.parentKey = f.parent.key;
  return issue;
}

export function createJiraClient(http: HttpClient): JiraClient {
  async function getJiraIssue(issueKey: string): Promise<JiraIssue> {
    const fieldsQuery = encodeURIComponent(DEFAULT_ISSUE_FIELDS.join(","));
    const data = await http.requestJsonOrNull(
      `/rest/api/3/issue/${encodeURIComponent(issueKey)}?fields=${fieldsQuery}`,
    );
    if (data === null) {
      throw new AppError("ISSUE_NOT_FOUND", `Jira issue '${issueKey}' was not found.`, false);
    }
    const parsed = rawJiraIssueSchema.safeParse(data);
    if (!parsed.success) {
      throw new AppError("INTERNAL_ERROR", `Malformed Jira issue response for '${issueKey}'.`, false);
    }
    return mapJiraIssue(parsed.data);
  }

  async function searchIssues(
    jql: string,
    fields: readonly string[] = DEFAULT_ISSUE_FIELDS,
    maxPages = 5,
  ): Promise<JiraIssue[]> {
    const collected: JiraIssue[] = [];
    let nextPageToken: string | undefined;

    for (let page = 0; page < maxPages; page += 1) {
      const body: Record<string, unknown> = {
        jql,
        fields: [...fields],
        maxResults: 50,
      };
      if (nextPageToken) body["nextPageToken"] = nextPageToken;

      const res = await http.requestJson("/rest/api/3/search/jql", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(body),
        retryable: true, // search is idempotent
      });

      const parsed = rawSearchResponseSchema.safeParse(res.data);
      if (!parsed.success) {
        throw new AppError("INTERNAL_ERROR", "Malformed Jira JQL search response.", false);
      }
      for (const issue of parsed.data.issues) {
        collected.push(mapJiraIssue(issue));
      }

      if (parsed.data.isLast || !parsed.data.nextPageToken || parsed.data.nextPageToken === nextPageToken) {
        break;
      }
      nextPageToken = parsed.data.nextPageToken;
    }

    return collected;
  }

  async function getLinkedIssues(keys: readonly string[]): Promise<JiraIssue[]> {
    const unique = [...new Set(keys.filter((k) => /^[A-Z][A-Z0-9_]*-[1-9][0-9]*$/.test(k)))].sort();
    if (unique.length === 0) return [];
    const jql = `key in (${unique.join(", ")})`;
    return searchIssues(jql, DEFAULT_ISSUE_FIELDS, 2);
  }

  async function getProjectComponents(projectKey: string): Promise<JiraComponent[]> {
    const res = await http.requestJsonOrNull(
      `/rest/api/3/project/${encodeURIComponent(projectKey)}/components`,
    );
    if (!Array.isArray(res)) return [];
    return res
      .map((item) => {
        const parsed = z.object({ id: z.string(), name: z.string() }).safeParse(item);
        return parsed.success ? parsed.data : null;
      })
      .filter((item): item is JiraComponent => item !== null);
  }

  async function getIssueLinkTypes(): Promise<JiraIssueLinkType[]> {
    const res = await http.requestJsonOrNull("/rest/api/3/issueLinkType");
    const parsed = z
      .object({
        issueLinkTypes: z
          .array(z.object({ id: z.string(), name: z.string(), inward: z.string(), outward: z.string() }))
          .default([]),
      })
      .safeParse(res);
    return parsed.success ? parsed.data.issueLinkTypes : [];
  }

  async function getCreateIssueMetadata(projectKey: string): Promise<CreateIssueTypeMeta[]> {
    const res = await http.requestJsonOrNull(
      `/rest/api/3/issue/createmeta/${encodeURIComponent(projectKey)}/issuetypes`,
    );
    const listSchema = z.object({
      issueTypes: z.array(z.object({ id: z.string(), name: z.string() })).optional(),
      values: z.array(z.object({ id: z.string(), name: z.string() })).optional(),
    });
    const parsedList = listSchema.safeParse(res);
    if (!parsedList.success) return [];
    const issueTypes = parsedList.data.issueTypes ?? parsedList.data.values ?? [];

    const results: CreateIssueTypeMeta[] = [];
    for (const it of issueTypes) {
      const fieldsRes = await http.requestJsonOrNull(
        `/rest/api/3/issue/createmeta/${encodeURIComponent(projectKey)}/issuetypes/${encodeURIComponent(it.id)}`,
      );
      const fieldsSchema = z.object({
        fields: z.array(
          z.object({
            fieldId: z.string().optional(),
            key: z.string().optional(),
            name: z.string(),
            required: z.boolean().default(false),
            hasDefaultValue: z.boolean().default(false),
            allowedValues: z
              .array(z.object({ id: z.string().optional(), name: z.string().optional() }))
              .optional(),
          }),
        ).optional(),
        values: z.array(
          z.object({
            fieldId: z.string().optional(),
            key: z.string().optional(),
            name: z.string(),
            required: z.boolean().default(false),
            hasDefaultValue: z.boolean().default(false),
            allowedValues: z
              .array(z.object({ id: z.string().optional(), name: z.string().optional() }))
              .optional(),
          }),
        ).optional(),
      });
      const parsedFields = fieldsSchema.safeParse(fieldsRes);
      const rawFields = parsedFields.success
        ? (parsedFields.data.fields ?? parsedFields.data.values ?? [])
        : [];
      results.push({
        id: it.id,
        name: it.name,
        fields: rawFields.map((fld) => {
          const out: CreateIssueFieldMeta = {
            key: fld.fieldId ?? fld.key ?? fld.name,
            name: fld.name,
            required: fld.required,
            hasDefaultValue: fld.hasDefaultValue,
          };
          if (fld.allowedValues) {
            out.allowedValues = fld.allowedValues.map((av) => {
              const entry: { id?: string; name?: string } = {};
              if (av.id !== undefined) entry.id = av.id;
              if (av.name !== undefined) entry.name = av.name;
              return entry;
            });
          }
          return out;
        }),
      });
    }
    return results;
  }

  async function createIssue(params: CreateIssueParams): Promise<{ id: string; key: string }> {
    const fields: Record<string, unknown> = {
      project: { key: params.projectKey },
      issuetype: { name: params.issueTypeName },
      summary: params.summary,
      description: textToAdf(params.descriptionText),
      ...(params.extraFields ?? {}),
    };
    if (params.labels && params.labels.length > 0) {
      fields["labels"] = [...params.labels];
    }
    if (params.priorityName) {
      fields["priority"] = { name: params.priorityName };
    }

    // Never blindly retry a create!
    const res = await http.requestJson("/rest/api/3/issue", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ fields }),
      retryable: false,
    });
    const parsed = z.object({ id: z.string(), key: z.string() }).safeParse(res.data);
    if (!parsed.success) {
      throw new AppError("INTERNAL_ERROR", "Jira createIssue returned unexpected payload.", false);
    }
    return parsed.data;
  }

  async function linkIssues(params: {
    typeName: string;
    inwardIssueKey: string;
    outwardIssueKey: string;
  }): Promise<void> {
    await http.requestJson("/rest/api/3/issueLink", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        type: { name: params.typeName },
        inwardIssue: { key: params.inwardIssueKey },
        outwardIssue: { key: params.outwardIssueKey },
      }),
      retryable: false,
    });
  }

  async function addComment(issueKey: string, text: string): Promise<void> {
    await http.requestJson(`/rest/api/3/issue/${encodeURIComponent(issueKey)}/comment`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ body: textToAdf(text) }),
      retryable: false,
    });
  }

  async function hasProjectPermission(projectKey: string, permission: "ADMINISTER_PROJECTS" | "CREATE_ISSUES"): Promise<boolean> {
    const res = await http.requestJsonOrNull(
      `/rest/api/3/mypermissions?projectKey=${encodeURIComponent(projectKey)}&permissions=${permission}`,
    );
    const parsed = z
      .object({
        permissions: z
          .object({
            ADMINISTER_PROJECTS: z.object({ havePermission: z.boolean() }).optional(),
            CREATE_ISSUES: z.object({ havePermission: z.boolean() }).optional(),
          })
          .optional(),
      })
      .safeParse(res);
    return parsed.success && parsed.data.permissions?.[permission]?.havePermission === true;
  }

  return {
    getJiraIssue,
    getLinkedIssues,
    searchIssues,
    getProjectComponents,
    getIssueLinkTypes,
    getCreateIssueMetadata,
    createIssue,
    linkIssues,
    addComment,
    hasProjectAdminPermission: projectKey => hasProjectPermission(projectKey, "ADMINISTER_PROJECTS"),
    hasProjectPermission,
  };
}
