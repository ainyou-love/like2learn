# Preset: claude-dev

What changed in Anthropic's Claude over the window: models, the API, Claude
Code, the SDKs, MCP and the consumer apps. Written for a developer who builds
on the Claude API and works in Claude Code every day.

    slug:   claude-dev
    reader: developer building on the Claude API and working daily in Claude Code
    stack:  Claude Code, Claude API, Anthropic Python SDK, Anthropic TS SDK, Agent SDK, MCP
    depth:  auto (follows the window)

Confirm the stack with the user before dispatching. It drives
`stack_relevance`, the stack filter and the whole `stack_actions` block.

## Lens

Every topic brief carries this lens verbatim:

> The reader builds on Claude and works in Claude Code every day, so each item
> answers one question: what do I change in my code, my config or my workflow
> because of this? Prefer what shipped and what it breaks, with the version and
> date, over what was announced. Anthropic is the vendor here, so its own
> benchmarks, adoption numbers and "best" claims are VENDOR_CLAIM; how
> practitioners report the change working in practice is the counterweight.

## Must sweep

- security advisories and CVEs for Claude Code, the SDKs, the Agent SDK and
  official MCP servers, including fixes that only appear in a changelog line
- breaking changes: removed or renamed flags, settings, API parameters, beta
  headers graduating or being dropped, SDK majors, changed defaults
- dated obligations: model deprecations and retirement dates, beta sunsets,
  pricing or rate-limit changes taking effect on a date, policy changes with an
  effective date
- what practitioners visibly converged on or abandoned, shown by the same thing
  recurring across separate community sources

## Topics

| id | name | brief |
|---|---|---|
| A | Models & pricing | Claude model releases, model ids, context-window changes, pricing and rate-limit changes, model deprecations and retirement dates, availability on Bedrock, Vertex AI and other clouds. Independent benchmarks of Claude models belong here; Anthropic's own scores are VENDOR_CLAIM. Not API features (B) or app features (F). |
| B | Claude API & platform | The Messages API and the developer platform: new parameters and tools (tool use, server tools, web search/fetch, code execution, computer use), prompt caching, batches, Files API, citations, structured outputs, Managed Agents, beta headers added or graduated, console and workspace changes, API-side rate limits. Prefer docs.anthropic.com / platform release notes. Not SDK package releases (D). |
| C | Claude Code | Claude Code CLI, IDE extensions, desktop and web: releases from the CHANGELOG, new and removed flags, settings, hooks, skills, plugins, subagents, permission modes, slash commands, MCP handling inside Claude Code, pricing/plan limits for Claude Code. Use the GitHub CHANGELOG (anthropics/claude-code) and official docs as primary sources; GitHub issues for regressions. |
| D | SDKs & Agent SDK | Package releases of the Anthropic Python SDK, Anthropic TypeScript SDK, the Claude Agent SDK (Python and TS) and other official SDKs: versions, breaking changes, deprecations, new helpers (tool runner etc.), dependency-bound breakages. Read release notes on GitHub, PyPI and npm. API features themselves belong to B. |
| E | MCP & connectors | The Model Context Protocol spec revisions and their status, official SDKs for MCP, the MCP registry, Anthropic-built connectors and remote MCP support in Claude apps and API (MCP connector), MCP security issues. Not Claude Code's own MCP UX (C). |
| F | Claude apps | claude.ai web, desktop and mobile apps, Claude in Chrome, Claude for Slack/Office integrations: Artifacts, Projects, memory, research, file creation, plan changes (Free/Pro/Max/Team/Enterprise) and usage limits. Only what a developer or power user would act on. |
| G | Security & policy | Anthropic security advisories, incidents and outages with postmortems, usage policy and terms changes, data retention and training-data policy changes, threat-intel reports on misuse of Claude, responsible scaling / safety framework updates with practical effect. Bias toward the actionable; research papers without practical effect stay out. |
| H | Community practice | How practitioners actually use Claude and Claude Code: workflows, CLAUDE.md / skills / hooks patterns, notable repos and skill collections that gained traction, what people report abandoning, notable regressions people complained about. Community evidence (Reddit, HN, blogs, YouTube) with trust low/medium and truth UNVERIFIED until corroborated. Not release notes (C, D). |

## Notes for this preset

**Section id = topic letter, item id = `{letter}-{nnn}`.** Keep them stable
across reports for this preset.

**A and H are where the honesty machinery matters.** Model launches come with
Anthropic's own benchmarks (VENDOR_CLAIM). Community claims about quality
regressions are UNVERIFIED until a second independent source backs them.

**C produces many small releases.** Group minor Claude Code versions into one
item per meaningful change, not one item per patch version; cite the CHANGELOG.

**One event, one home.** A model launch touches A, B, C and F. Keep it in A;
put the API parameter in B, the Claude Code default-model change in C, only
when each is a separate change the reader acts on.
