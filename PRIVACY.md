# Privacy policy

Holdfast is a Forge app for Jira Cloud, built by an independent developer for Codegeist 2026.
Last updated November 27, 2026.

## What Holdfast stores, and where

Holdfast runs on Atlassian Forge. It has no servers of its own, and its manifest declares no outside hosts, so the app
itself sends nothing off Atlassian's platform (MCP clients that a user connects are covered below). What it keeps sits
in the site's Forge hosted storage, which Atlassian runs and keeps separate for each installation.

For each effectiveness check, Holdfast stores a chain of records: the metric's JQL query, the keys and dates of the
work items it counted (the baseline and any recurrences), the fix date, the watch window, the rule, the verdicts, the
free-text reasons given for amendments and overrides, timestamps and SHA-256 hashes. Each record also holds the
Atlassian account ID of the person who sealed, extended or overrode the check, so the audit trail shows who did what.
Holdfast also keeps working state: a summary of each check for the project page (including the CAPA's title),
progress while sample data loads, and the demo clock setting.

In Jira itself, Holdfast adds a date field, "Occurred on", and posts comments with a check's seal and verdict. When
someone clicks "Load sample data", it creates sample work items in that project.

## Who can see it

Anyone who can see a work item in Jira can open its Holdfast panel. Sealing, overrides, extensions and the demo tools
are limited as the app describes (overrides and extensions need a project admin or a Jira admin). Holdfast sends none
of the stored data to the developer. Forge shows the developer the app's logs, which name a work item key and an error
message when something fails, and the daily count of checks evaluated.

## Rovo and MCP

The Effectiveness Reviewer agent runs on the site's Rovo, under Atlassian's terms. Holdfast makes no calls to Forge LLM
or to any other model. The agent's four tools only read. A site admin can also turn those tools on for outside MCP
clients in Atlassian Administration; after a user authorizes a client on Atlassian's consent screen, that client can
read what the same user could read in Holdfast, and what it does with the answers is up to the user and the client.

## How long it is kept

Holdfast never deletes a check's records itself, because they are an audit trail. When the app is uninstalled from a
site, Atlassian deletes the app's stored data for that installation after a short recovery period (see
[Data lifecycle for Forge-hosted storage](https://developer.atlassian.com/platform/forge/storage-reference/hosted-storage-data-lifecycle/)).
Comments, the field's values and sample work items live in Jira and stay until someone deletes them there.

## Contact

Questions and requests: [open an issue](https://github.com/rodriguescarson/holdfast-jira/issues) in this repository.
