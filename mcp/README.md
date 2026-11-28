# Holdfast over MCP

Holdfast exposes four read-only tools through Atlassian's MCP server (the `rovo:mcp` module in
[manifest.yml](../manifest.yml)). They are the same functions the Rovo agent calls, so an agent outside Jira reads the
same sealed records and the same verdicts that Holdfast's code computed.

## Connect

1. A site admin turns the tools on: Atlassian Administration > Apps > Sites > your site > Connected apps > Holdfast >
   View app details > Tools > **Enable tools**.
2. Add `https://mcp.atlassian.com/forge/f6d1a3c4-6a4d-419c-92f6-b8f4d6586eee` to your MCP client as a remote HTTP
   server. Claude Code:

   ```bash
   claude mcp add --transport http holdfast https://mcp.atlassian.com/forge/f6d1a3c4-6a4d-419c-92f6-b8f4d6586eee
   ```

   Then run `/mcp` to sign in.
3. Accept Atlassian's consent screen.

## Add the skill

[holdfast-capa-review/SKILL.md](holdfast-capa-review/SKILL.md) tells an agent which tool answers which question, the
rules it works under (quote the verdict, never decide one, state every flag) and the layout of an audit review. It is
the outside-agent version of the Rovo skill in [skills/effectiveness-review](../skills/effectiveness-review/SKILL.md).

- Claude Code: copy the `holdfast-capa-review` folder into `~/.claude/skills/` (every project) or into a project's
  `.claude/skills/`. To fetch only the file:

  ```bash
  mkdir -p ~/.claude/skills/holdfast-capa-review
  curl -fsSL https://raw.githubusercontent.com/rodriguescarson/holdfast-jira/master/mcp/holdfast-capa-review/SKILL.md \
    -o ~/.claude/skills/holdfast-capa-review/SKILL.md
  ```

- Other agents that load `SKILL.md` skills: put the folder where that agent looks for skills.

Then ask, for example, "Which CAPAs in project PUMP were not effective, and why?" or "Write an effectiveness review of
PUMP-16 for the audit file."

## What the tools can't do

They only read. Sealing, amending, overriding and closing happen in Jira, by a person, so an agent can't move a bar
after the data is in.
