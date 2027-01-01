import { describe, expect, it } from 'vitest';

import {
  MAX_MOTION_STEPS,
  MOTION_KEYFRAMES,
  MOTION_SETTLE_CEILING_MS,
  motionPlan,
  motionStylesheet,
  reducedMotionStylesheet,
} from '../diagram/motion.js';

describe('motion plans', () => {
  it('returns zero timings for the none preset', () => {
    const plan = motionPlan('none', 5);
    expect(plan).toEqual({
      preset: 'none',
      steps: 5,
      staggerMs: 0,
      enterMs: 0,
      drawMs: 0,
      settleMs: 0,
    });
    expect(motionStylesheet(plan)).not.toContain('[data-motion=');
  });

  it('clamps step counts to one and twelve and settles within 6.5 s for every preset', () => {
    expect(motionPlan('reveal', 0).steps).toBe(1);
    expect(motionPlan('reveal', -4).steps).toBe(1);
    expect(motionPlan('reveal', 99).steps).toBe(MAX_MOTION_STEPS);
    expect(motionPlan('reveal', 3.9).steps).toBe(3);
    for (const preset of ['reveal', 'trace', 'step', 'loop'] as const) {
      const plan = motionPlan(preset, 12);
      expect(plan.steps).toBe(12);
      expect(plan.staggerMs).toBe(420);
      expect(plan.enterMs).toBe(520);
      expect(plan.drawMs).toBe(620);
      expect(plan.settleMs).toBe(6080);
      expect(plan.settleMs).toBeLessThanOrEqual(MOTION_SETTLE_CEILING_MS);
      const small = motionPlan(preset, 3);
      expect(small.settleMs).toBe(4 * 420 + 620);
    }
  });

  it('writes the twelve keyframes and binds each preset to its animation', () => {
    expect(MOTION_KEYFRAMES).toHaveLength(12);
    for (const [preset, name] of [
      ['reveal', 'm-in'],
      ['trace', 'm-draw'],
      ['step', 'm-pop'],
      ['loop', 'm-in'],
    ] as const) {
      const css = motionStylesheet(motionPlan(preset, 6));
      expect(css).toContain('--m-stagger:420ms');
      expect(css).toContain('--m-enter:520ms');
      expect(css).toContain('--m-draw:620ms');
      expect(css).toContain(`[data-motion="${preset}"] [data-step]{animation-name:${name}`);
      for (const keyframe of MOTION_KEYFRAMES) {
        expect(css).toContain(`@keyframes m-${keyframe}{`);
      }
    }
  });

  it('forces the end frame under reduced motion and on print', () => {
    const css = reducedMotionStylesheet();
    expect(css).toContain('@media (prefers-reduced-motion: reduce)');
    expect(css).toContain('@media print');
    expect((css.match(/animation:none!important/g) ?? []).length).toBe(2);
  });
});
