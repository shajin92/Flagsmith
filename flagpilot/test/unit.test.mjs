import assert from 'node:assert/strict';
import { test } from 'node:test';
import { summarise } from '../src/engine.mjs';
import { actionId, controlPercent, parsePlan } from '../src/plan.mjs';

const plan = () => ({
  name: 'Checkout button copy',
  hypothesis: 'Changing the button copy will increase completed purchases.',
  flag: { name: 'checkout_button', control: 'Buy now', variants: [{ key: 'pay', value: 'Pay securely', percent: 50 }] },
  metric: { name: 'Purchases', event: 'purchase' },
});

test('parsePlan applies defaults and leaves control the remainder', () => {
  const parsed = parsePlan(plan());
  assert.equal(parsed.metric.aggregation, 'occurrence');
  assert.equal(parsed.metric.goal, 'increase');
  assert.equal(parsed.rollout_percent, 100);
  assert.equal(controlPercent(parsed), 50);
});

test('parsePlan rejects plans Flagsmith would reject or silently mis-record', () => {
  const bad = (mutate, pattern) => {
    const p = plan();
    mutate(p);
    assert.throws(() => parsePlan(p), pattern);
  };
  bad((p) => (p.flag.variants[0].key = 'control'), /reserved/);
  bad((p) => p.flag.variants.push({ key: 'pay', value: 'x', percent: 10 }), /unique/);
  bad((p) => (p.flag.variants[0].percent = 100), /99/);
  bad((p) => p.flag.variants.push({ key: 'b', value: 'x', percent: 50 }), /control keeps a share/);
  bad((p) => (p.metric.event = '$flag_exposure'), /reserved/);
  bad((p) => (p.surprise = true), /Invalid experiment plan/);
});

test('actionId ignores key order but changes with any content change', () => {
  const a = { type: 'launch', environment_id: 1, plan: parsePlan(plan()) };
  const reordered = { plan: a.plan, environment_id: 1, type: 'launch' };
  assert.equal(actionId(a), actionId(reordered));
  const edited = structuredClone(a);
  edited.plan.flag.variants[0].percent = 51;
  assert.notEqual(actionId(a), actionId(edited));
});

const experiment = { id: 7, name: 'Checkout', status: 'running' };
const metrics = [{ id: 3, name: 'Purchases', aggregation: 'occurrence' }];
const envelope = (inference, srm = 0.6) => ({
  results: {
    as_of: '2026-11-21T10:00:00Z',
    is_final: false,
    payload: {
      srm_p_value: srm,
      metrics: [
        { metric_id: 3, variants: { control: { n: 300, sum: 30 }, pay: { n: 300, sum: 48 } }, inference: { pay: inference } },
      ],
    },
  },
});

test('summarise turns raw results into a verdict', () => {
  assert.equal(summarise(experiment, metrics, { results: null }).verdict, 'no_results');
  assert.equal(summarise(experiment, metrics, envelope(null)).verdict, 'collecting_data');

  const win = summarise(experiment, metrics, envelope({ lift: 0.6, ci_low: 0.05, ci_high: 1.3, chance_to_win: 0.98 }));
  assert.equal(win.verdict, 'variant_wins');
  assert.equal(win.winner, 'pay');
  assert.match(win.summary, /16\.0% vs control/);

  const lose = summarise(experiment, metrics, envelope({ lift: -0.4, ci_low: -0.7, ci_high: -0.1, chance_to_win: 0.02 }));
  assert.equal(lose.verdict, 'control_wins');

  const unsure = summarise(experiment, metrics, envelope({ lift: 0.1, ci_low: -0.2, ci_high: 0.4, chance_to_win: 0.7 }));
  assert.equal(unsure.verdict, 'inconclusive');
});

test('summarise refuses to name a winner on a sample ratio mismatch', () => {
  const srm = summarise(experiment, metrics, envelope({ lift: 0.6, ci_low: 0.05, ci_high: 1.3, chance_to_win: 0.99 }, 0.00001));
  assert.equal(srm.verdict, 'sample_ratio_mismatch');
  assert.equal(srm.winner, undefined);
});
