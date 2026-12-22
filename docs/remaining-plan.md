# BlastRadius — Remaining Tasks & Handoff Plan

> **Note:** The existing root [plan.md](../plan.md) is the original Member 1 implementation plan and is intentionally kept unchanged. This document is the handoff plan for everything left after `production` deployment `2.0.0`.

## 1. Current Verified Snapshot (Dec 22, 2026)

- **Forge App ID:** `ari:cloud:ecosystem::app/bd89e183-c93d-41f5-9eb5-43586df60ff0`
- **Git `HEAD`:** `e98d7db` (synced with `origin/main` before the `PRIVACY.md` fill-in and these two handoff docs — commit and push them!)
- **Local checks last passed on `b26e0d6`:** `tsc --noEmit` (0 errors), `vitest run` (**8 test files, 78 passed**), `vite build` (incl. `@dagrejs/dagre` + polished `graph.tsx`), `forge lint` (`No issues found.`).
- **Deployments:**
  - `development` — version **`2.7.0`** (Runs on Atlassian eligible)
  - `production` — version **`2.0.0`** (Runs on Atlassian eligible, deployed Dec 22, 2026 13:55:55 UTC)
- **Installations on `one-atlas-i4o2n.atlassian.net`:**
  - `development` (`48906514-67c3-41f0-975e-00e5adee6a3b`, v2, Up-to-date) — Jira + Confluence
  - `production` (`dc7a5762-1d14-417e-92a6-d8fc81aa1139`, v2, Up-to-date) — Jira + Confluence
- **Confluence demo evidence page ID (on `one-atlas-i4o2n`):** `3506177`
- **Demo Jira issues (on `one-atlas-i4o2n`):**
  - `PAY-1` — *Replace amount by total_amount*
  - `PAY-2` — *[BlastRadius] Mitigate break for checkout-service (amount)* (linked to `PAY-1` via `relates to`)

### Module Completion Status

| Module | Status |
| --- | --- |
| Forge infrastructure | Working |
| Jira integration | Working |
| Confluence integration | Working (page `3506177` verified) |
| Backend algorithms | Working |
| Frontend (incl. Dagre Impact Map polish) | Working (`2.7.0` dev / `2.0.0` prod) |
| API regression analysis | Working |
| Impact map | Working |
| Counterfactual simulation | Working |
| Jira mitigation task creation | Working |
| Radius Rovo agent | Core workflow verified |
| Teamwork Graph | Verified live on dev (`BLOCKS`, `BLOCKED_BY`, `LINKED` all `httpStatus: 200`, `errorCount: 0`; `LINKED` returned `edgeCount: 1`) + Jira-link fallback in place for `not implemented` errors |
| MCP server (`blastradius-mcp`) | Verified live on dev (all 4 read-only tools confirmed in `forge logs`) |
| **Privacy policy (`PRIVACY.md`)** | **Drafted locally — needs commit & push** |
| **Production smoke test (`2.0.0`)** | **Pending** (no invocations in `forge logs --environment production` yet) |
| **Judges' installation link** | **Pending** (Developer Console still set to *Not sharing*) |
| **Demo video recording** | **Pending** (script ready in [demo-video-script.md](demo-video-script.md)) |
| **README / Submission polish** | **Pending / Recommended** |

---

## 2. Files Ready to Commit & Push (from this handoff)

| File | Purpose |
| --- | --- |
| `PRIVACY.md` | Accurate Runs-on-Atlassian privacy policy matching `manifest.yml` scopes and `@forge/kvs` storage (required URL for Distribution form). |
| `docs/remaining-plan.md` | This handoff checklist. |
| `docs/demo-video-script.md` | Complete scene-by-scene demo video script + 3-minute cut + backup lines. |

*(Optional if your team wants one more doc before submitting: expand root [README.md](../README.md) with problem statement, features, screenshots, architecture diagram, Runs on Atlassian badge/note, and link to [demo-and-release.md](demo-and-release.md).)*

---

## 3. Step-by-Step Checklist on Friend's Laptop

### Step 1 — Repo setup & push docs (5 min)
1. Clone/pull `https://github.com/EvilLucifer00/Blast_Radius.git` on `main`.
2. Ensure **Node.js 22.x** (`>=22.12 <23`), **npm 10+**, and `@forge/cli` (run `forge login` in your own terminal if needed, using an Atlassian API token from `https://id.atlassian.com/manage/api-tokens`).
3. Confirm `PRIVACY.md`, `docs/remaining-plan.md`, and `docs/demo-video-script.md` are committed and pushed to `origin/main` so `https://github.com/EvilLucifer00/Blast_Radius/blob/main/PRIVACY.md` is live and non-empty.
4. *(If you make any code edits)* Run:
   ```sh
   npm ci
   npm run check
   npm run build
   forge lint
   ```
   Remember: if you edit `src/`, `manifest.yml`, or `resources/`, redeploy to `development`, smoke-test, then redeploy to `production` (`forge deploy --environment production`).

### Step 2 — Run the production smoke test on `one-atlas-i4o2n.atlassian.net` (5 min)
Because `development` and `production` keep **separate Forge KVS storage**, `production` starts blank until configured once.

> Note: Since both `development` and `production` are installed on `one-atlas-i4o2n.atlassian.net`, Jira currently shows two BlastRadius panels. Pick the **production** one (no `DEVELOPMENT` badge).

1. Open **`PAY-1`** → **BlastRadius (production)** → **Project configuration**.
2. Generate or copy the demo config JSON:
   - Either copy `tmp/blastradius-demo-project.json` (gitignored — only on the first laptop) **or** generate it directly on any laptop:
     ```sh
     node --experimental-strip-types --input-type=module -e "import { buildPaymentDemoConfig } from './src/backend/config/demo.config.ts'; console.log(JSON.stringify(buildPaymentDemoConfig('PAY'), null, 2))"
     ```
   - Set all three Confluence page ID arrays to **`["3506177"]`**:
     ```json
     "contractPageIds": ["3506177"],
     "consumerPageIds": ["3506177"],
     "decisionPageIds": ["3506177"]
     ```
   - Click **Save project configuration**.
3. In the candidate response contract, rename **`amount`** → **`total_amount`** (keep `type: "number"`, `required: true`) and click **Analyze impact**.
4. Verify all 5 tabs:
   - **Overview:** Risk **65/100**, **7 findings** (`HOLD_FOR_REVIEW` / `HIGH` — verify exact label shown by UI).
   - **Impact map:** Polished **Dagre** map renders cleanly (Payment Service → Checkout/Mobile/Refund → Order/Invoice/Notification) + **Related Jira work** appears below the map.
   - **Evidence:** Contracts (`payment-api-v1`, `consumer-checkout`, `consumer-mobile`, `consumer-refund`), Confluence **`ADR-017`** (`3506177`), Jira `PAY-1`, and related work.
   - **Simulate:** Pick **Restore removed response fields** → **65 → 0** (`7` resolved, `0` remaining, `0` introduced).
   - **Mitigation:** Analysis ID appears and task preview loads (no need to create duplicate Jira tasks).
5. Verify **production logs**:
   ```sh
   forge logs --environment production --since 30m --grouped
   ```
   Confirm no unexpected `ERROR` entries.
6. *(Optional)* Verify **Radius** (production) and a test **MCP** agent calling production tools once each (note: if both dev and prod apps are installed on `one-atlas-i4o2n`, uninstalling `development` first makes testing and video recording much cleaner — see Step 6).

### Step 3 — Generate the Judges' Installation Link (5 min)
1. Open [BlastRadius Distribution Console](https://developer.atlassian.com/console/myapps/bd89e183-c93d-41f5-9eb5-43586df60ff0/manage/distribution).
2. Click **Edit** under **Distribution controls**.
3. Fill every required field:
   - **Distribution Status:** **Sharing with anyone**
   - **Company/Department\*:** `BlastRadius Team` (or your team name)
   - **Customer support contact\*:** maintainer email **or** `https://github.com/EvilLucifer00/Blast_Radius/issues`
   - **Privacy policy\*:** `https://github.com/EvilLucifer00/Blast_Radius/blob/main/PRIVACY.md` *(confirm it opens publicly before pasting!)*
   - **Terms of service:** optional (leave blank)
   - **Personal Data Declaration\*:** **`Yes`** — *required accurately because saved `AnalysisContext` snapshots store `issue.assigneeId` (Atlassian `accountId`) in Forge KVS without a TTL shorter than 24 hours. Approval records expire in 10 minutes, but snapshots do not.*
4. Click **Save changes**.
5. Under **Installation link**, make sure **both `Jira` and `Confluence`** are selected.
6. Copy the generated **Installation link** and store it in your submission form.

### Step 4 — Verify the installation link & judge instructions (5 min)
- Ideally open the installation link on a **second clean Atlassian site** (or with another teammate's test site) to prove an external admin can:
  1. Install on **Jira** and connect **Confluence** on the same site.
  2. Confirm `read:graph:issue:jira` permission under **Atlassian Administration → Apps → Sites → Connected apps → BlastRadius → Permissions**.
  3. Follow steps 2–6 of [demo-and-release.md](demo-and-release.md#install-and-set-up-the-judge-demo) verbatim (including creating the Confluence page from [demo-confluence-evidence.md](demo-confluence-evidence.md)).
- Record any friction and update `docs/demo-and-release.md` if needed.

### Step 5 — Optional: Protocol-level MCP Inspector check
Not required if Rovo Studio MCP testing is sufficient, but nice if judges ask for an external MCP client test:
1. Site/org admin opens **Connected apps → BlastRadius → View app details → Details → Tools → Expose tools to MCP-compatible apps** and enables the 4 read-only tools.
2. Connect MCP Inspector (Streamable HTTP) to:
   `https://mcp.atlassian.com/forge/bd89e183-c93d-41f5-9eb5-43586df60ff0`
3. Complete OAuth consent, list tools (confirm **4** tools, `prepare-mitigation` **excluded**), and call each once.

### Step 6 — Optional cleanup, README polish, video & submission
1. **Clean Jira UI before recording the video:** Uninstall the duplicate **`development`** installation on `one-atlas-i4o2n.atlassian.net` (`forge uninstall` — confirm the ID/environment before running!) so only the **production `2.0.0`** BlastRadius panel and `Radius` agent appear in Jira. *Only do this if you no longer need the dev install on that site; dev data is separate from prod.*
2. **Polish `README.md`** (currently 9 lines) with:
   - Elevator pitch & problem statement
   - Feature overview (Analysis, Dagre Impact Map, Evidence & ADR-017, Counterfactual Simulation, Human-approved Mitigation, Radius Rovo Agent, MCP Server)
   - Runs on Atlassian note + Architecture summary
   - Links to `docs/demo-and-release.md`, `docs/demo-confluence-evidence.md`, `docs/architecture.md`, and `PRIVACY.md`
   - Live installation link (if public/allowed by hackathon rules) & demo video link
3. **Record the demo video** using [demo-video-script.md](demo-video-script.md).
4. **Final submission packet check:**
   - [ ] Production version `2.0.0` (or latest) smoke-tested & clean `forge logs --environment production`
   - [ ] `PRIVACY.md` pushed and URL reachable in incognito
   - [ ] Judges' installation link generated (Jira + Confluence selected, *Sharing with anyone*, Personal Data = *Yes*)
   - [ ] Judge setup guide included in submission text (`docs/demo-and-release.md` + `docs/demo-confluence-evidence.md`)
   - [ ] Demo video uploaded & viewable without login (public or unlisted)
   - [ ] GitHub repository clean & public (or judge-accessible), no secrets or `.env` files committed (`tmp/` stays gitignored)
   - [ ] Check whether any hackathon requires listing **app contributors**, **screenshots**, **team bios**, or **AI usage disclosure**

---

## 4. Honest Caveats to Preserve (Do Not Overclaim)

- **Risk score (`65/100`) is a deterministic engineering heuristic**, not an outage probability.
- **Simulation (`65 → 0`) is counterfactual** — it does not edit code, deploy services, or satisfy elapsed deprecation cycles.
- **Linked Jira issues (`PAY-1` ↔ `PAY-2`) provide investigation context**, not proof of a runtime dependency or production failure.
- **Teamwork Graph (`jiraWorkItemHierarchy`)** succeeded for all 3 kinds (`BLOCKS`, `BLOCKED_BY`, `LINKED`) on dev (`errorCount: 0`), but earlier on the same tenant Atlassian returned transient `400 "not implemented"` errors during indexing; BlastRadius gracefully falls back to viewer-visible Jira issue links (`source: "JIRA"`) while keeping `TEAMWORK_GRAPH` coverage honestly marked incomplete/partial.
- **Mitigation tasks are created only after explicit human approval in the UI** — Radius and MCP tools are strictly read-only.
- **Note on `PAY-1` link label:** On `one-atlas-i4o2n`, `PAY-1` links to `PAY-2` with **`relates to`** (so `LINKED` returns it). If you want `BLOCKS`/`BLOCKED_BY` shown in the demo video instead, link `PAY-1` **blocks** `PAY-2` (or a new issue) and re-run **Analyze impact**.
