#!/usr/bin/env node
// MCP server: lets any coding agent design, launch, simulate and read Flagsmith experiments.
// Launching and completing are gated on human approval that the agent cannot give itself.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { ApprovalRequired, execute, proposeCompletion, proposeLaunch, renderProposal } from './actions.mjs';
import { getProposal, isApproved, recordApproval } from './approval.mjs';
import { listExperiments, results, simulate } from './engine.mjs';
import { loadDotEnv } from './env.mjs';
import { createClient, loadConfig } from './flagsmith.mjs';
import { planShape } from './plan.mjs';

loadDotEnv();
let cached;
const client = () => (cached ??= createClient(loadConfig()));

const server = new McpServer(
  { name: 'flagpilot', version: '0.1.0' },
  {
    instructions:
      'FlagPilot sets up and reads Flagsmith A/B experiments. Workflow: propose_experiment -> show the proposal text to the human verbatim -> execute_proposal (the human approves) -> get_results. Never claim an experiment is live until execute_proposal returns status "running". simulate_traffic sends synthetic users and must always be described as synthetic.',
  },
);

const text = (value) => ({ content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }] });
const tool = (name, config, handler) =>
  server.registerTool(name, config, async (args) => {
    try {
      return text(await handler(args));
    } catch (err) {
      return { ...text(err.message), isError: true };
    }
  });

tool(
  'propose_experiment',
  {
    description:
      'Validate an A/B experiment plan against the live Flagsmith environment and save it as a proposal. Changes nothing. Returns the proposal id, the exact steps that would run, and any blockers.',
    inputSchema: planShape,
  },
  async (plan) => {
    const proposal = await proposeLaunch(client(), plan);
    return `${proposal.text}\n\nNothing has been changed. Show this to the human, then call execute_proposal with proposal_id "${proposal.id}".`;
  },
);

tool(
  'propose_completion',
  {
    description: 'Propose ending a running experiment (final, cannot be restarted). Changes nothing until approved and executed.',
    inputSchema: { experiment_id: z.number().int() },
  },
  async ({ experiment_id }) => {
    const proposal = await proposeCompletion(client(), experiment_id);
    return `${proposal.text}\n\nNothing has been changed. Call execute_proposal with proposal_id "${proposal.id}".`;
  },
);

// Asks the human directly through the MCP client when it supports elicitation.
async function askHuman(proposal) {
  if (!server.server.getClientCapabilities()?.elicitation) return false;
  const answer = await server.server.elicitInput({
    message: `${renderProposal(proposal)}\n\nApprove this change to Flagsmith?`,
    requestedSchema: {
      type: 'object',
      properties: { approve: { type: 'boolean', title: 'Approve', description: 'Authorise FlagPilot to make this change' } },
      required: ['approve'],
    },
  });
  return answer.action === 'accept' && answer.content?.approve === true;
}

tool(
  'execute_proposal',
  {
    description:
      'Run an approved proposal: creates the flag, variants, metric and experiment and starts it, or completes an experiment. Requires human approval; if none is recorded the human is asked directly, or told to run "flagpilot approve <id>" in their own terminal.',
    inputSchema: { proposal_id: z.string() },
  },
  async ({ proposal_id }) => {
    const proposal = getProposal(proposal_id);
    if (!isApproved(proposal_id) && (await askHuman(proposal))) recordApproval(proposal_id, 'mcp-elicitation');
    try {
      return await execute(client(), proposal_id);
    } catch (err) {
      if (!(err instanceof ApprovalRequired)) throw err;
      throw new Error(
        `Not approved, nothing was changed. Ask the human to run this in their own terminal, then call execute_proposal again:\n  flagpilot approve ${proposal_id}`,
      );
    }
  },
);

tool('list_experiments', { description: 'List experiments in the environment with id, status and flag.', inputSchema: {} }, () =>
  listExperiments(client()),
);

tool(
  'get_results',
  {
    description:
      'Read experiment results in plain language: users and conversion per variation, lift, 95% credible interval, chance to beat control and a verdict. refresh=true recomputes first (Flagsmith allows this once every 5 minutes).',
    inputSchema: { experiment_id: z.number().int(), refresh: z.boolean().default(false) },
  },
  ({ experiment_id, refresh }) => results(client(), experiment_id, { refresh }),
);

tool(
  'simulate_traffic',
  {
    description:
      'Send SYNTHETIC users through a running experiment to check that exposures and conversions are wired up before real traffic. Not evidence about real users.',
    inputSchema: {
      experiment_id: z.number().int(),
      users: z.number().int().min(1).max(5000).default(600),
      rates: z.record(z.number().min(0).max(1)).describe('Conversion probability per variant key, e.g. {"control":0.10,"pay_now":0.14}'),
      seed: z.number().int().default(1),
    },
  },
  ({ experiment_id, users, rates, seed }) => simulate(client(), experiment_id, { users, rates, seed }),
);

await server.connect(new StdioServerTransport());
