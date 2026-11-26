# Demo video scripts

Each submission needs a demo video that shows the problem, what was built, and how Flagsmith fits
in. Keep each to about 2-3 minutes. Record with the terminal and browser side by side.

Before recording:

```sh
sh starter/up.sh
node --env-file=.env starter/app/server.mjs      # leave running in a second terminal
```

Dashboard: http://localhost:8000 (login is in `.env`).

## FlagPilot (Track 02)

1. **Problem (20s).** "Agents can already create Flagsmith experiments, but the official MCP
   server can't start them, and nothing makes the agent ask before changing what users see."
2. **Prompt (30s).** In Claude Code, in this folder (the `.mcp.json` registers FlagPilot):
   *"Test whether 'Pay securely' beats 'Buy now' on the checkout button. Success is a purchase."*
   Show the proposal: plan, the five steps, "Nothing has been changed".
3. **Approval (30s).** Show the agent being refused without approval. Approve it yourself (the
   client's prompt, or `node flagpilot/src/cli.mjs approve <id>` in your terminal).
4. **Live in Flagsmith (30s).** Open the dashboard: the flag with its keyed variant, the metric,
   the experiment running. Reload the shop in two browsers (or a private window) to see both
   buttons.
5. **Results (40s).** Click through a few real purchases, then ask the agent to simulate traffic
   and say on camera that it is synthetic. Ask "how is the experiment doing?" and show the verdict
   next to Flagsmith's own results page.
6. **Guardrail (20s).** Ask the agent to launch a second experiment on the same flag and show
   FlagPilot blocking it.

## Starter (Track 03)

1. **Problem (20s).** "Getting a self-hosted Flagsmith ready for an experiment takes a signup, a
   project, a hidden warehouse setting and copied keys."
2. **One command (40s).** From a clean state (`docker compose -p flagsmith -f starter/docker-compose.yml down -v`
   and delete `.env`), run `sh starter/up.sh`. Show `.env` exists (do not show its contents).
3. **Dashboard (20s).** Log in; show Environment Settings > Warehouse already connected.
4. **Sample shop (50s).** Start the shop, walk through `starter/app/server.mjs`: identity, flag
   evaluation, exposure, conversion, fallback. Create an experiment and show the button change and
   the exposure count rise in Flagsmith.
5. **Reuse (20s).** Point out the env vars that let anyone reuse it for another flag and event.
