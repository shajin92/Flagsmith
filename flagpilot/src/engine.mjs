// What FlagPilot does with Flagsmith: inspect a plan against the live environment, launch it,
// simulate traffic, and read results back in plain language.
import { FlagsmithError } from './flagsmith.mjs';
import { controlPercent, metricDirection } from './plan.mjs';

const MIN_USERS_PER_VARIANT = 50; // Flagsmith's RESULTS_MIN_IDENTITIES_PER_VARIANT
const MIN_CONVERSIONS_PER_VARIANT = 5; // Flagsmith's RESULTS_MIN_CONVERSIONS_PER_VARIANT (occurrence metrics)
const WIN_THRESHOLD = 0.95;

// Compares the plan with what exists. Returns the steps launch() will take and anything blocking it.
export async function inspect(client, plan) {
  const environment = await client.getEnvironment();
  const [connections, features, metrics, experiments] = await Promise.all([
    client.listWarehouseConnections(),
    client.listFeatures(environment.project),
    client.listMetrics(),
    client.listExperiments(),
  ]);
  const steps = [];
  const blockers = [];

  if (!connections.some((c) => c.status === 'connected')) {
    blockers.push('The environment has no connected warehouse, so no events would be stored.');
  }

  const feature = features.find((f) => f.name === plan.flag.name);
  let options = [];
  if (!feature) {
    steps.push(`Create flag "${plan.flag.name}" with control value "${plan.flag.control}"`);
  } else {
    options = await client.listMvOptions(environment.project, feature.id);
    if (String(feature.initial_value) !== plan.flag.control) {
      blockers.push(
        `Flag "${plan.flag.name}" exists with value "${feature.initial_value}", not the plan's control "${plan.flag.control}".`,
      );
    }
    const active = experiments.find((e) => e.feature.id === feature.id && e.status !== 'completed');
    if (active) blockers.push(`Experiment "${active.name}" (#${active.id}, ${active.status}) already uses this flag.`);
    steps.push(`Reuse existing flag "${plan.flag.name}"`);
  }
  for (const variant of plan.flag.variants) {
    const existing = options.find((o) => o.key === variant.key);
    if (!existing) steps.push(`Add variant "${variant.key}" = "${variant.value}"`);
    else if (existing.string_value !== variant.value) {
      blockers.push(`Variant "${variant.key}" exists with value "${existing.string_value}", not "${variant.value}".`);
    }
  }

  const metric = metrics.find((m) => m.name === plan.metric.name);
  if (!metric) steps.push(`Create metric "${plan.metric.name}" on event "${plan.metric.event}"`);
  else if (metric.definition.event !== plan.metric.event || metric.aggregation !== plan.metric.aggregation) {
    blockers.push(
      `Metric "${plan.metric.name}" exists but measures ${metric.aggregation} of "${metric.definition.event}".`,
    );
  } else steps.push(`Reuse existing metric "${plan.metric.name}"`);

  steps.push(
    `Create experiment "${plan.name}" enrolling ${plan.rollout_percent}% of users (control ${controlPercent(plan)}%)`,
    'Start the experiment: enrolled users begin seeing variants immediately',
  );
  return { environment, feature, options, metric, steps, blockers };
}

export async function launch(client, plan) {
  const state = await inspect(client, plan);
  if (state.blockers.length) throw new Error(`Cannot launch:\n- ${state.blockers.join('\n- ')}`);
  const projectId = state.environment.project;

  const feature =
    state.feature ||
    (await client.createFeature(projectId, {
      name: plan.flag.name,
      initial_value: plan.flag.control,
      default_enabled: true,
      description: `Created by FlagPilot for experiment "${plan.name}"`,
    }));

  const allocations = [];
  for (const variant of plan.flag.variants) {
    const option =
      state.options.find((o) => o.key === variant.key) ||
      (await client.createMvOption(projectId, feature.id, {
        type: 'unicode',
        string_value: variant.value,
        default_percentage_allocation: 0,
        key: variant.key,
      }));
    allocations.push({ multivariate_feature_option: option.id, percentage_allocation: variant.percent });
  }

  const metric =
    state.metric ||
    (await client.createMetric({
      name: plan.metric.name,
      aggregation: plan.metric.aggregation,
      direction: metricDirection(plan.metric.goal),
      definition: { version: 1, event: plan.metric.event },
    }));

  const experiment = await client.createExperiment({
    feature: feature.id,
    name: plan.name,
    hypothesis: plan.hypothesis,
    metrics: [{ metric: metric.id, expected_direction: plan.metric.goal }],
    experiment_rollout: {
      enabled: true,
      rollout_percentage: plan.rollout_percent,
      feature_state_value: { type: 'string', value: plan.flag.control },
      multivariate_feature_state_values: allocations,
    },
  });
  const started = await client.startExperiment(experiment.id);
  return { experiment_id: started.id, status: started.status, flag: feature.name, metric_event: plan.metric.event };
}

async function describeExperiment(client, experimentId) {
  const [experiment, metrics] = await Promise.all([client.getExperiment(experimentId), client.listMetrics()]);
  const attached = experiment.metrics.map((m) => metrics.find((x) => x.id === m.metric)).filter(Boolean);
  return { experiment, metrics: attached };
}

// Deterministic PRNG so a simulation can be reproduced from its seed.
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Sends SYNTHETIC users through a running experiment: evaluates the flag for each identity, records
// the exposure Flagsmith assigned, and converts with the per-variant probability given in `rates`.
export async function simulate(client, experimentId, { users, rates, seed = 1, prefix = 'sim' }) {
  const { experiment, metrics } = await describeExperiment(client, experimentId);
  if (experiment.status !== 'running') throw new Error(`Experiment #${experimentId} is ${experiment.status}, not running.`);
  const flag = experiment.feature.name;
  const event = metrics[0]?.definition.event;
  if (!event) throw new Error(`Experiment #${experimentId} has no metric attached.`);
  const variantKeys = ['control', ...experiment.feature.multivariate_options.map((o) => o.key)];
  for (const key of Object.keys(rates)) {
    if (!variantKeys.includes(key)) throw new Error(`Unknown variant "${key}". Variants: ${variantKeys.join(', ')}.`);
  }

  const random = mulberry32(seed);
  const run = `${prefix}-${seed}-${Date.now().toString(36)}`;
  const tally = Object.fromEntries(variantKeys.map((k) => [k, { users: 0, conversions: 0 }]));
  const events = [];
  let notEnrolled = 0;

  const identifiers = Array.from({ length: users }, (_, i) => `${run}-${i}`);
  const draws = identifiers.map(() => random());
  for (let start = 0; start < users; start += 20) {
    const batch = identifiers.slice(start, start + 20);
    const evaluated = await Promise.all(batch.map((id) => client.getIdentityFlag(id, flag)));
    evaluated.forEach((state, i) => {
      if (!state.metadata?.experiment?.in_experiment) {
        notEnrolled += 1;
        return;
      }
      const identifier = batch[i];
      const variant = state.variant;
      const timestamp = Date.now();
      events.push({
        event: '$flag_exposure',
        feature_name: flag,
        identifier,
        value: variant,
        metadata: { experiment_id: experiment.id, synthetic: true },
        timestamp,
      });
      tally[variant].users += 1;
      if (draws[start + i] < (rates[variant] ?? 0)) {
        events.push({ event, feature_name: null, identifier, value: '1', metadata: { synthetic: true }, timestamp: timestamp + 1 });
        tally[variant].conversions += 1;
      }
    });
  }

  let accepted = 0;
  for (let start = 0; start < events.length; start += 500) {
    const res = await client.sendEvents(events.slice(start, start + 500));
    accepted += res.accepted;
  }
  return { synthetic: true, run, flag, event, users_enrolled: users - notEnrolled, not_enrolled: notEnrolled, events_accepted: accepted, by_variant: tally };
}

const pct = (x, digits = 1) => `${(x * 100).toFixed(digits)}%`;

// Pure: turns Flagsmith's raw results payload into numbers and a verdict a human can act on.
export function summarise(experiment, metrics, resultsEnvelope) {
  const base = { experiment_id: experiment.id, name: experiment.name, status: experiment.status };
  const results = resultsEnvelope?.results;
  if (!results?.payload) {
    return { ...base, verdict: 'no_results', summary: 'No results have been computed yet. Refresh results after events arrive.' };
  }
  const payload = results.payload;
  const metricResult = payload.metrics[0];
  const metric = metrics.find((m) => m.id === metricResult?.metric_id) || metrics[0];
  const isRate = metric?.aggregation === 'occurrence';
  const variants = Object.entries(metricResult?.variants || {}).map(([key, v]) => {
    const inference = metricResult.inference?.[key] || null;
    return {
      key,
      users: v.n,
      total: v.sum,
      value: v.n ? v.sum / v.n : 0,
      lift: inference?.lift ?? null,
      ci95: inference ? [inference.ci_low, inference.ci_high] : null,
      chance_to_win: inference?.chance_to_win ?? null,
    };
  });
  const treatments = variants.filter((v) => v.key !== 'control');
  const out = { ...base, as_of: results.as_of, is_final: results.is_final, metric: metric?.name, srm_p_value: payload.srm_p_value, variants };

  if (payload.srm_p_value !== null && payload.srm_p_value < 0.001) {
    return { ...out, verdict: 'sample_ratio_mismatch', summary: `Sample ratio mismatch (p=${payload.srm_p_value.toExponential(1)}): users are not split as configured. Do not act on these results; check exposure tracking.` };
  }
  if (!treatments.length || treatments.some((v) => v.chance_to_win === null)) {
    const need = isRate
      ? `at least ${MIN_USERS_PER_VARIANT} users and ${MIN_CONVERSIONS_PER_VARIANT} conversions per variation`
      : `at least ${MIN_USERS_PER_VARIANT} users per variation`;
    return { ...out, verdict: 'collecting_data', summary: `Still collecting data: Flagsmith needs ${need} before it reports a win probability.` };
  }
  const best = treatments.reduce((a, b) => (b.chance_to_win > a.chance_to_win ? b : a));
  const control = variants.find((v) => v.key === 'control');
  const show = (v) => (isRate ? pct(v.value) : v.value.toFixed(3));
  const describe = (v) => `${v.key} ${show(v)} vs control ${control ? show(control) : 'n/a'}, lift ${v.lift >= 0 ? '+' : ''}${pct(v.lift)} (95% CI ${pct(v.ci95[0])} to ${pct(v.ci95[1])}), ${pct(v.chance_to_win)} chance to beat control`;
  if (best.chance_to_win >= WIN_THRESHOLD) {
    return { ...out, verdict: 'variant_wins', winner: best.key, summary: `"${best.key}" is winning: ${describe(best)}. This clears Flagsmith's 95% threshold.` };
  }
  if (treatments.every((v) => v.chance_to_win <= 1 - WIN_THRESHOLD)) {
    return { ...out, verdict: 'control_wins', winner: 'control', summary: `Control is winning: ${describe(best)}. Keep the current version.` };
  }
  return { ...out, verdict: 'inconclusive', summary: `Inconclusive so far: ${describe(best)}. Keep the experiment running.` };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function results(client, experimentId, { refresh = false, waitMs = 60000 } = {}) {
  const { experiment, metrics } = await describeExperiment(client, experimentId);
  let envelope = await client.getResults(experimentId);
  let note;
  if (refresh) {
    const before = envelope.results?.as_of;
    try {
      await client.refreshResults(experimentId);
      const deadline = Date.now() + waitMs;
      while (Date.now() < deadline) {
        await sleep(2000);
        envelope = await client.getResults(experimentId);
        if (envelope.results?.as_of && envelope.results.as_of !== before) break;
      }
      if ((envelope.results?.as_of ?? undefined) === before) note = 'Refresh requested but not finished yet; showing the previous results.';
    } catch (err) {
      if (!(err instanceof FlagsmithError) || ![400, 429].includes(err.status)) throw err;
      note =
        err.status === 429
          ? `Flagsmith allows one refresh every 5 minutes${err.retryAfterSeconds ? ` (retry in ${err.retryAfterSeconds}s)` : ''}; showing the previous results.`
          : `Refresh not possible (${err.body?.detail || 'experiment not started or already final'}); showing stored results.`;
    }
  }
  return { ...summarise(experiment, metrics, envelope), ...(note ? { note } : {}) };
}

export async function listExperiments(client) {
  const experiments = await client.listExperiments();
  return experiments.map((e) => ({ id: e.id, name: e.name, status: e.status, flag: e.feature.name, started_at: e.started_at }));
}

export async function complete(client, experimentId) {
  const done = await client.completeExperiment(experimentId);
  return { experiment_id: done.id, status: done.status, ended_at: done.ended_at };
}
