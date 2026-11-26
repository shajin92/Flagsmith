#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import { ApprovalRequired, execute, proposeCompletion, proposeLaunch, renderProposal } from './actions.mjs';
import { getProposal, recordApproval } from './approval.mjs';
import { listExperiments, results, simulate } from './engine.mjs';
import { loadDotEnv } from './env.mjs';
import { createClient, loadConfig } from './flagsmith.mjs';

const HELP = `flagpilot - prompt-to-experiment tooling for Flagsmith, with human approval

  flagpilot doctor                         check the connection and events store
  flagpilot plan <plan.json>               validate a plan, show what would change, create a proposal
  flagpilot approve <proposal-id>          approve a proposal (interactive terminal only)
  flagpilot launch <proposal-id>           create and start an approved experiment
  flagpilot list                           list experiments
  flagpilot simulate <experiment-id> --users 600 --rate control=0.10 --rate pay_now=0.14 [--seed 1]
                                           send SYNTHETIC traffic through a running experiment
  flagpilot results <experiment-id> [--refresh]
  flagpilot complete <experiment-id>       propose ending an experiment (then approve + launch the proposal)
`;

const print = (value) => console.log(typeof value === 'string' ? value : JSON.stringify(value, null, 2));

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      users: { type: 'string', default: '600' },
      rate: { type: 'string', multiple: true, default: [] },
      seed: { type: 'string', default: '1' },
      refresh: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  const [command, arg] = positionals;
  if (!command || values.help) return print(HELP);
  loadDotEnv();

  if (command === 'approve') {
    const proposal = getProposal(arg || '');
    if (!process.stdin.isTTY || !process.stdout.isTTY) {
      throw new Error('Approval must be given by a person in an interactive terminal.');
    }
    print(renderProposal(proposal));
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    const answer = await rl.question('\nType "approve" to authorise this: ');
    rl.close();
    if (answer.trim() !== 'approve') return print('Not approved.');
    recordApproval(proposal.id, 'cli');
    return print(`Approved. Run: flagpilot launch ${proposal.id}`);
  }

  const client = createClient(loadConfig());
  const id = () => {
    const n = Number(arg);
    if (!Number.isInteger(n)) throw new Error(`Expected an experiment id, got "${arg ?? ''}".`);
    return n;
  };

  switch (command) {
    case 'doctor': {
      const environment = await client.getEnvironment();
      const connections = await client.listWarehouseConnections();
      const connected = connections.find((c) => c.status === 'connected');
      print(`Environment: ${environment.name} (project ${environment.project})`);
      print(`Events store: ${connected ? `${connected.name} (connected)` : 'NOT CONNECTED'}`);
      if (!connected) process.exitCode = 1;
      return;
    }
    case 'plan': {
      const proposal = await proposeLaunch(client, JSON.parse(readFileSync(arg, 'utf8')));
      print(proposal.text);
      if (proposal.blockers.length) process.exitCode = 1;
      else print(`\nNothing has been changed. To go ahead, a person runs: flagpilot approve ${proposal.id}`);
      return;
    }
    case 'launch':
      return print(await execute(client, arg || ''));
    case 'list':
      return print(await listExperiments(client));
    case 'simulate': {
      const rates = Object.fromEntries(
        values.rate.map((pair) => {
          const [key, rate] = pair.split('=');
          if (!(Number(rate) >= 0 && Number(rate) <= 1)) throw new Error(`--rate expects variant=probability, got "${pair}".`);
          return [key, Number(rate)];
        }),
      );
      return print(await simulate(client, id(), { users: Number(values.users), rates, seed: Number(values.seed) }));
    }
    case 'results':
      return print(await results(client, id(), { refresh: values.refresh }));
    case 'complete': {
      const proposal = await proposeCompletion(client, id());
      print(proposal.text);
      return print(`\nNothing has been changed. To go ahead, a person runs: flagpilot approve ${proposal.id}`);
    }
    default:
      throw new Error(`Unknown command "${command}".\n\n${HELP}`);
  }
}

main().catch((err) => {
  if (err instanceof ApprovalRequired) {
    console.error(`${err.message}\nA person must run: flagpilot approve ${err.proposalId}`);
  } else console.error(err.message);
  process.exitCode = 1;
});
