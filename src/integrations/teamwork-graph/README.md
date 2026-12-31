# Teamwork Graph integration

The provider reads viewer-visible Jira relationships for an issue. It resolves the Jira issue to an ARI using the installation cloud and numeric issue ID, then queries blocking, blocked-by, and linked work. The mapper preserves direction and provenance. Pagination, time budgets, and result caps are reflected in coverage warnings.

[`provider.ts`](provider.ts) coordinates requests, [`client.ts`](client.ts) validates Graph responses, [`queries.ts`](queries.ts) defines the query, and [`mapper.ts`](mapper.ts) maps relationship edges. The [Forge runtime](../../backend/forgeRuntime.ts) supplies the viewer transport. The backend context service and Radius discovery action handle any eligible Jira-link fallback.

```sh
npm test -- tests/teamwork-graph
```
