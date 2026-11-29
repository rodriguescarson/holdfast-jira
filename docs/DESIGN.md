# Design: Holdfast, sealed CAPA effectiveness checks for Jira

Status: built Nov 21 to 26, 2026 (56 tests pass); deployed to the development environment and tested end to end on
the demo site on Nov 26 (panel, demo clock, override, extension, gate, Rovo agent, and an outside MCP client: the
official MCP SDK 1.32.2 through Atlassian's OAuth consent listed the four tools as read-only and got an answer from
each). On Nov 27 the production environment (2.0.0) replaced the development install there. On Nov 29 a test on a
fresh site found two faults: a team-managed space dropped the sample's Occurred on dates without an error, and the
Reviewer button did nothing where Rovo is off. Production 2.1.0 fixes both, and 2.2.0 starts a plan stored before
the fix on a date field the form offers (62 tests pass). On 2.2.0 the judge steps were run again on the fresh site,
in a new company-managed space: the sample (45 items, every nonconformance dated), preview and seal, the demo clock
(+130 and +430 days), an extension after INCONCLUSIVE (recorded as after data), an override, and the gate (refused
for NOT EFFECTIVE and INCONCLUSIVE, passed for EFFECTIVE, for a nonconformance and after the override). The Rovo-off
note showed on three CAPAs there, and the Reviewer answered on two demo-site CAPAs. Over MCP, Claude Code ran against
production 2.0.0 on Nov 28: it listed the four tools under the names in `mcp/holdfast-capa-review/SKILL.md` (no
suffix) and got answers from `list-effectiveness-checks` and `get-effectiveness-check`. 2.1.0 and 2.2.0 changed
neither those actions nor the manifest.
Category: Apps for Specialized Industries.
Bonus targets: Rovo agent (primary) and MCP. Every number in the pitch, with its source: `docs/evidence.md`.

## The one rule
**Write the bar before the fix. Code, not people, reads the result.**

## Who and what
- User: the quality engineer who owns a CAPA (corrective and preventive action) at a medical device, pharma or
  automotive maker, and the QA manager who approves its closure. ISO 13485 clause 8.5.2 requires reviewing the
  effectiveness of corrective action; auditors read that review.
- The failure mode: the effectiveness check is written after the fact ("no recurrence in 90 days") and is too short
  to tell anything. For a defect seen six times a year, zero recurrences in 90 days happens 22.8% of the time even
  if the fix changed nothing (`docs/evidence.md` E1).
- What the app does:
  1. **Plan**: from the nonconformance history in Jira (metric JQL plus an occurrence-date field), count the baseline
     and work out how long the team must watch to tell a real reduction from luck.
  2. **Seal**: the bar is frozen before the fix as the first record of a SHA-256 hash chain, and the seal's hash is
     posted as a Jira comment so Jira's own history dates it. Changes come only as new records: an extension after
     an INCONCLUSIVE verdict is an AMEND marked "after data"; an override is its own record.
  3. **Verdict**: when the window closes (daily scheduled trigger, or "Run evaluation now"), code computes the verdict
     from the sealed rule: EFFECTIVE, NOT EFFECTIVE, INCONCLUSIVE (with the extra quiet days that would decide it),
     or VOID. No model decides.
  4. **Gate**: a Jira workflow validator refuses a CAPA's closing transition until the verdict is EFFECTIVE or an
     admin (project or Jira) records an override with a reason. It reads Holdfast's own records, not an editable
     field, and fails closed. A CAPA is a work item with a sealed check, of a work type named CAPA, or labelled
     `capa`; other work items in the same workflow pass.
  5. **Record**: the panel shows the sealed bar, the recurrences and every record with its hash; the verdict is
     also posted as a Jira comment.
  6. **Explain**: a Rovo agent reads the sealed record and the verdict, drafts plans and answers "can this close?",
     but never decides. The same read-only tools are exposed over MCP.

## Statistics (deterministic, unit-tested: `src/engine/stats.js`)
- Baseline: `kb` events in `tb` days before the fix (default 365 days, ending before the earlier of the fix date and
  today). Watch window: `ka` events in `ta` days, starting after the fix date plus a settle period.
- Test: exact conditional test of two Poisson rates. Given the total `n = kb + ka`, under a rate ratio `rho`,
  `ka | n ~ Binomial(n, rho·ta / (rho·ta + tb))`; one-sided Clopper-Pearson bounds on the ratio.
- Rule as sealed: alpha (0.01, 0.05 or 0.1) and the required reduction (30, 50, 75 or 90%).
  - **EFFECTIVE**: the reduction is significant at alpha and the estimate meets the target.
  - **NOT EFFECTIVE**: the data shows, at alpha, that the rate falls short of the target.
  - **INCONCLUSIVE**: neither; the panel shows how many more quiet days would decide it.
  - **VOID**: the baseline has fewer than 3 events, or its sealed work item keys changed.
- Planner: the shortest window with 80% power for the effect the team plans for. For "removes the cause" that is
  the zero-recurrence window `tb·(alpha^(-1/kb) - 1)`: 104 days at 12 events a year, 407 at 4 a year.
- Simulated false-pass rate when the fix does nothing: about 2.2% at a nominal 5%.

## Surfaces (Forge, `manifest.yml`)
- `jira:issuePanel` "Effectiveness check" (UI Kit): plan form with preview and chart, seal, progress, verdict,
  sealed bar, record table, override and extension (project or Jira admins), "Ask the Effectiveness Reviewer".
- `jira:projectPage` "Effectiveness checks": every check with progress, verdict and flags; the naive-check
  false-pass table; demo tools (load sample data, run evaluation now, demo clock for Jira admins).
- `jira:workflowValidator` "Holdfast effectiveness gate" (function based, company- and team-managed projects).
- `jira:customField` "Occurred on" (date): when a nonconformance happened, as opposed to when it was logged.
- `scheduledTrigger` (daily): finalizes verdicts for windows that have closed.
- `rovo:agent` "Effectiveness Reviewer" with four GET actions (`get-effectiveness-check`,
  `list-effectiveness-checks`, `preview-effectiveness-plan`, `naive-check-false-pass`), the `rovo:skill`
  `effectiveness-review` (an audit review procedure), and `rovo:mcp` exposing the same four tools.
- Storage: Forge KVS. Records `rec:<issueId>:<seq>` are written once (`FAIL_IF_EXISTS`); `check:`, `suggest:` and
  `sample:` keys are caches and state; `settings:demo-clock-days` holds the demo clock.

## Integrity
- Each record stores the hash of the previous one; an edit anywhere breaks the chain, the panel says so and the gate
  stays closed.
- The baseline's work item keys are sealed; a key added or removed later is named and makes the verdict VOID.
- A recorded verdict that today's data would read differently (a late or backdated report) is shown as drift.
- The demo clock moves "today" for the whole site so verdicts can be seen in minutes; it shows in a banner and is
  written into every record made while it is on.

## Deferred
- Teamwork Graph (a CAPA's linked goals, owners and teams in the review).
- A Confluence effectiveness review page and macro.
- "Find similar past CAPAs" in the agent.

## Not doing
- No Forge LLM (pay per token; Rovo writes the prose).
- No claim of regulatory compliance or 21 CFR Part 11 validation; the record is tamper-evident, not certified.
