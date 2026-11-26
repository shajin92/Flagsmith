# FlagPilot

Turn a sentence into a running Flagsmith experiment, with a human approving every change.

FlagPilot is an MCP server and CLI for [Flagsmith Experimentation](https://docs.flagsmith.com/experimentation).
A coding agent (Claude Code, Cursor, or anything that speaks MCP) designs the experiment from your
prompt; FlagPilot validates it against your live Flagsmith, shows exactly what will change, waits
for a person to approve, then creates the flag, variants, metric and experiment, starts it, and
reads the results back in plain language.

Built for Track 02 (AI Agents and Feature Flags) of the Flagsmith Experimentation Hackathon.

> **Disclosure:** work on this project started on Nov 21, 2026, before the hackathon window
> (Nov 26-29). It was built with an AI coding agent (Claude Code).

## Why

Flagsmith's own MCP server can create experiments but cannot start them, and nothing stops an
agent from changing what your users see without asking. FlagPilot closes both gaps:

- **Prompt to running experiment.** One tool call proposes; one executes and starts.
- **Approval the agent cannot give itself.** Launching or completing an experiment needs an
  approval record tied to a hash of the exact plan. Edit the plan and the approval no longer
  applies. Approval comes from the human through the MCP client's own prompt, or from
  `flagpilot approve`, which refuses to run outside an interactive terminal.
- **Catches mistakes before they cost a week of data.** The plan is checked against the live
  environment first: no events store, a flag that already has an active experiment, a metric name
  that measures something else, a reserved variant key, a split that leaves control with nothing.
- **Results a person can act on.** Conversion per variation, lift, 95% credible interval, chance
  to beat control and a verdict. It refuses to name a winner on a sample ratio mismatch.

## Setup

Needs Node 20+ and a Flagsmith with Experimentation and a connected warehouse. The
[starter](../starter/README.md) gives you a local one in one command.

```sh
npm install
```

Set these in a `.env` in the project you work in (the starter writes it for you):

```
FLAGSMITH_API_URL=http://localhost:8000
FLAGSMITH_API_KEY=<organisation admin API key>
FLAGSMITH_ENVIRONMENT_KEY=<environment key>
```

## Use it from an agent (MCP)

```json
{ "mcpServers": { "flagpilot": { "command": "node", "args": ["/path/to/flagpilot/src/mcp.mjs"] } } }
```

Then just ask:

> Test whether "Pay securely" beats "Buy now" on the checkout button. Success is a purchase.

| Tool | What it does | Changes Flagsmith? |
|---|---|---|
| `propose_experiment` | Validates a plan against the live environment and saves a proposal | No |
| `execute_proposal` | Runs an approved proposal: creates everything and starts the experiment | Yes, after approval |
| `get_results` | Results and verdict in plain language | No |
| `simulate_traffic` | Sends synthetic users to check the wiring | Synthetic events only |
| `propose_completion` | Proposes ending an experiment | No |
| `list_experiments` | Lists experiments | No |

## Use it from the terminal

```sh
flagpilot plan examples/checkout-button.json    # validate, show steps, create a proposal
flagpilot approve <proposal-id>                 # a person types "approve"
flagpilot launch <proposal-id>                  # create and start
flagpilot simulate <experiment-id> --users 600 --rate control=0.10 --rate pay_securely=0.14
flagpilot results <experiment-id> --refresh
flagpilot complete <experiment-id>              # proposes ending it; approve and launch as above
```

(`flagpilot` is `node src/cli.mjs`, or run `npm link` once.)

A plan is one small JSON document, and it is the only thing a human needs to read:

```json
{
  "name": "Checkout button copy",
  "hypothesis": "Changing the checkout button from 'Buy now' to 'Pay securely' will increase completed purchases, because it addresses payment-trust hesitation at the last step.",
  "flag": {
    "name": "checkout_button",
    "control": "Buy now",
    "variants": [{ "key": "pay_securely", "value": "Pay securely", "percent": 50 }]
  },
  "metric": { "name": "Purchases", "event": "purchase", "aggregation": "occurrence", "goal": "increase" },
  "rollout_percent": 100
}
```

## How it uses Flagsmith

Everything goes through Flagsmith's own APIs; FlagPilot stores no experiment data.

| Step | Flagsmith API |
|---|---|
| Check the events store | `GET environments/<key>/warehouse-connections/` |
| Flag and variants with keys | `POST projects/<id>/features/`, `.../mv-options/` |
| Metric | `POST environments/<key>/experiment-metrics/` |
| Experiment and start | `POST environments/<key>/experiments/`, `.../start/` |
| Synthetic traffic | `GET identities/` for assignment, `POST events/` for exposures and conversions |
| Results | `POST .../results/refresh/`, `GET .../results/` |

## Honest limits

- `simulate_traffic` produces synthetic data. It proves the wiring, not anything about real users.
- Flagsmith recomputes results at most once every 5 minutes; FlagPilot tells you when it is
  showing older numbers.
- One metric per plan, string flag values only.
- FlagPilot does not edit your app's code. Your app still has to evaluate the flag and track the
  event (see the starter's sample shop for the minimum).
- Approval files live in `.flagpilot/` next to your `.env`. They stop an agent acting through
  FlagPilot's tools; they are not a defence against an agent with unrestricted shell access.

## Tests

```sh
npm test
```

Unit tests always run. The end-to-end test runs when a Flagsmith is configured and creates a
uniquely named flag, metric and experiment there.
