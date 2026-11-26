# Flagsmith Experimentation Starter

Self-hosted Flagsmith with Experimentation, running and ready for an A/B test in one command,
plus a sample shop that shows the minimum code an app needs. No dashboard clicking, no SDK, no
dependencies beyond Docker and Node 20+.

Built for Track 03 (Build on Open Source Flagsmith) of the Flagsmith Experimentation Hackathon.

> **Disclosure:** work on this project started on Nov 21, 2026, before the hackathon window
> (Nov 26-29). It was built with an AI coding agent (Claude Code).

## One command

```sh
sh up.sh
```

This:

1. starts Flagsmith's official `docker-compose.yml` (Postgres, API and dashboard on
   `localhost:8000`, task processor) with `EXPERIMENTATION_ENABLED`;
2. waits until it is healthy;
3. runs `bootstrap.mjs`, which uses the API to create the admin user, an organisation, a project,
   an environment, an admin API key, and connects the built-in "Flagsmith database" events store;
4. writes `.env` in the current directory with the API URL, both keys and the dashboard login.

Run it again any time; it leaves an existing `.env` alone. Override names with `ADMIN_EMAIL`,
`ORGANISATION_NAME`, `PROJECT_NAME`.

Normally the last two steps mean signing up in the dashboard, creating a project, finding
Environment Settings > Warehouse, and copying keys around. Here it is scripted, so a teammate or
a CI job gets an identical, experiment-ready Flagsmith.

## Sample shop

```sh
node --env-file=.env app/server.mjs
```

Open http://localhost:3000. `app/server.mjs` is about 100 lines with no dependencies and shows the
whole integration:

| Need | How the shop does it |
|---|---|
| Stable identity | A `visitor` cookie holding a random UUID |
| Which variation? | `GET /api/v1/identities/?identifier=<id>&feature=checkout_button` |
| Exposure | `POST /api/v1/events/` with `$flag_exposure`, only when the visitor is in the experiment |
| Conversion | `POST /api/v1/events/` with `purchase` when the button is clicked |
| Safety | If Flagsmith is down or the flag is missing, the button falls back to "Buy now" |

Create a multivariate flag named `checkout_button` and an experiment on the `purchase` event (in
the dashboard, or with [FlagPilot](../flagpilot/README.md) from a prompt) and the shop starts
serving variations and reporting real events. Change `EXPERIMENT_FLAG` and `CONVERSION_EVENT` to
reuse it for another test.

## Notes

- The "Flagsmith database" events store keeps events in the same Postgres as your flags. Flagsmith
  recommends it for evaluation only; connect ClickHouse, Databricks or a separate Postgres for
  production.
- The compose file ships with placeholder secrets (`DJANGO_SECRET_KEY`, the Postgres password).
  Change them before exposing this beyond your machine.
- Stop with `docker compose -p flagsmith -f docker-compose.yml down` (add `-v` to delete data).
