# Toggle Wars workspace

Two projects for the Flagsmith Experimentation Hackathon (WeMakeDevs, Nov 26-29, 2026).

| Folder | Track | What it is |
|---|---|---|
| [flagpilot/](flagpilot/README.md) | 02 AI Agents and Feature Flags | CLI and MCP server that turn a prompt into a running Flagsmith experiment, with human approval enforced |
| [starter/](starter/README.md) | 03 Build on Open Source Flagsmith | One-command self-hosted Flagsmith with Experimentation, plus a dependency-free sample shop wired for A/B tests |

> **Disclosure:** development of both projects started on Nov 21, 2026, before the hackathon
> window opened. See each project's README.

## Quick start

```sh
sh starter/up.sh                       # start Flagsmith on localhost:8000 and write .env
cd flagpilot && npm install && cd ..
node flagpilot/src/cli.mjs doctor
```

`.env` holds the local admin API key and dashboard login. It is git-ignored; do not commit it.
The demo walkthrough for the videos is in [DEMO.md](DEMO.md).
