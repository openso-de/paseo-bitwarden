# Agent policy

This repository is a Paseo plugin. The plan is `PLAN.md`; read it before writing code. It records every decision from the planning round and the questions that are still open.

Build order and acceptance criteria are in `PLAN.md` section 11. Do not start a later slice before the earlier one passes its acceptance test.

Read the plugin contract before writing a contribution:

1. `/home/agent/.agents/skills/paseo-plugin/SKILL.md` for the workflow and the registration map.
2. `https://paseo.sh/llms.txt`, then the plugin pages it lists, for the full contract of each registration.

`/home/agent/repos/paseo-deepseek-peak` is a working plugin from the same house. Use its layout, not a hand-rolled one.

## Hard constraints

- The master password never lands in a settings document, a log line, or a command line. `bw unlock --passwordenv`, never `--password`.
- A tool result carries a file path, never a secret value.
- The item allowlist is checked before `bw` runs.
- The plugin never claims to protect a secret from the agent process itself. `PLAN.md` section 16 says what must stay documented.
