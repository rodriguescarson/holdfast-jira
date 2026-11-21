# Design: CAPA effectiveness checks for Jira (working name "Holdfast")

Status: draft, Nov 21, 2026. Category: Apps for Specialized Industries. Bonus targets: Rovo agent (primary),
MCP, Teamwork Graph. Facts and sources: `docs/research-2026-11-21.md`.

## The one rule
**Write the bar before the fix. Code, not people, reads the result.**

## Who and what
- User: the quality engineer who owns a CAPA (corrective and preventive action) at a medical device, pharma or
  automotive maker, and the QA manager who must approve its closure. ISO 13485 clause 8.5.2 requires reviewing the
  effectiveness of corrective action; auditors read that review.
- The failure mode: the effectiveness check is written after the fact ("no recurrence in 90 days") and is too short
  to tell anything. For an event seen about once every two months (0.5 a month), zero recurrences in 90 days happens
  with probability e^-1.5 = 22% even if the fix did nothing.
- What the app does:
  1. **Plan**: from the nonconformance history in Jira (JQL + an occurrence-date field), estimate the baseline rate
     and compute how long the team must watch to tell a real reduction from luck.
  2. **Seal**: the success criteria are frozen before the fix (SHA-256 of the canonical record, author, time).
     Amendments are allowed only as new sealed versions, each marked "before data" or "after data".
  3. **Verdict**: when the window closes (scheduled trigger), code computes the verdict from the sealed rule:
     EFFECTIVE, NOT EFFECTIVE, INCONCLUSIVE (extend the window, with the extra days needed), or VOID (the metric
     definition or data source changed, or the data has a gap). The model never decides.
  4. **Gate**: a Jira workflow validator refuses to close the CAPA until the verdict is EFFECTIVE (or a QA manager
     records an override with a reason, which is itself sealed and shown).
  5. **Record**: an audit-ready effectiveness review written to Confluence (criteria, data, verdict, hashes).
  6. **Memory**: a Rovo agent drafts checks, explains verdicts, and finds similar past CAPAs and how they ended.

## Statistics (deterministic, unit-tested)
- Counts of events per day from JQL over an occurrence-date field; rate = count / exposure days.
- Baseline: the window before the fix (default up to 365 days). After: from the effective date (fix date + settle
  period) to the end of the window.
- Test: exact conditional binomial test for two Poisson rates. Given k_before in t_before and k_after in t_after,
  under H0 (no reduction) k_after | n ~ Binomial(n, t_after / (t_before + t_after)); p = P(X <= k_after).
- Rule as sealed: required reduction (e.g. at least 50%) and significance (alpha, default 0.05). EFFECTIVE when the
  one-sided test rejects "rate_after >= (1 - target) x rate_before" at alpha. NOT EFFECTIVE when the after-rate is
  at or above the before-rate with p < alpha the other way, or when the upper confidence bound on the ratio stays above
  the target at the window's end. INCONCLUSIVE otherwise, with the days needed computed from the planner.
- Planner: smallest watch window T with P(0 events | no improvement) <= alpha, i.e. T >= ln(1/alpha) / rate, and the
  window for a target reduction at a chosen power (simulation-free closed forms where possible).
- VOID: the JQL or field changed after sealing, the baseline holds fewer than a minimum number of events, or days in
  the window have no data source.

## Surfaces (Forge)
- `jira:issuePanel` on the CAPA work item: plan, seal, live status, verdict, history of sealed versions.
- `jira:workflowValidator`: blocks closure without an EFFECTIVE verdict or a sealed override.
- `jira:projectPage` (or global page): all checks, verdict mix, calibration of past checks, "watch list" of checks
  near their window's end.
- `scheduledTrigger` (daily): recompute running checks and issue verdicts when windows close.
- Confluence: write the effectiveness review page (and a macro to embed a live check), declared via
  `app.compatibility` with Jira required.
- `rovo:agent` "Effectiveness reviewer" + `action`s (GET first: plan_check, get_check, find_similar, explain_verdict)
  + `rovo:skill` (the review procedure) + `rovo:mcp` exposing the same actions to Claude Code / Cursor.
- Teamwork Graph: read the CAPA's linked goals, owners and teams (curated queries, asUser) into the review.
- Storage: Forge SQL (checks, sealed versions, measurements, verdicts), added before sharing.
- Sample data: a "Load sample quality data" action that creates a demo project's nonconformances with occurrence
  dates over the past year, so a judge can try it on a fresh site in two minutes.

## Not doing
- No Forge LLM (pay per token; Rovo writes the prose).
- No claims of regulatory compliance or 21 CFR Part 11 validation; the record is tamper-evident, not certified.
