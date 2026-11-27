# Holdfast demo video: script

Target length about 4:35 (Codegeist's limit: a public YouTube video under 5 minutes). About 540 words of voiceover,
3:55 of speech at 140 words a minute, plus the clicks and pauses where the screen does the talking. The times below
allow for both. Judges score Presentation on the video end to end, so it shows every surface working on a live site:
the panel, the project page, the gate, the Rovo agent and MCP.

## Before recording

Steps 1 to 4 and the site setting in step 5 were done on Nov 27, 2026. Still to do: connect Claude Code (step 5),
then steps 6 and 7.

1. **Production install.** The demo site runs the production install, so no "Dev" badge shows on the tab or the
   panel. A site holds one environment of an app at a time, so the development install came off first, and
   Holdfast's stored records for project QA went with it; the Jira work items stayed. QA's workflow no longer
   carries the development install's gate.
2. **A fresh project:** "Infusion Pump Line", key PUMP (the keys below assume it), company-managed, from the Task
   tracking template. Don't load the sample yet; that happens on camera.
3. **The gate.** The "Holdfast effectiveness gate" validator is on the Done transition of PUMP's workflow
   ("PUMP: Task Management Workflow").
4. **Demo clock off** on PUMP's project page, so no banner shows. If a rehearsal moves it, press Reset.
5. **MCP client.** Holdfast's tools are on for the production install (Atlassian Administration > Apps > Sites >
   your site > Connected apps > Holdfast > View app details > Tools). Then connect Claude Code once:

   ```powershell
   claude mcp add --transport http holdfast https://mcp.atlassian.com/forge/f6d1a3c4-6a4d-419c-92f6-b8f4d6586eee
   ```

   In Claude Code run `/mcp`, choose holdfast, sign in and click Accept on Atlassian's consent screen. After the
   recording you can remove the grant at id.atlassian.com > Connected apps.
6. **Screen.** 1920 x 1080, browser zoom 110 to 125% so Jira's text is readable on YouTube, bookmarks bar hidden,
   notifications off, light theme. Record each scene separately and cut out the waits (the Rovo answer takes about
   20 seconds; play it at 2x or cut to the finished answer).
7. **Rovo credits.** Each agent answer uses some of the site's Rovo credits. Rehearse the questions once, not ten times.

## Shot list

| Time | Scene | On screen |
|---|---|---|
| 0:00 | 1. The problem | A CAPA's description: "Effectiveness: no recurrence in 90 days" |
| 0:23 | 2. Title | Holdfast name and rule |
| 0:36 | 3. Sample data | Project page, Load sample data, the false-pass table |
| 1:06 | 4. Plan and seal | Seal-leak CAPA panel: Preview the plan, Seal this check, the Jira comment |
| 1:58 | 5. Verdicts | Demo clock +130 days; Effective, Not effective, Watching |
| 2:31 | 6. Gate and override | Done is refused; Record an override |
| 2:55 | 7. Rare defect | Demo clock +430 days; Inconclusive; Extend the window |
| 3:28 | 8. Rovo agent | Ask the Effectiveness Reviewer; the 90-day question |
| 4:01 | 9. MCP | Claude Code calling Holdfast's tools |
| 4:19 | 10. Integrity and close | Record tab with hashes; end card (to 4:35) |

## Scenes

### 1. The problem (0:00 to 0:23)

Screen: any CAPA work item whose description ends "Effectiveness: no recurrence in 90 days" (type it into a
throwaway work item, or use a still).

Say:
> Quality teams close corrective actions with a check like "no recurrence in ninety days". For a defect you see six
> times a year, that check passes almost one time in four even when the fix changed nothing. And nothing stops the
> people who made the fix from writing that bar after the fact.

### 2. Title (0:23 to 0:36)

Screen: title card. "Holdfast: sealed CAPA effectiveness checks for Jira". Under it: "Write the bar before the fix.
Code, not people, reads the result."

Say:
> Holdfast is a Forge app for Jira built on one rule: write the bar before the fix, and let code, not people, read
> the result.

### 3. Sample data (0:36 to 1:06)

Screen: the project's **Effectiveness checks** tab (under **More** if the tab row is full). Click
**Load sample data** and wait for the three CAPAs. Scroll to "Why the window is not a fixed 90 days" and hold on the
table.

Say:
> Say I'm a quality engineer on an infusion pump line. Load sample data gives me three CAPAs, each with a year of
> nonconformances behind it. The table further down shows how often a fixed check of ninety days passes by luck:
> thirty-seven percent of the time for a defect seen four times a year, and almost never for one seen twice a month.

### 4. Plan and seal (1:06 to 1:58)

Screen: open "CAPA: Housing seal leaks on infusion pump IP-200". Click the apps button under the summary, then
**Effectiveness check**, to open the panel. Click **Preview the plan**: hold on the baseline (12 events), the
104-day window, "passes with at most 0" and the chart. Click **Seal this check**, then **Seal** in the dialog. Scroll
to the work item's comments and show the seal comment with its hash.

Say:
> This is the housing seal leak. The fix takes effect next week. Holdfast counts the matching nonconformances by the
> date they happened, not the date they were logged: twelve in the past year. To tell a real fix from a quiet spell,
> this defect needs a window of a hundred and four days with no recurrences, after two weeks to settle. I seal it.
> The metric, the baseline's work items, the window and the rule are frozen in a SHA-256 hash chain, and the seal's
> hash goes into a Jira comment, so Jira's own history dates it. From now on, the bar changes only through an
> amendment on the record.

### 5. Verdicts (1:58 to 2:31)

Screen: back to the project page. Click **+130 days**; the purple banner appears. Hold on the list: Effective, Not
effective, Watching. Open the label misprint CAPA's panel and show the verdict card and the Recurrences tab (six work
items with dates).

Say:
> The demo clock moves the site forward in time, and every record written under it says so. A hundred and thirty days
> on, Holdfast has read the two finished windows. The seal fix is effective. The label retraining is not: six
> misprints in the window, where the bar allowed none. Code computed both verdicts from the sealed rule. No person and
> no model called them.

### 6. Gate and override (2:31 to 2:55)

Screen: on the label misprint CAPA, change the status to **Done**. Jira refuses with "Holdfast: the effectiveness
check was judged NOT EFFECTIVE." In the panel, click **Record an override**, type a reason ("Customer-approved
deviation DV-118; the label printer was replaced under a new CAPA."), confirm, and show the red card.

Say:
> A workflow validator guards the closing transition. This CAPA can't close: its check reads not effective. An admin
> can still record an override with a reason. It opens the gate and stays on the record, in red.

### 7. Rare defect (2:55 to 3:28)

Screen: project page, click **+430 days**. Open the sterile barrier breach CAPA: the Inconclusive card says how many
more quiet days would settle it. Click **Extend the window**, keep the suggested days, add a reason, confirm, and show
the "Amended after data" flag.

Say:
> The sterile barrier breach happens about four times a year, so its window is four hundred and seven days. With one
> breach in the window, it reads inconclusive, and Holdfast says how many quiet days would settle it. Extending the
> window is allowed, but only as an amendment marked "after data", because extending after you've seen the result
> raises the risk of a false pass.

### 8. Rovo agent (3:28 to 4:01)

Screen: on the seal-leak CAPA, click **Ask the Effectiveness Reviewer**. Show the finished review (bar, evidence,
verdict, flags, closure gate). Then type: "Is a 90-day check long enough for a defect we see 6 times a year?" and
show the answer (22.8% by luck, 237 days needed).

Say:
> The Effectiveness Reviewer is a Rovo agent whose four actions only read, with a skill for audit reviews. It writes
> the review an auditor reads: the sealed bar, the evidence, the verdict, and every flag. It quotes the code's
> verdict; it never decides one. And when someone proposes ninety days, it shows how often a check that short would
> pass by luck.

### 9. MCP (4:01 to 4:19)

Screen: Claude Code in a terminal. Ask: "Using the holdfast tools, which CAPAs in project PUMP were not effective, and
why?" Show the tool calls and the answer.

Say:
> The four tools are also exposed over MCP. Once a site admin turns them on and a user signs in, any MCP client,
> here Claude Code, can ask about the same sealed records.

### 10. Integrity and close (4:19 to 4:35)

Screen: the seal-leak panel's **Record** tab: "Chain verified", each record with its SHA-256. Then the end card:
Holdfast, the rule, "Built on Atlassian Forge", github.com/rodriguescarson/holdfast-jira. The end card carries the
rule; the voice stops before it.

Say:
> Everything runs on Forge, with no outside servers. Every record holds the hash of the one before it, so an edit
> anywhere breaks the chain and keeps the gate closed.

## After recording

- Reset the demo clock on the project page.
- YouTube: public, title "Holdfast: sealed CAPA effectiveness checks for Jira (Codegeist 2026)", the Devpost story's
  first paragraph as the description. Publishing is your step.
- Optional: remove the Claude Code grant at id.atlassian.com > Connected apps.
