import api, { route } from "@forge/api";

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
  return api.asUser().requestJira(route`${pathWithQuery}`, init);
}

export function requestConfluencePathAsUser(pathWithQuery, init) {
  return api.asUser().requestConfluence(route`${pathWithQuery}`, init);
}
