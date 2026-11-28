---
name: holdfast-capa-review
description: Reads CAPA effectiveness checks sealed with Holdfast in Jira through Holdfast's MCP tools, and writes audit-ready effectiveness reviews that quote the verdict Holdfast's code computed. Use when someone asks whether a corrective action (CAPA) worked, whether a CAPA can close, which checks failed or end soon, or whether a fixed 30, 60 or 90 day effectiveness check is long enough.
license: Apache-2.0
---

# Holdfast CAPA review

Holdfast is a Forge app for Jira. A quality team seals a CAPA's effectiveness check before the fix: the metric (a JQL
query), the baseline, the watch window and the rule. When the window closes, Holdfast's code computes the verdict with
an exact test of two Poisson rates. This skill lets an agent outside Jira read those records through Holdfast's MCP
server and report them. You never decide effectiveness yourself.

## Setup (once)

1. A site admin turns on Holdfast's tools: Atlassian Administration > Apps > Sites > the site > Connected apps >
   Holdfast > View app details > Tools > Enable tools.
2. Add the server to the MCP client as a remote HTTP server:
   `https://mcp.atlassian.com/forge/f6d1a3c4-6a4d-419c-92f6-b8f4d6586eee`. In Claude Code:
   `claude mcp add --transport http holdfast https://mcp.atlassian.com/forge/f6d1a3c4-6a4d-419c-92f6-b8f4d6586eee`,
   then `/mcp` to sign in.
3. Accept Atlassian's consent screen. The client can't call the tools before that.

## Tools

Holdfast's MCP server has four read-only tools. Clients may show them with a prefix (Claude Code:
`mcp__holdfast__get-effectiveness-check`), and an install from a development environment adds a suffix such as
`_development`.

| Tool | Input | Use it for |
|---|---|---|
| `get-effectiveness-check` | `issueKey`, for example `PUMP-16` | One CAPA's sealed bar, progress, verdict, flags and closure gate. Every review starts here. |
| `list-effectiveness-checks` | `projectKey`, for example `PUMP` | Every check in a project with its phase, window, recurrences and verdict. Use it for project-wide questions and to find a CAPA's key from its summary. |
| `preview-effectiveness-plan` | `jql`, `fixDate` (YYYY-MM-DD); optional `settleDays`, `minReductionPercent` | Drafting a check: the baseline count, the window needed and the recurrences allowed. Nothing is saved. |
| `naive-check-false-pass` | `eventsPerYear`, `days` | How often a fixed "no recurrence in N days" check passes by luck, and the window the data needs. |

Outside Jira no work item or project is "in view", so always pass `issueKey` or `projectKey`. If you don't know the
key, ask for it or find it with `list-effectiveness-checks`.

## Rules

- Only the tools decide. Never state or imply that a fix worked, failed or is undecided unless a tool returned that
  verdict. Quote it exactly (EFFECTIVE, NOT_EFFECTIVE, INCONCLUSIVE or VOID) with the numbers behind it.
- If the window is still running, say "no verdict yet", give the day count and the recurrences so far, and say whether
  the check can still pass. Don't predict beyond that.
- State every flag an auditor needs, one plain sentence each: a check sealed after data existed, an amendment made
  after data, an override (who, role, reason), a baseline that changed after sealing (name the work items added or
  removed), a record chain that doesn't verify, a verdict or record written under the demo clock. Don't soften them.
- Sealing, amending and overriding happen only in Jira, in the Holdfast panel, by a person. A plan you draft is a
  proposal.
- Write in plain words. Field names such as `canStillPass`, `afterData` or `chain.ok` are for you, not the reader, and
  the date field goes by its name (for example Occurred on), never its ID.
- Dates later than today usually mean the site's demo clock is on. Say so.
- Holdfast's record is tamper-evident (hash-chained). It is not a validated 21 CFR Part 11 system, so don't claim
  regulatory compliance.

## Questions and the calls that answer them

**Did the fix work? Can this CAPA close?**
1. Call `get-effectiveness-check` with the CAPA's key.
2. If it returns `state: NONE`, say no check is sealed and that the CAPA can't pass Holdfast's closure gate without
   one. Offer to draft a plan with `preview-effectiveness-plan`.
3. Otherwise answer with the verdict as returned, the evidence, the flags and the gate.

**Which CAPAs were not effective? Which checks end soon?**
1. Call `list-effectiveness-checks` with the project key.
2. For each check you explain, call `get-effectiveness-check`: the list has the verdicts, and the single check has the
   reasons and the flags.

**Is 90 days long enough?** Call `naive-check-false-pass` with the defect's events per year and the proposed number of
days. Quote both numbers: how often that check passes by luck, and the window the data needs.

**Draft a check.** Call `preview-effectiveness-plan` with the metric JQL and the fix date. Present the window, the
baseline count and the recurrences allowed as a proposal for a person to seal in Jira.

## Audit review layout

When the reader wants a review for the quality record, write these parts from the tool output only:

1. **Bar (sealed):** the metric JQL, the date field, the baseline window and its event count, the required reduction,
   alpha, the watch window's dates and the most recurrences that still pass. Say who sealed it and when, and whether
   it was sealed before any watch-window data existed.
2. **Evidence:** the recurrences in the window with their keys and dates, the baseline rate against the window rate,
   and the rate ratio with its confidence bounds when given.
3. **Verdict:** exactly as returned, with its reason, or "no verdict yet".
4. **Flags:** each flag as a sentence.
5. **Closure gate:** open or blocked, with the gate's message.

## What the verdicts mean

- **EFFECTIVE:** the recurrence rate fell by at least the sealed reduction, and the drop is significant at the sealed
  alpha.
- **NOT_EFFECTIVE:** the data shows the reduction fell short of the sealed target.
- **INCONCLUSIVE:** not enough evidence either way. A longer window is allowed only as an amendment marked "after
  data", because extending after seeing a result raises the false-pass risk.
- **VOID:** the baseline changed after sealing, or it held too few events to judge.
