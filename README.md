# Holdfast: sealed CAPA effectiveness checks for Jira

**Write the bar before the fix. Code, not people, reads the result.**

Demo video (4:31): https://youtu.be/tmlxhlgTx-w

Quality teams in medical devices, pharma and automotive must show that a corrective action worked (ISO 13485
clause 8.5.2). The usual effectiveness check is written after the fix and reads "no recurrence in 90 days". For a
defect seen six times a year, that check passes 22.8% of the time even if the fix changed nothing.

Holdfast is a Forge app for Jira that:

1. **Plans** the check from the nonconformance history in Jira: it counts the matching work items in the year before
   the fix and works out how long the team must watch to tell a real reduction from luck.
2. **Seals** the bar before the fix: metric JQL, baseline, watch window and rule are frozen in a SHA-256 hash chain,
   and the seal's hash is posted as a Jira comment so Jira's own history dates it.
3. **Reads the result in code** when the window ends: EFFECTIVE, NOT EFFECTIVE, INCONCLUSIVE or VOID, from an exact
   test of two Poisson rates. Nobody can call it early, and no model decides it.
4. **Gates closure**: a workflow validator blocks the CAPA's closing transition until the verdict is EFFECTIVE or an
   admin records an override, which stays on the record in red.
5. **Explains** with Rovo: the Effectiveness Reviewer agent (and the same tools over MCP) reads the sealed record and
   the verdict, and drafts plans, but never decides.

## Try it (about two minutes)

1. Install Holdfast on a Jira site (installation link in the Devpost entry).
2. Open a **company-managed** space (Jira's newer name for a project) where you are an admin, or be a Jira admin.
   Team-managed spaces don't store Holdfast's Occurred on dates, so the sample needs a company-managed one (in a
   team-managed space the page says so and offers no **Load sample data**). On a new
   site: **Create space** > **Kanban** > **Use template**, then set **How your space is managed** to
   **Company-managed**. Then open the space's **Effectiveness checks** page: a tab, or under **More** when the tab row
   is full. A space created after the install doesn't show it yet: click **+** (Add to navigation) at the end of the
   tab row, then **Apps** > **Effectiveness checks** > **Add to navigation**.
3. Click **Load sample data**. Holdfast creates three CAPAs from an infusion pump line and a year of nonconformances
   for each. Two checks come sealed; the seal-leak CAPA is left for you.
4. Open the seal-leak CAPA, open the **Effectiveness check** panel (the apps button under the summary, then
   **Effectiveness check**), click **Preview the plan**, then **Seal this check**.
5. Back on the **Effectiveness checks** page (as a Jira admin), move the **demo clock** to +130 days. The seal-leak
   fix reads EFFECTIVE, the label retraining NOT EFFECTIVE, and the rare sterile breach is still being watched. At
   +430 days it reads INCONCLUSIVE. Every record written under the demo clock says so.
6. In a CAPA, click **Ask the Effectiveness Reviewer**, or open Rovo chat and ask "Did the fix on KEY-1 work?" (KEY
   is your space's key). Both need Rovo in Jira on that site: the top bar then shows **Ask Rovo**. On a developer
   site created on Nov 29, 2026, Rovo had not appeared in Jira by the end of the test, although Atlassian
   Administration listed it as on for all apps. There the panel says Rovo isn't on and turns the button off; the MCP
   tools in step 8 give the same facts without Rovo.
7. Optional (Jira admin): add the **Holdfast effectiveness gate** validator to your workflow's closing transition and
   try to close the label-misprint CAPA. In a company-managed space: **Space settings** (the space's **...** menu) >
   **Workflows** > **Edit**, select the transition into Done, add a **Validate details** rule, pick **Holdfast
   effectiveness gate**, then **Update workflow**. The gate applies to CAPAs only: a work item with a sealed check, of
   a work type named CAPA, or labelled `capa` (the sample CAPAs are), so the nonconformances in the same workflow
   still close.
8. Optional (MCP): a site admin turns the tools on in Atlassian Administration > Apps > Sites > your site > Connected
   apps > Holdfast > View app details > Tools > **Enable tools**. Add
   `https://mcp.atlassian.com/forge/f6d1a3c4-6a4d-419c-92f6-b8f4d6586eee` to any MCP client (Claude Code:
   `claude mcp add --transport http holdfast <that URL>`, then `/mcp` to sign in) and accept Atlassian's consent
   screen. The four tools are read-only; ask the client "Which CAPAs in KEY were not effective?". For agents that load
   `SKILL.md` skills, [mcp/](mcp/README.md) has an open-source skill that teaches them to use the tools and write the
   audit review the way the Rovo agent does.

## How the verdict is computed

- Baseline: `kb` events in `tb` days before the fix. Watch window: `ka` events in `ta` days after the fix plus a settle
  period. Rate ratio `rho = (ka/ta) / (kb/tb)`.
- Conditioned on the total, `ka | n ~ Binomial(n, rho·ta / (rho·ta + tb))`: an exact test, no normal approximation.
- **EFFECTIVE** when the reduction is significant at the sealed alpha and the estimate meets the sealed target;
  **NOT EFFECTIVE** when the data shows it falls short of the target; **INCONCLUSIVE** otherwise; **VOID** when the
  baseline has too few events or changed after sealing.
- The window is the shortest one with 80% power for the fix the team planned for. For "removes the cause" that is
  the zero-recurrence window `tb·(alpha^(-1/kb) - 1)`: 104 days at 12 events a year, 407 days at 4 a year.
- Simulated false-pass rate when the fix does nothing: 2.2% at a nominal 5% (`node scripts/sim_false_pass.mjs`,
  100,000 runs per rate). Numbers and sources: [docs/evidence.md](docs/evidence.md).

## Integrity

- Each check is a chain of records (SEAL, VERDICT, AMEND, OVERRIDE). Each record stores the SHA-256 of the previous
  one; records are written once (`FAIL_IF_EXISTS`). An edit anywhere breaks every later hash, the panel shows it, and
  the gate stays closed.
- The baseline's work item keys are sealed. If one is added or removed later, the panel names it and the verdict is
  VOID unless the team amends the check.
- Extending a window after an INCONCLUSIVE verdict is allowed only as an amendment marked "after data".
- A verdict that stands while today's data would read differently (a late or backdated report) is shown as drift.
- Holdfast's record is tamper-evident. It is not a validated 21 CFR Part 11 system, and the app does not claim to be.

## Develop

```bash
pnpm install
pnpm test
forge deploy
forge install --demo-site
```

Tests: `pnpm test` runs the statistics, the record chain, the check model, the sample stories and end-to-end service
tests against an in-memory Jira (`test/fakes.mjs`).

## Privacy and support

[PRIVACY.md](PRIVACY.md) says what Holdfast stores and where. Questions and problems:
[GitHub issues](https://github.com/rodriguescarson/holdfast-jira/issues).

## License

Apache-2.0.
