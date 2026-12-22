# BlastRadius — Complete Demo Video Script

> **Two cut options included:**
> - **Full cut (~5:00)** — covers every module, technical detail, Rovo Agent, MCP server, and security guardrail.
> - **Tight cut (~3:00)** — marked at the end if your hackathon enforces a strict 3-minute limit.

---

## 1. Pre-Recording Checklist (do once, ~5 min before recording)

1. **Clean screen:** Hide bookmarks bar, close unrelated tabs, mute OS notifications, set browser zoom to **110%–125%**, record at **1080p** (1920×1080), 30 fps.
2. **Use the `production` (`2.0.0`) install on `one-atlas-i4o2n.atlassian.net`:**
   - Optional: uninstall the `development` install first so only **one** BlastRadius panel and **one** `Radius` agent appear.
3. **Open tabs ready in order:**
   - **Tab 1:** Jira issue **`PAY-1`** (*Replace amount by total_amount*) with BlastRadius production config saved (`contractPageIds`, `consumerPageIds`, `decisionPageIds` = `["3506177"]`).
   - **Tab 2:** Confluence page **`FinPay - API Contracts and Architecture Decisions`** (`3506177`).
   - **Tab 3:** `PAY-2` (*[BlastRadius] Mitigate break for checkout-service (amount)*) — optional quick cutaway.
   - **Tab 4:** Ask Rovo panel ready with **`Radius`** and **`BlastRadius MCP Test`** already created and published.
4. **Have copied in a scratchpad (off-screen):**
   - Exact saved **`analysisId`** (e.g. from `PAY-1` → **Mitigation**; previously on dev it was `AN-PAY-1-mxyqlb5n-662309be` — **use your live production ID!**)
   - Exact finding ID: `CONTRACT_BREAK:payment-api-v1:checkout-service:amount`
   - Scenario enum: `RESTORE_REMOVED_FIELDS`
5. **Security check:** Never show API tokens, `forge login`, private emails, or raw terminal credentials on camera.

---

## 2. Verified Facts & Numbers Cheat-Sheet

| Item | Verified value |
| --- | --- |
| App name & platform | **BlastRadius** — single Atlassian Forge app (`nodejs22.x`), **Runs on Atlassian** eligible |
| External infra / LLM keys | **None** — no external server, no external DB, no third-party AI API, no egress URLs |
| OAuth scopes (5) | `read:jira-work`, `write:jira-work`, `read:page:confluence`, `read:graph:issue:jira`, `storage:app` |
| Endpoint & breaking change | `POST /payments` (`payment-api-v1` v1.0) — renames required response field `amount` → `total_amount` |
| Direct breaking consumers | `checkout-service`, `mobile-service`, `refund-service` |
| Indirect (transitive) services | `order-service` (via checkout), `invoice-service` (via refund), `notification-service` (via order) |
| Policy / ADR | Confluence `ADR-017` (*Backward Compatibility Policy*, page `3506177`, min 2 deprecation cycles, `HIGH`) |
| Risk formula weights | Contract `30` · Dependency `20` · Decision `20` · Incident `15` · Testing `10` · Conflict `5` |
| Demo score (before → after) | **`65/100`** (`HOLD_FOR_REVIEW`, 7 findings) → **`0/100`** with `RESTORE_REMOVED_FIELDS` (7 resolved, 0 remaining, 0 introduced) |
| Radius Rovo Agent actions (5) | `investigate-change`, `discover-related-work`, `get-regression-evidence`, `simulate-change`, `prepare-mitigation` *(all read-only `GET`)* |
| MCP server module | `rovo:mcp` (`blastradius-mcp`) exposing **4** read-only tools *(excludes `prepare-mitigation`)* |
| Approval TTL & safety | 10-minute approval bound to user `accountId`, `CREATE_ISSUES` check, idempotent create, `asUser()` re-auth on reads |

*(Note: verify whether the live production UI displays risk level `HIGH` for score `65` — thresholds are `≥75 CRITICAL`, `≥50 HIGH`, `≥25 MEDIUM`, `<25 LOW`.)*

---

## 3. Full Script (~5:00)

### Scene 1 — Hook & The Problem (`0:00 – 0:25`)
- **On screen:** Jira issue **`PAY-1`** (*Replace amount by total_amount*). Highlight the description bullets: remove `amount`, add `total_amount` on `POST /payments`.
- **Narration:**
  > "Every engineering team knows this moment: someone opens a simple ticket — rename one response field from `amount` to `total_amount` on `POST /payments`. It looks harmless in isolation. Then Checkout breaks, Mobile breaks, Refunds fail, and it violates a backward-compatibility ADR written months ago in Confluence.
  > This is **BlastRadius** — a native Atlassian Forge app that investigates software changes before they ship, explains exact evidence across Jira, Confluence, and Teamwork Graph, simulates safer alternatives, and keeps humans in control of every write."

---

### Scene 2 — Architecture & Atlassian Platform Fit (`0:25 – 0:55`)
- **On screen:** Quick slide or architecture diagram (from `docs/architecture.md`), highlighting: `Jira Issue Panel + Rovo Agent (Radius) + Teamwork Graph + Confluence + Rovo MCP` all inside **Atlassian Forge**.
- **Narration:**
  > "Everything you are about to see runs inside **one Atlassian Forge app** on Node 22 — **eligible for the Runs on Atlassian program**. There are no external servers, no external databases, no third-party LLM API keys, and zero egress URLs.
  > It uses five minimal scopes — Jira read/write, Confluence page read, Teamwork Graph issue read, and Forge app storage. Every read runs strictly as the calling user with `asUser()`, and writes only happen after explicit human approval in the UI."
- **On-screen badge:** `Runs on Atlassian · Zero External Servers · 5 Minimal Scopes · asUser()`

---

### Scene 3 — Running Impact Analysis & Overview Tab (`0:55 – 1:40`)
- **On screen:** On **`PAY-1`**, open the **BlastRadius** issue panel → show the candidate contract editor (`amount` renamed to `total_amount`, type `number`, required `true`) → click **Analyze impact** → land on **Overview**.
- **Narration:**
  > "Right inside `PAY-1`, I've proposed renaming `amount` to `total_amount`, keeping type `number` and required `true`. I click **Analyze impact**.
  > BlastRadius pulls the Jira issue, linked Confluence contract and policy pages, and Teamwork Graph relationships, then runs a deterministic backend analysis pipeline.
  > On **Overview**, BlastRadius returns a **65 out of 100 risk score — HIGH**, with a **`HOLD_FOR_REVIEW`** recommendation and **7 findings**.
  > Notice it's honest: this score is a weighted engineering heuristic — Contract 30, Dependency 20, Decision 20, Incident 15, Testing 10, Conflict 5 — **not** an outage probability. And the yellow coverage notice calls out exactly what is missing or treated as context-only."
- **On-screen callout:** `65/100 HIGH · HOLD_FOR_REVIEW · 7 Findings · Weighted Heuristic (not outage probability)`

---

### Scene 4 — Interactive Impact Map & Teamwork Graph (`1:40 – 2:15`)
- **On screen:** Click the **Impact map** tab. Slowly zoom/hover/select **`Checkout Service`**, scroll briefly through **Directed impact paths**, then scroll down to **Related Jira work**.
- **Narration:**
  > "Next is the **Impact map**, laid out with Dagre. You immediately see **Payment Service** at the source, three **confirmed direct breaks** — Checkout, Mobile, and Refund — and three **potential transitive impacts** downstream: Order, Invoice, and Notification.
  > Selecting a node highlights its exact finding and directed propagation path — solid contract evidence, never guesswork.
  > Scrolling below the map shows **Related Jira work** retrieved from **Teamwork Graph** — here the `LINKED` edge to `PAY-2` with its Atlassian ARI and retrieval timestamp. Crucially, BlastRadius never turns a Jira link into a fake runtime dependency; links justify investigation, while contract evidence proves incompatibility. And if Teamwork Graph ever reports an unsupported query on a fresh tenant during indexing, BlastRadius gracefully falls back to viewer-visible Jira issue links and keeps coverage honestly marked incomplete."
- **On-screen callout:** `3 Confirmed Breaks · 3 Potential Downstream · Teamwork Graph LINKED + Honest Fallback`

---

### Scene 5 — Evidence & Confluence ADR Provenance (`2:15 – 2:45`)
- **On screen:** Click the **Evidence** tab. Show **Contract requirements**, **Related work**, and **Decision records** (`ADR-017`). Briefly cut to **Tab 2** (Confluence page `3506177`) for 3 seconds to show it's live data.
- **Narration:**
  > "Every finding traces back to real citations in **Evidence**: the provider contract `payment-api-v1`, each affected consumer's declared expectations, the Jira and Teamwork Graph links, and **ADR-017 — Backward Compatibility Policy**, pulled directly from this live Confluence page requiring at least two deprecation cycles.
  > Every saved snapshot is also **re-authorized on later reads** — if a viewer loses access to a linked Jira issue or a Confluence page version changes, BlastRadius fails closed instead of leaking stale or private data."
- **On-screen callout:** `Live Confluence Page 3506177 · ADR-017 · Re-authorized on Every Read`

---

### Scene 6 — Counterfactual Simulation (`2:45 – 3:15`)
- **On screen:** Click the **Simulate** tab → choose **Restore removed response fields** (`RESTORE_REMOVED_FIELDS`) → run simulation → show before/after comparison.
- **Narration:**
  > "Now instead of just saying 'don't ship this', let's test a safer alternative. Under **Simulate**, I select **Restore removed response fields** — keeping both the old `amount` and new `total_amount`.
  > BlastRadius clones the contract and runs the **exact same engine** against the same evidence revisions. Risk drops from **65 to 0**, **all 7 findings resolve**, **0 remain**, and **0 new findings are introduced**, with comparable coverage.
  > And BlastRadius is explicit: a simulation does **not** edit code, deploy services, or satisfy elapsed deprecation cycles — it lets engineers compare options before committing work."
- **On-screen callout:** `65 → 0 · 7 Resolved · 0 Remaining · 0 Introduced · Non-destructive Counterfactual`

---

### Scene 7 — Human-in-the-Loop Mitigation (`3:15 – 3:45`)
- **On screen:** Click the **Mitigation** tab. Show the **saved Analysis ID**, the task preview list (original vs simulated option), approval requirement, and briefly switch to **`PAY-2`** to show an already-created mitigation task linked back to `PAY-1`.
- **Narration:**
  > "Under **Mitigation**, BlastRadius turns those findings into concrete, reviewable follow-up tasks tied to the saved analysis ID.
  > Nothing is ever written silently. Creating Jira tasks requires **CREATE_ISSUES** permission and an explicit human approval record bound to your own Atlassian `accountId` that **expires after 10 minutes**, with idempotency keys preventing duplicate tickets on concurrent clicks. Here's `PAY-2`, a mitigation task created through this exact workflow."
- **On-screen callout:** `Human Approval Required · 10-min TTL · Idempotent Create · Account-Bound`

---

### Scene 8 — Radius Rovo Agent (`3:45 – 4:20`)
- **On screen:** Open **Ask Rovo → Radius** on `PAY-1`. Show a quick live prompt (e.g., *"Investigate PAY-1 and explain the most critical finding, then simulate keeping both fields"*).
- **Narration:**
  > "BlastRadius also ships **Radius**, a native **Rovo Agent** powered by five Forge actions: `investigate-change`, `discover-related-work`, `get-regression-evidence`, `simulate-change`, and `prepare-mitigation`.
  > Every single one of those five actions is **read-only**. Radius can investigate, cite evidence, simulate presets, and draft mitigation previews — it can never create, edit, or transition Jira issues directly. And it treats all retrieved document text as untrusted data to defend against prompt injection."
- **On-screen callout:** `5 Read-Only GET Actions · Prompt-Injection Guardrails · Human Review Required`

---

### Scene 9 — Reusable MCP Server (`4:20 – 4:55`)
- **On screen:** Switch agent selector to **`BlastRadius MCP Test`** (the separate Rovo Studio agent connected via `rovo:mcp` / **Connected apps**). Briefly show its tool list (4 tools, **no** `prepare-mitigation`), then show the outputs from `investigate-change`, `discover-related-work` (`TEAMWORK_GRAPH` / `LINKED`), `get-regression-evidence`, and `simulate-change`.
- **Narration:**
  > "And because BlastRadius exposes a **`rovo:mcp` server** — *BlastRadius Engineering Tools* — other agents and MCP-compatible clients can reuse the same investigation tools without re-implementing them.
  > Notice the **least-privilege surface**: only the **four read-only investigation tools** are exposed — `prepare-mitigation` stays inside Radius. Here, a completely separate Rovo Studio agent calls `investigate-change` to retrieve the exact saved analysis, `discover-related-work` returning the live Teamwork Graph `LINKED` edge, `get-regression-evidence` returning the exact `CONTRACT` citations, and `simulate-change` returning the `65 → 0` comparison — all audited in Forge logs."
- **On-screen callout:** `rovo:mcp (blastradius-mcp) · 4 Read-Only Tools · Zero Mitigation Write Surface`

---

### Scene 10 — Security, Privacy & Close (`4:55 – 5:15`)
- **On screen:** Return to **PAY-1** Impact Map (or a crisp closing card showing: `BlastRadius v2.0.0 Production · Runs on Atlassian · Install Link + GitHub Repo`).
- **Narration:**
  > "To recap: BlastRadius combines Jira, Confluence, Teamwork Graph, Rovo, and MCP inside one Runs-on-Atlassian Forge app — turning a risky API rename into evidence-backed decisions, safe counterfactuals, and human-approved mitigation.
  > BlastRadius `2.0.0` is live in production, tested with 78 automated tests, strict TypeScript, Forge lint, and full end-to-end live verification. The install link and setup guide are right below — thanks for watching!"

---

## 4. Tight 3-Minute Cut (if hackathon cap is 3:00)

| Timestamp | Scene | Trim note |
| --- | --- | --- |
| `0:00 – 0:20` | Hook (`PAY-1`) | Go straight to the `amount` → `total_amount` risk |
| `0:20 – 0:40` | Architecture badge | One sentence: single Forge app, Runs on Atlassian, 5 minimal scopes, zero external servers |
| `0:40 – 1:10` | **Overview** (`65/100`, 7 findings) | Skip scrolling full formula; mention weighted heuristic in 1 line |
| `1:10 – 1:40` | **Impact map** + **Teamwork Graph** | Show Dagre map + `Related Jira work` (`LINKED`) |
| `1:40 – 2:00` | **Evidence** (`ADR-017` Confluence) | Skip switching to Confluence tab; show citation card directly |
| `2:00 – 2:20` | **Simulate** (`65 → 0`) | Show `RESTORE_REMOVED_FIELDS` result + "simulation ≠ deployed code" |
| `2:20 – 2:35` | **Mitigation** | Mention 10-min approval + point to `PAY-2` |
| `2:35 – 2:55` | **Radius + MCP** | Show `BlastRadius MCP Test` returning `discover-related-work` + `simulate-change` (4 read-only tools) |
| `2:55 – 3:00` | Close | Production `2.0.0`, 78 tests, install link in description |

---

## 5. Backup Narration (if Teamwork Graph hits a transient error while recording)

If Atlassian returns a temporary `"not implemented"` / partial status during your take:
> "Notice Teamwork Graph returned a partial status on this tenant right now. Rather than failing silently or hiding the gap, BlastRadius falls back to viewer-visible Jira issue links, labels the source honestly as `JIRA`, preserves relationship direction, and keeps `TEAMWORK_GRAPH` coverage marked incomplete — so engineers always know exactly what was verified."
