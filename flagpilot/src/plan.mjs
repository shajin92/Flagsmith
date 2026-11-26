// The experiment plan: the one document a human approves. Validation, canonical hashing, rendering.
import { createHash } from 'node:crypto';
import { z } from 'zod';

const GOALS = ['increase', 'decrease', 'not_increase', 'not_decrease'];
const AGGREGATIONS = ['occurrence', 'count', 'sum', 'mean'];

export const planShape = {
  name: z.string().min(1).max(200).describe('Short experiment name'),
  hypothesis: z
    .string()
    .min(20)
    .describe('Falsifiable hypothesis: what changes, for whom, and which metric should move and why'),
  flag: z
    .object({
      name: z
        .string()
        .regex(/^[A-Za-z0-9_-]+$/)
        .describe('Feature flag name, e.g. checkout_button'),
      control: z.string().min(1).describe('Current value users see today (the control)'),
      variants: z
        .array(
          z
            .object({
              key: z
                .string()
                .regex(/^[a-z0-9][a-z0-9_-]*$/)
                .describe('Stable variant key recorded with exposures'),
              value: z.string().min(1).describe('Flag value served for this variant'),
              percent: z.number().int().min(1).max(99).describe('Share of enrolled users, in percent'),
            })
            .strict(),
        )
        .min(1)
        .max(5),
    })
    .strict(),
  metric: z
    .object({
      name: z.string().min(1).max(200),
      event: z.string().min(1).max(256).describe('Exact, case-sensitive event name the app tracks'),
      aggregation: z.enum(AGGREGATIONS).default('occurrence'),
      goal: z.enum(GOALS).default('increase'),
    })
    .strict(),
  rollout_percent: z.number().int().min(1).max(100).default(100).describe('Share of all users enrolled'),
};

const planSchema = z
  .object(planShape)
  .strict()
  .superRefine((plan, ctx) => {
    const keys = plan.flag.variants.map((v) => v.key);
    if (keys.includes('control')) {
      ctx.addIssue({ code: 'custom', path: ['flag', 'variants'], message: '"control" is a reserved variant key' });
    }
    if (new Set(keys).size !== keys.length) {
      ctx.addIssue({ code: 'custom', path: ['flag', 'variants'], message: 'variant keys must be unique' });
    }
    if (plan.flag.variants.reduce((sum, v) => sum + v.percent, 0) > 99) {
      ctx.addIssue({
        code: 'custom',
        path: ['flag', 'variants'],
        message: 'variant percents must sum to 99 or less so control keeps a share',
      });
    }
    if (plan.metric.event.startsWith('$')) {
      ctx.addIssue({ code: 'custom', path: ['metric', 'event'], message: 'event names starting with $ are reserved' });
    }
  });

export function parsePlan(input) {
  const result = planSchema.safeParse(input);
  if (!result.success) {
    const issues = result.error.issues.map((i) => `- ${i.path.join('.') || 'plan'}: ${i.message}`);
    throw new Error(`Invalid experiment plan:\n${issues.join('\n')}`);
  }
  return result.data;
}

export const controlPercent = (plan) => 100 - plan.flag.variants.reduce((sum, v) => sum + v.percent, 0);

// Metric direction as Flagsmith stores it, derived from the plan's goal.
export const metricDirection = (goal) => (goal === 'increase' || goal === 'not_decrease' ? 'up' : 'down');

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((k) => [k, canonical(value[k])]));
  }
  return value;
}

// Stable id for any action a human must approve. Any change to the action changes the id.
export function actionId(action) {
  return createHash('sha256').update(JSON.stringify(canonical(action))).digest('hex').slice(0, 12);
}

const GOAL_TEXT = {
  increase: 'should increase',
  decrease: 'should decrease',
  not_increase: 'must not increase (guardrail)',
  not_decrease: 'must not decrease (guardrail)',
};

export function renderPlan(plan) {
  const lines = [
    `Experiment: ${plan.name}`,
    `Hypothesis: ${plan.hypothesis}`,
    `Flag:       ${plan.flag.name}`,
    `  control   "${plan.flag.control}"  ${controlPercent(plan)}%`,
    ...plan.flag.variants.map((v) => `  ${v.key.padEnd(9)} "${v.value}"  ${v.percent}%`),
    `Metric:     ${plan.metric.name} = ${plan.metric.aggregation} of event "${plan.metric.event}", ${GOAL_TEXT[plan.metric.goal]}`,
    `Enrolment:  ${plan.rollout_percent}% of identified users`,
  ];
  return lines.join('\n');
}
