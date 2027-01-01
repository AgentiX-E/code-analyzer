// @code-analyzer/intelligence — motion as a bounded, deterministic plan
//
// **Motion is a pacing device, not decoration.** The meta-analysis (Berney & Bétrancourt 2016) finds animation helps
// when it is system-paced and carries the relation; the constraint set is SeeCode's: CSS only, at most twelve steps,
// and a settling time that is a formula rather than taste. `settle = (steps + 1) * stagger + draw` with
// `stagger = min(420, round(5200 / steps))` and `draw = min(640, stagger + 200)`, which is 6,080 ms at twelve steps.
// Reduced motion and print are forced to the end frame by a stylesheet, and every animation is driven by a
// `data-step` attribute so the browser owns the schedule.

import type { MotionPreset } from './spec.js';

/** One motion plan: preset, clamped step count and the four timings in milliseconds. */
export interface MotionPlan {
  readonly preset: MotionPreset;
  readonly steps: number;
  readonly staggerMs: number;
  readonly enterMs: number;
  readonly drawMs: number;
  readonly settleMs: number;
}

export const MAX_MOTION_STEPS = 12;
export const MOTION_ENTER_MS = 520;
export const MOTION_MAX_STAGGER_MS = 420;
export const MOTION_STAGGER_BASE_MS = 5200;
export const MOTION_MAX_DRAW_MS = 640;
export const MOTION_SETTLE_CEILING_MS = 6500;

/** The twelve keyframes every preset draws from. */
export const MOTION_KEYFRAMES: readonly string[] = [
  'in',
  'fade',
  'draw',
  'grow-x',
  'grow-y',
  'wipe',
  'pop',
  'token',
  'pulse',
  'lift',
  'drop',
  'marching-dash',
];

const KEYFRAME_BODIES: Readonly<Record<string, string>> = {
  in: 'from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}',
  fade: 'from{opacity:0}to{opacity:1}',
  draw: 'from{stroke-dashoffset:var(--m-dash,120)}to{stroke-dashoffset:0}',
  'grow-x': 'from{transform:scaleX(0)}to{transform:scaleX(1)}',
  'grow-y': 'from{transform:scaleY(0)}to{transform:scaleY(1)}',
  wipe: 'from{clip-path:inset(0 100% 0 0)}to{clip-path:inset(0 0 0 0)}',
  pop: '0%{transform:scale(.86)}60%{transform:scale(1.04)}100%{transform:scale(1)}',
  token: 'from{opacity:0;stroke-dashoffset:80}to{opacity:1;stroke-dashoffset:0}',
  pulse: '0%,100%{opacity:1}50%{opacity:.35}',
  lift: 'from{transform:translateY(0)}to{transform:translateY(-3px)}',
  drop: 'from{transform:translateY(-6px);opacity:0}to{transform:translateY(0);opacity:1}',
  'marching-dash': 'to{stroke-dashoffset:-16}',
};

const PRESET_ANIMATION: Readonly<Record<Exclude<MotionPreset, 'none'>, string>> = {
  reveal: 'm-in',
  trace: 'm-draw',
  step: 'm-pop',
  loop: 'm-in',
};

/** Compute the motion plan. `none` has zero timings; every other preset settles within 6.5 s by construction. */
export function motionPlan(preset: MotionPreset, stepCount: number): MotionPlan {
  const steps = Math.min(MAX_MOTION_STEPS, Math.max(1, Math.trunc(stepCount)));
  if (preset === 'none') {
    return { preset, steps, staggerMs: 0, enterMs: 0, drawMs: 0, settleMs: 0 };
  }
  const staggerMs = Math.min(MOTION_MAX_STAGGER_MS, Math.round(MOTION_STAGGER_BASE_MS / steps));
  const drawMs = Math.min(MOTION_MAX_DRAW_MS, staggerMs + 200);
  return {
    preset,
    steps,
    staggerMs,
    enterMs: MOTION_ENTER_MS,
    drawMs,
    settleMs: (steps + 1) * staggerMs + drawMs,
  };
}

/** The CSS for a plan: timing variables, the twelve keyframes and the preset's animation binding. */
export function motionStylesheet(plan: MotionPlan): string {
  const keyframes = MOTION_KEYFRAMES.map(
    (name) => `@keyframes m-${name}{${KEYFRAME_BODIES[name] as string}}`,
  ).join('\n');
  const preset =
    plan.preset === 'none'
      ? ''
      : `[data-motion="${plan.preset}"] [data-step]{animation-name:${PRESET_ANIMATION[plan.preset]};animation-duration:var(--m-enter);animation-fill-mode:both;animation-delay:calc((var(--step, 1) - 1) * var(--m-stagger))}`;
  return `:root{--m-stagger:${plan.staggerMs}ms;--m-enter:${plan.enterMs}ms;--m-draw:${plan.drawMs}ms}\n${keyframes}\n${preset}`;
}

/**
 * The stylesheet that forces the end frame: reduced motion and print disable every animation and transition. The
 * product also removes inline motion under `Still`; this rule is the floor that no preset can override.
 */
export function reducedMotionStylesheet(): string {
  return [
    '@media (prefers-reduced-motion: reduce){*,*::before,*::after{animation:none!important;transition:none!important}}',
    '@media print{*,*::before,*::after{animation:none!important;transition:none!important}}',
  ].join('\n');
}
