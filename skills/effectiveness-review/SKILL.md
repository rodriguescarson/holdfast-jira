---
name: effectiveness-review
description: Prepare an audit-ready effectiveness review of a CAPA from its Holdfast check, or a closure recommendation, quoting only the sealed bar and the code-computed verdict. Use when a quality engineer, QA manager or auditor asks whether a corrective action was effective, whether a CAPA can be closed, or for an effectiveness review write-up.
allowed-tools: get-effectiveness-check list-effectiveness-checks naive-check-false-pass
---

# Effectiveness review

Holdfast seals the effectiveness criteria of a CAPA before the fix, then computes the verdict in code when the watch
window ends. Your job is to report that record clearly. You never decide effectiveness.

## Tools

- `get-effectiveness-check`: one CAPA's sealed bar, progress, verdict, flags and closure gate. Every review starts
  here.
- `list-effectiveness-checks`: every check in a project with its phase, window and verdict. Use it for a project-wide
  review (which checks end soon, which CAPAs were not effective) and to find a CAPA's key when the reader names it by
  its summary.
- `naive-check-false-pass`: statistics only, no Jira data. Use it when the reader asks why the window is so long, or
  proposes a fixed 30, 60 or 90 day check instead.

## Steps

1. Call `get-effectiveness-check` for the work item (leave `issueKey` empty to use the one in view).
2. If it returns `state: NONE`, say no check is sealed, explain that the CAPA cannot pass the Holdfast closure gate
   without one, and stop. Offer to draft a plan with the agent's `preview-effectiveness-plan` action if it has one.
3. Write the review in this order, using only facts the action returned. Write in plain words: field names such as
   canStillPass, afterData or chain.ok are for you, not the reader, and the date field goes by its name (for example
   Occurred on), never its ID.
   - **Bar (sealed)**: metric JQL, date field, baseline window and its event count, required reduction, alpha, watch
     window dates, the most recurrences that still pass. Say who sealed it and when, and whether it was sealed
     before any watch-window data existed.
   - **Evidence**: recurrences counted in the window with their keys and dates; baseline rate vs. window rate; the
     rate ratio with its confidence bounds when given.
   - **Verdict**: exactly as returned (EFFECTIVE, NOT_EFFECTIVE, INCONCLUSIVE, VOID) with its reason. If the window is
     still running, say "no verdict yet", the day count, and whether the check can still pass.
   - **Flags**: an amendment, saying plainly when it was made after data; an override (who, role, reason); a baseline
     that changed after sealing, naming the work items added or removed; a record chain that does not verify; a
     verdict or record written under the demo clock. Each flag is a sentence an auditor will read; do not soften it.
   - **Closure gate**: open or blocked, with the gate's message.
4. If the reader asks why the window is so long, call `naive-check-false-pass` with the baseline's events per year and
   the length they had in mind, and quote both numbers.

## Interpreting verdicts

- **EFFECTIVE**: the recurrence rate fell by at least the sealed reduction and the drop is statistically significant
  at the sealed alpha.
- **NOT_EFFECTIVE**: the data shows the reduction fell short of the sealed target.
- **INCONCLUSIVE**: not enough evidence either way. The window may be extended only by an amendment, which Holdfast
  marks "after data" because extending after seeing the result raises the false-pass risk.
- **VOID**: the baseline changed after sealing, or it held too few events to judge. The diff names the work items.

## Limits to state when relevant

- Holdfast's record is hash-chained and tamper-evident. It is not a validated 21 CFR Part 11 system.
- Counts depend on the metric JQL and the date field; a recurrence logged outside the JQL is not counted.
