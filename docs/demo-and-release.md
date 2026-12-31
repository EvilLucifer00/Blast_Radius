# BlastRadius demo and release

## Maintainer release

The existing Forge app is `bd89e183-c93d-41f5-9eb5-43586df60ff0`. The demo uses Jira, Confluence, and Rovo on the same Atlassian site. Each site and Forge environment needs its own project configuration and saved analysis.

1. From the repository root, with Node.js 22 and a supported Forge CLI, run `npm ci`, `npm run check`, `npm run build`, and `forge lint --environment development`. Verify the Jira panel, Teamwork Graph evidence, Radius actions, and MCP tools on the development installation.
2. After the owner approves production deployment, run `forge deploy --environment production` and record the Forge version. Install and smoke-test that version on an owner-controlled site before sending an installation link to judges.
3. In the [Atlassian developer console](https://developer.atlassian.com/console/myapps/), open **BlastRadius → Distribution → Distribution controls → Edit**. Choose **Sharing** for judges outside your organization, then fill in the app details and select **Save changes**. Select **Jira** and **Confluence**, copy the installation link, and share it with the judge who administers the target site. [Atlassian distribution instructions](https://developer.atlassian.com/platform/forge/distribute-your-apps/)

## Install and set up the judge demo

1. As site admin, open the installation link and select the target site. Review the permissions and install BlastRadius on Jira. Complete the Confluence installation or connection for the same site. Verify both in [Atlassian Administration](https://admin.atlassian.com/) under **Apps → Sites → your site → Connected apps → BlastRadius**. Under **Permissions**, confirm Jira work-item access for Teamwork Graph (`read:graph:issue:jira`). Make sure Rovo is already available on that site. [Teamwork Graph scopes](https://developer.atlassian.com/platform/teamwork-graph/scopes/)
2. In a dedicated Jira demo project, create an issue titled **Replace amount by total_amount** and another titled **Refund integration depends on payment response**. Before running analysis, open the first issue and use **Add → Linked work item**, choose **blocks**, and select the second issue. Record the actual issue keys. Use demo records that the verifying account can browse.
3. In an accessible Confluence space, create a page named **FinPay contract evidence**. Paste each object from [Confluence demo evidence](demo-confluence-evidence.md) into its own code block and publish. Record the numeric ID after `/pages/` in the published URL.
4. Generate the synthetic project configuration from the repository root. Replace `PAY` with the project key on your site. This command prints the JSON.

   ```sh
   node --experimental-strip-types --input-type=module -e "import { buildPaymentDemoConfig } from './src/backend/config/demo.config.ts'; console.log(JSON.stringify(buildPaymentDemoConfig('PAY'), null, 2))"
   ```

   In the JSON, put the actual Confluence page ID as a string in each of `contractPageIds`, `consumerPageIds`, and `decisionPageIds`. As project admin, open the first Jira issue, open **BlastRadius → Project configuration**, paste the JSON, and select **Save project configuration**.
5. In the candidate response contract, rename `amount` to `total_amount` and retain the field type and required flag. Select **Analyze impact**. Record the saved analysis ID from **Mitigation**. Open **Evidence** and **Impact map** and check the related Jira record for the linked issue, its direction, source reference, and retrieval time. Check the source label for Teamwork Graph or Jira issue-link fallback, and retain any Graph coverage warning. Open the Jira source link to confirm it matches the issue selected in step 2. If the scope is granted and the link is visible in Jira but the query returns zero rows, retain that result and recheck after indexing. A Jira link does not establish a runtime dependency.
6. In **Simulate**, choose **Restore removed response fields** and inspect resolved, remaining, and introduced findings. Preserve any coverage warnings. The shared development demo previously reported risk 65/100 → 0/100 and seven resolved findings. Use the new site's actual result when reporting the demo.

## Radius and MCP verification

Use actual IDs from the current site. Select **Radius** in Jira's **Ask Rovo** panel, then run each action separately. Copy the exact finding ID of an `amount` regression from investigation output for the evidence lookup.

| Action | Arguments | Check |
| --- | --- | --- |
| `investigate-change` | `issueKey`, `analysisId` | Returns that saved analysis and its findings |
| `discover-related-work` | `issueKey` | Returns the visible linked work item and the correct direction |
| `get-regression-evidence` | `analysisId`, `findingId` | Returns evidence for that finding with source type and reference |
| `simulate-change` | `analysisId`, `scenario: RESTORE_REMOVED_FIELDS` | Returns a comparison for the saved analysis |
| `prepare-mitigation` | `analysisId` | Returns a preview for human review |

For a supported MCP consumer, open **Ask Rovo → agent selector → Create agent → Skip to manual step**. Under **Tools → Add tools → Connected apps**, select the BlastRadius tools and add the first four from the table. Publish a test agent under a distinct name, select it, and run those four checks separately. Correlate each run with its Forge action log. The mitigation preview is a Radius action. [Rovo Studio test instructions](https://developer.atlassian.com/platform/forge/build-a-hello-world-rovo-mcp/)

For protocol-level testing with an existing MCP client, have a site or organization admin open **Connected apps → BlastRadius → View app details → Details → Tools → Expose tools to MCP-compatible apps**, then enable the four read-only tools. Connect to `https://mcp.atlassian.com/forge/bd89e183-c93d-41f5-9eb5-43586df60ff0` via Streamable HTTP, complete Atlassian OAuth consent for the test site, list tools, and invoke each listed tool with the table arguments. Record the client responses and corresponding Forge invocations. [Forge Rovo MCP reference](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-mcp/) · [MCP Inspector](https://modelcontextprotocol.io/docs/2026-07-28/tools/inspector)
