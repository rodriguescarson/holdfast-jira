# Holdfast: Devpost story

Paste each section into the matching Devpost field. Everything between the two rules below is the "About the
project" story (about 1,750 words). The fields after it (category, bonus prizes, technical requirement, setup, video,
links, built with) have their own boxes on the submission form. Text in square brackets is a placeholder to fill in
before submitting. The installation link is long and signed, so it stays in the developer console (Distribution
page, copy button) and out of this repository. Numbers come from `docs/evidence.md`; re-run
`node scripts/sim_false_pass.mjs` before changing one.

---

Holdfast is for quality teams in medical devices and other regulated manufacturing, who must prove that each
corrective action worked. They seal the effectiveness check in Jira before the fix, code reads the result with an
exact test, and the CAPA can't close until it reads EFFECTIVE. The usual check, "no recurrence in 90 days", passes by
luck 22.8% of the time for a defect seen six times a year; for that defect, Holdfast plans a 237-day watch.

## Inspiration

A medical device maker has to show that its corrective actions worked. ISO 13485 asks for it in clause 8.5.2, and
since February 2026 the FDA's device quality rule, the QMSR, incorporates ISO 13485 by reference. Pharma and
automotive quality teams run the same loop: find the cause, fix it, then show the fix held.

The last step is where it gets soft. The check is often a quiet period such as "no recurrence in 90 days", and
nothing in a ticket stops the team that made the fix from writing it, or changing it, after the fact. I wanted to
know how often that check passes when the fix did nothing at all. For a defect that shows up six times a year, the
answer is 22.8%. For one that shows up four times a year, it is 37.3%. A quiet quarter is normal for a rare defect,
so a short check often passes by luck, and an auditor who reads "effective" can't tell the difference.

Clinical trials deal with this through preregistration: you write down what counts as success, and how long you will
look, before you see any data. I built Holdfast to bring that habit to CAPA work in Jira, where some quality teams
already track their nonconformances and CAPAs.

## What it does

Holdfast is a Forge app for Jira with one rule: write the bar before the fix, and let code read the result.

A check starts on the CAPA. The quality engineer gives Holdfast a JQL query for the nonconformances the fix should
prevent, and the date the fix takes effect. Holdfast counts the matching work items in the year before, by the date
each one happened (an "Occurred on" field the app adds) rather than the date it was logged. From that rate it works
out the shortest watch window that can tell a real reduction from a quiet spell: 104 days for a defect seen 12 times
a year, 237 days at 6 a year, 407 days at 4 a year. The preview also shows how often a plain 90-day check would pass
by luck for this particular defect.

One click seals the check. The metric, the baseline's work item keys, the window and the rule become the first record
of a SHA-256 hash chain, and Holdfast posts the seal's hash as a Jira comment, so Jira's own history dates it. From
then on the bar is fixed. The one change allowed later is an extension after an INCONCLUSIVE verdict, and it goes on
the record as an amendment marked "after data". A check sealed after its window had already started carries the same
mark.

When the window closes, a daily run computes the verdict from the sealed rule with an exact test of two Poisson
rates. EFFECTIVE means the reduction is significant and meets the target. NOT EFFECTIVE means the data shows it falls
short. INCONCLUSIVE comes with the number of quiet days that would settle it. VOID covers a baseline that changed
after sealing, and the panel names the work items that were added or removed. A verdict can't be called early, and no
model decides one. In 100,000 simulated runs per defect rate where the fix did nothing, the sealed rule read EFFECTIVE
2.2 to 2.5% of the time at a nominal 5%.

Closing is gated. A Jira workflow validator blocks a CAPA's closing transition until its check reads EFFECTIVE, or
until a project or Jira admin records an override with a reason. The override stays on the record and shows in red
on the panel and on the project page. The gate reads Holdfast's own records, not a field someone could edit, and it
fails closed. Nonconformances that share the workflow are left alone.

The Effectiveness Reviewer, a Rovo agent, writes the review an auditor reads. Its four actions only read, and a skill
lays out the review: the sealed bar, the recurrences with their dates, the verdict exactly as the code returned it,
and every flag (sealed after data, amended after data, overridden, baseline changed, record chain broken, written
under the demo clock). The agent also drafts plans for a person to seal, and answers "is 90 days enough?" with the
numbers. The same four tools are exposed over MCP, so any MCP client can ask the same questions of the same sealed
record, and an open-source skill file in the repository teaches outside agents to write the same review.

To try it without waiting a year, a demo clock moves the site forward in time. Every record written while it is on
says so, so a demo verdict can't pass for elapsed time. Load sample data creates three CAPAs from an infusion pump
line, each with a year of nonconformances behind it: a seal leak whose fix works, a label misprint whose retraining
doesn't, and a rare sterile barrier breach that needs more than a year to judge.

## How I built it

Holdfast is all Forge, and Forge reports each deployed version as eligible for Runs on Atlassian. It runs no outside
servers and sends nothing off the platform. It doesn't call Forge LLM either: Rovo writes the prose, and code computes
everything else.

- `jira:issuePanel` and `jira:projectPage` in UI Kit. The panel has the plan form with a monthly chart, the sealed
  bar, progress, the verdict, the recurrences and the record table. The project page lists every check with its
  flags, and below them a table of how often a plain 90-day check passes by luck.
- `jira:workflowValidator`, function based, for the gate in company-managed and team-managed projects.
- `jira:customField` "Occurred on", a date field, because the day a defect is reported is not the day it happened.
- A daily `scheduledTrigger` that issues due verdicts.
- `rovo:agent` with four GET `action`s, a `rovo:skill` whose SKILL.md describes an audit review, and `rovo:mcp`
  exposing the same four actions as tools. The repository's `mcp/` folder has an open-source version of the skill for
  agents outside Jira.
- Forge KVS for storage. Records are written once (`FAIL_IF_EXISTS`), and each holds the SHA-256 of the one before.
- Jira's paged `/rest/api/3/search/jql` endpoint for counting, capped at 5,000 work items per metric.

The statistics live in one small module with no dependencies. Given the total count, the number of recurrences after
the fix follows a binomial distribution under any rate ratio, so the test is exact, with no normal approximation, and
the bounds on the ratio are Clopper-Pearson. The planner searches for the shortest window with 80% power for the
effect the team expects. When the team expects the fix to remove the cause, that window has a closed form:
`tb × (alpha^(-1/kb) - 1)` days, where `kb` events happened in the `tb` baseline days.

There are 56 automated tests. They cover the statistics (with simulation bounds), the hash chain, the check model,
the three sample stories at three load dates, and service tests that run end to end against a fake Jira and KVS held
in memory: sealing, verdicts under the demo clock, the gate, extensions, overrides, a tampered record and a late,
backdated report. Then I tested every surface on a live site, including an outside MCP client that signed in through
Atlassian's OAuth consent and called all four tools.

## Challenges I ran into

Most significance tools assume plenty of data. A CAPA for a defect seen four times a year has four events in its
baseline, so I needed a test that stays honest at those counts, says INCONCLUSIVE when the data can't decide, and
tells the team up front how long they will wait.

The agent is only useful if it never decides that a fix worked. Its prompt and skill let it quote only the verdict the
action returned, and ask it to state every flag plainly; plans go out as proposals that a person seals in the panel.
Early answers leaked raw field names such as canStillPass into the prose, so the instructions now ask for plain words
and call the date field by its name, Occurred on.

The gate fails closed: it blocks closure whenever something is missing or broken. But a team may run nonconformances
and CAPAs through one workflow, and a gate on every work item would block them all. Holdfast gates only CAPAs: work
items with a sealed check, of a work type named CAPA, or labelled capa.

The demo clock caused its own bug. Records are written once, but the clock can move back, and after a reset a decided
check showed today's empty count next to a verdict that had counted six recurrences. A recorded verdict now keeps its
own evidence on the project page, in the panel and in the agent's view, and the list flags verdicts made under the
demo clock.

And a small UI Kit detail: controlled text inputs dropped characters when typing was fast, which once turned an
override reason into a single period. Uncontrolled inputs fixed it.

## Accomplishments that I'm proud of

The whole loop works on a live Jira site: plan, seal, verdict, gate, override, extension, the Rovo agent and an
outside MCP client. Every verdict comes from an exact test, and a simulation measured how often that test passes a
fix that did nothing. An edit to any stored record breaks the hash chain, the panel names the record where it breaks,
and the gate stays closed.

## What I learned

The same simulation showed how strict an exact test is at these counts: at a nominal 5%, a fix that did nothing
passed 2.2 to 2.5% of the time. A looser test, such as mid-p, would plan shorter windows (78 days instead of 104 for
a defect seen 12 times a year) and pass more of those fixes. I kept the exact test, because in an audit a false
EFFECTIVE costs more than a longer wait.

The Rovo actions and the MCP tools are the same four functions, so an outside agent gets the same facts as Rovo, from
the same code. Outside clients still need
a site admin to turn the tools on in Atlassian Administration, and each client signs in through Atlassian's OAuth
consent before it can call them.

## What's next for Holdfast

- Teamwork Graph: show a CAPA's linked goals, owners and teams in the review.
- A Confluence page and macro for the effectiveness review, so it can sit in the quality record.
- "Find similar past CAPAs" in the agent, to learn which kinds of fixes held.
- A rule for continuous metrics such as yield or scrap rate, beside the one for counts.
- A Marketplace listing.

Holdfast's record is tamper-evident. It is not a validated 21 CFR Part 11 system, and it does not claim to be.

---

## Form fields

**Category.** Apps for Specialized Industries: quality teams in regulated manufacturing, medical devices first. The
user is the quality engineer who owns a CAPA and the QA manager who approves its closure; the reader is the auditor.

**Bonus prize.** The form takes one. Since Nov 29 it is Best app with Atlassian MCP (it was Best Agents).
- MCP (selected): `rovo:mcp` exposes four read-only tools (get a check, list a project's checks, preview a plan, and
  how often a fixed check passes by luck). Tested with an outside MCP client through Atlassian's OAuth consent, and
  shown with Claude Code in the video. The open-source skill for outside agents is
  https://github.com/rodriguescarson/holdfast-jira/tree/master/mcp
- Rovo agent: `rovo:agent` "Effectiveness Reviewer" with the same four `action`s and a reusable `rovo:skill`
  (`skills/effectiveness-review/SKILL.md`) for audit reviews. The agent quotes the code's verdict and never decides
  one.

**How it meets the technical requirement.** A Forge app integrated with Jira (issue panel, project page, workflow
validator, custom field, scheduled trigger, Jira REST APIs as the user and as the app) and with Rovo (agent, actions,
skill and MCP server).

**Installation and setup.** Install Holdfast on a Jira Cloud site from [installation link: the developer console's
Distribution page, kept out of this repository]; I tested it on a fresh developer site on Nov 29, 2026. Then:
1. Open a **company-managed** space (Jira's newer name for a project) where you are an admin, or be a Jira admin.
   Team-managed spaces don't store Holdfast's Occurred on dates, so the sample needs a company-managed one. On a new
   site: Create space > Kanban > Use template, then set "How your space is managed" to Company-managed. Open the
   space's **Effectiveness checks** page: a tab, or under **More** when the tab row is full. A space created after
   the install doesn't show it yet: click + (Add to navigation) at the end of the tab row, then Apps > Effectiveness
   checks > Add to navigation.
2. Click **Load sample data**. It creates three CAPAs from an infusion pump line and a year of nonconformances for
   each; two checks come sealed.
3. Open the seal-leak CAPA, open the **Effectiveness check** panel (the apps button under the summary, then
   **Effectiveness check**), click **Preview the plan**, then **Seal this check**.
4. As a Jira admin, move the **demo clock** on the Effectiveness checks page to +130 days: the seal leak reads
   EFFECTIVE and the label misprint NOT EFFECTIVE. At +430 days the sterile barrier breach reads INCONCLUSIVE.
5. On a CAPA, click **Ask the Effectiveness Reviewer**. It opens Rovo chat, so it needs Rovo in Jira on that site
   (the top bar shows Ask Rovo). On my fresh test site Rovo had not appeared in Jira by the end of the test; the MCP
   tools give the same facts without Rovo.
6. Optional: add the **Holdfast effectiveness gate** validator to the closing transition (Space settings >
   Workflows > Edit, select the transition into Done, add a Validate details rule, pick Holdfast effectiveness gate,
   Update workflow) and try to close the label misprint CAPA: Jira refuses with "Holdfast: the effectiveness check
   was judged NOT EFFECTIVE." For MCP, a site admin turns on Holdfast's tools in Atlassian Administration > Apps >
   Sites > your site > Connected apps > Holdfast > View app details > Tools, and any MCP client connects to
   `https://mcp.atlassian.com/forge/f6d1a3c4-6a4d-419c-92f6-b8f4d6586eee`. The skill in the repository's
   `mcp/holdfast-capa-review` folder teaches the agent to write the review (Claude Code: copy it to
   `~/.claude/skills/`).

**Video.** https://youtu.be/tmlxhlgTx-w

**Try it out links.** https://github.com/rodriguescarson/holdfast-jira (Apache-2.0)

**Built with.** atlassian-forge, jira, rovo, mcp, ui-kit, react, javascript, node.js, forge-kvs
