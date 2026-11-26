// Human approval gate. An action (launch or complete) is saved as a proposal; it can only run
// once a matching approval record exists. Approval ids are hashes of the action, so an edited
// plan needs a fresh approval.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { actionId } from './plan.mjs';

const home = () => process.env.FLAGPILOT_HOME || join(process.cwd(), '.flagpilot');
const file = (kind, id) => join(home(), kind, `${id}.json`);

function write(kind, id, data) {
  mkdirSync(join(home(), kind), { recursive: true });
  writeFileSync(file(kind, id), `${JSON.stringify(data, null, 2)}\n`);
}

const read = (kind, id) => (existsSync(file(kind, id)) ? JSON.parse(readFileSync(file(kind, id), 'utf8')) : null);

export function propose(action) {
  const id = actionId(action);
  if (!read('proposals', id)) write('proposals', id, { id, action, proposed_at: new Date().toISOString() });
  return id;
}

export function getProposal(id) {
  if (!/^[0-9a-f]{12}$/.test(id)) throw new Error(`"${id}" is not a proposal id`);
  const proposal = read('proposals', id);
  if (!proposal) throw new Error(`No proposal ${id}. Create one first with "flagpilot plan" or "flagpilot complete".`);
  // Guards against a proposal file edited after the id was shown to the human.
  if (actionId(proposal.action) !== id) throw new Error(`Proposal ${id} was modified after it was created; propose it again.`);
  return proposal;
}

export const isApproved = (id) => Boolean(read('approvals', id));

export function recordApproval(id, via) {
  getProposal(id);
  write('approvals', id, { id, approved_at: new Date().toISOString(), via });
}

export function markExecuted(id, result) {
  write('executed', id, { id, executed_at: new Date().toISOString(), result });
}

export const getExecuted = (id) => read('executed', id);
