// End-to-end against a real Flagsmith. Runs only when FLAGSMITH_API_KEY is available (.env or env).
// It creates a uniquely named flag, metric and experiment in that environment.
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { ApprovalRequired, execute, proposeLaunch } from '../src/actions.mjs';
import { recordApproval } from '../src/approval.mjs';
import { results, simulate } from '../src/engine.mjs';
import { loadDotEnv } from '../src/env.mjs';
import { createClient, loadConfig } from '../src/flagsmith.mjs';

loadDotEnv();
process.env.FLAGPILOT_HOME = mkdtempSync(join(tmpdir(), 'flagpilot-'));

test('prompt plan -> approval gate -> launch -> synthetic traffic -> results', { skip: !process.env.FLAGSMITH_API_KEY, timeout: 180000 }, async () => {
  const client = createClient(loadConfig());
  const tag = Date.now().toString(36);
  const proposal = await proposeLaunch(client, {
    name: `E2E ${tag}`,
    hypothesis: 'A green signup button converts better than the blue one in this end-to-end test.',
    flag: { name: `e2e_signup_${tag}`, control: 'blue', variants: [{ key: 'green', value: 'green', percent: 50 }] },
    metric: { name: `E2E signups ${tag}`, event: `e2e_signup_${tag}` },
  });
  assert.deepEqual(proposal.blockers, []);

  await assert.rejects(execute(client, proposal.id), ApprovalRequired);
  assert.equal((await client.listExperiments()).some((e) => e.name === `E2E ${tag}`), false, 'nothing created before approval');

  recordApproval(proposal.id, 'e2e-test');
  const launched = await execute(client, proposal.id);
  assert.equal(launched.status, 'running');
  assert.equal((await execute(client, proposal.id)).experiment_id, launched.experiment_id, 'second execute does not relaunch');

  const again = await proposeLaunch(client, {
    name: `E2E ${tag} again`,
    hypothesis: 'A second experiment on the same flag must be blocked while the first runs.',
    flag: { name: `e2e_signup_${tag}`, control: 'blue', variants: [{ key: 'green', value: 'green', percent: 50 }] },
    metric: { name: `E2E signups ${tag}`, event: `e2e_signup_${tag}` },
  });
  assert.match(again.blockers.join(' '), /already uses this flag/);

  const sim = await simulate(client, launched.experiment_id, { users: 800, rates: { control: 0.1, green: 0.2 }, seed: 7 });
  assert.equal(sim.users_enrolled, 800);
  assert.equal(sim.events_accepted, 800 + sim.by_variant.control.conversions + sim.by_variant.green.conversions);

  const summary = await results(client, launched.experiment_id, { refresh: true, waitMs: 120000 });
  console.log(JSON.stringify({ sim: sim.by_variant, summary }, null, 2));
  const byKey = Object.fromEntries(summary.variants.map((v) => [v.key, v]));
  assert.equal(byKey.control.users, sim.by_variant.control.users);
  assert.equal(byKey.green.total, sim.by_variant.green.conversions);
  assert.ok(byKey.green.chance_to_win > 0.5);
});
