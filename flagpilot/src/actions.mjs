// Approval-gated actions shared by the CLI and the MCP server. Anything that changes what users
// see (launching or completing an experiment) is proposed first and only runs once approved.
import { getExecuted, getProposal, isApproved, markExecuted, propose } from './approval.mjs';
import { complete, inspect, launch } from './engine.mjs';
import { parsePlan, renderPlan } from './plan.mjs';

export class ApprovalRequired extends Error {
  constructor(id) {
    super(`Proposal ${id} has not been approved by a human.`);
    this.proposalId = id;
  }
}

export async function proposeLaunch(client, planInput) {
  const plan = parsePlan(planInput);
  const state = await inspect(client, plan);
  const id = propose({ type: 'launch', environment_id: state.environment.id, plan });
  return { id, blockers: state.blockers, text: renderProposal(getProposal(id), state) };
}

export async function proposeCompletion(client, experimentId) {
  const [environment, experiment] = await Promise.all([client.getEnvironment(), client.getExperiment(experimentId)]);
  if (experiment.status === 'completed') throw new Error(`Experiment #${experimentId} is already completed.`);
  const id = propose({ type: 'complete', environment_id: environment.id, experiment_id: experiment.id, name: experiment.name });
  return { id, blockers: [], text: renderProposal(getProposal(id)) };
}

export function renderProposal(proposal, state) {
  const { action, id } = proposal;
  const lines = [`Proposal ${id}`, ''];
  if (action.type === 'launch') {
    lines.push(renderPlan(action.plan));
    if (state) {
      lines.push('', 'On approval FlagPilot will:', ...state.steps.map((s, i) => `  ${i + 1}. ${s}`));
      if (state.blockers.length) lines.push('', 'BLOCKED:', ...state.blockers.map((b) => `  - ${b}`));
    }
  } else {
    lines.push(
      `Complete experiment #${action.experiment_id} "${action.name}".`,
      'This ends data collection and makes the results final. It cannot be restarted.',
    );
  }
  return lines.join('\n');
}

export async function execute(client, id) {
  const { action } = getProposal(id);
  const executed = getExecuted(id);
  if (executed) return { ...executed.result, already_executed_at: executed.executed_at };
  if (!isApproved(id)) throw new ApprovalRequired(id);
  const environment = await client.getEnvironment();
  if (environment.id !== action.environment_id) {
    throw new Error(`Proposal ${id} was approved for a different Flagsmith environment.`);
  }
  const result = action.type === 'launch' ? await launch(client, action.plan) : await complete(client, action.experiment_id);
  markExecuted(id, result);
  return result;
}
