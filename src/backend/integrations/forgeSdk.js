import api, { assumeTrustedRoute, route } from "@forge/api";

// Narrow JS boundary to isolate @forge/api declaration conflict with exactOptionalPropertyTypes.
export function requestAsUser(pathTemplate, params, init) {
  const path = route([pathTemplate], ...params);
  return api.asUser().requestJira(path, init);
}

export function requestConfluenceAsUser(pathTemplate, params, init) {
  const path = route([pathTemplate], ...params);
  return api.asUser().requestConfluence(path, init);
}

export function requestJiraPathAsUser(pathWithQuery, init) {
  const path = pathWithQuery.split("?", 1)[0];
  if (!/^\/rest\/api\/3(?:\/[a-zA-Z0-9_-]+)+$/.test(path) || pathWithQuery.includes("#")) {
    throw new Error("Invalid Jira REST path");
  }
  return api.asUser().requestJira(assumeTrustedRoute(pathWithQuery), init);
}

export function requestConfluencePathAsUser(pathWithQuery, init) {
  if (!/^\/wiki\/api\/v2\/pages\/[0-9]+(?:\?body-format=atlas_doc_format)?$/.test(pathWithQuery)) {
    throw new Error("Invalid Confluence page path");
  }
  return api.asUser().requestConfluence(assumeTrustedRoute(pathWithQuery), init);
}
