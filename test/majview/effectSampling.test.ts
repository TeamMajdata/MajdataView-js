import { describe, expect, it } from 'vitest';
import clips from '../../src/core/generated/effects.json';
import { sampleEffectSprite, sampleHold, sampleJudge } from '../../src/core/effectSampling.js';

// Reference values from Unity 6000.3.17f1 Animator.Update at 120, 144 and
// 240 Hz. Times below are in the clips' 60 Hz units, including subframes.
describe('Game effect curves', () => {
  it('bakes weighted pop keys but uses the original fade tangents and stepped shine', () => {
    expect(sampleJudge(clips.judge, 0.5)![0]).toBeCloseTo(1.170313, 5);
    expect(sampleJudge(clips.judgeBreak, 3.5)![0]).toBeCloseTo(1.010937, 5);
    const [, alpha, shine] = sampleJudge(clips.judgeBreak, 10.5)!;
    expect(alpha).toBeCloseTo(0.980324, 5);
    expect(shine).toBe(alpha);
    expect(sampleJudge(clips.judgeBreak, 12)![2]).toBe(0);
    expect(sampleJudge(clips.judgeBreak, 14.5)![2]).toBeCloseTo(0.1562501, 5);
    expect(sampleJudge(clips.judge, 14.5)![2]).toBe(0);
    expect(sampleJudge(clips.judgeBreak, (1 + 2 / 60 - 1) * 60)![2]).toBe(1);
  });

  it('composes tap and break child positions with rotating parents', () => {
    expect(sampleEffectSprite(clips.tap, 0.5, 0)![4]).toBeCloseTo(0.03254816, 6);
    const [, x, y, turn, sx, sy, alpha] = sampleEffectSprite(clips.tap, 5.5, 1)!;
    expect(x).toBeCloseTo(-42.4376, 3);
    expect(y).toBeCloseTo(-30.15416, 3);
    expect(turn).toBeCloseTo(-Math.PI / 2, 6);
    expect(sx).toBeCloseTo(0.3705818, 5);
    expect(sy).toBe(sx);
    expect(alpha).toBeCloseTo(0.999384, 5);
    const part = sampleEffectSprite(clips.tap, 16.25, 3)!;
    expect(part[1]).toBeCloseTo(39.92174, 3);
    expect(part[2]).toBeCloseTo(34.21881, 3);
    expect(part[6]).toBeCloseTo(0.88637, 5);
  });

  it('preserves the short Great expansion and Good reversal between whole frames', () => {
    expect(sampleEffectSprite(clips.great, 5, 1)![4]).toBe(0);
    expect(sampleEffectSprite(clips.great, 5.25, 1)![4]).toBeCloseTo(0.05585989, 5);
    const good = sampleEffectSprite(clips.good, 9.5, 2)!;
    expect(good[1]).toBeCloseTo(0.1758218, 3);
    expect(good[2]).toBeCloseTo(60.22641, 3);
    expect(good[4]).toBeCloseTo(0.6977186, 5);
  });

  it('distinguishes touch star and circle interpolation and scales both feedback rings', () => {
    const ring = sampleEffectSprite(clips.touch, 0.5, 0)!;
    const star = sampleEffectSprite(clips.touch, 0.5, 5)!;
    expect(ring[4]).toBeCloseTo(0.1012, 6);
    expect(star[4]).toBeCloseTo(0.001513672, 6);
    expect(star[6]).toBeCloseTo(0.9959907, 6);
    expect(star[6]).toBe(ring[6]);
    expect(sampleEffectSprite(clips.feedback, 0.5, 0)![4]).toBeCloseTo(0.004770408, 6);
    expect(sampleEffectSprite(clips.feedback, 5.5, 1)![4]).toBeCloseTo(0.00559375, 6);
  });

  it('samples firework colors, ray scale and material alpha independently', () => {
    expect(sampleEffectSprite(clips.fire, 7 * 60 / 144, 1)![7]).toBe(0xffcbcb);
    expect(sampleEffectSprite(clips.fire, 6, 2)![4]).toBe(0);
    const rays = sampleEffectSprite(clips.fire, 6.5, 2)!;
    expect(rays[0]).toBe('firework_new');
    expect(rays[4]).toBeCloseTo(0.07910178, 5);
    expect(rays[6]).toBeCloseTo(0.589, 6);
    const faded = sampleEffectSprite(clips.fire, 55.5, 2)!;
    expect(faded[3]).toBeCloseTo(2 * Math.PI - 5.364873, 5);
    expect(faded[4]).toBeCloseTo(4.039921, 4);
    expect(faded[6]).toBeCloseTo(0.2856655, 5);
    expect(sampleEffectSprite(clips.fire, 79.5, 2)![6]).toBeCloseTo(0.0001754165, 5);
  });

  it('evaluates particle size and the byte gradient at the original fractional age', () => {
    const [scale, alpha] = sampleHold(0.04305533 * 60)!;
    expect(scale).toBeCloseTo(0.4604775, 6);
    expect(alpha).toBe(249 / 255);
    expect(clips.fps / clips.hold.rate).toBe(6);
    expect(sampleHold(12)![1]).toBe(79 / 255);
  });

  it('uses bounded, stateless samples and a reusable output array', () => {
    const out: unknown[] = [];
    for (const [clip, end] of [
      [clips.tap, 25], [clips.great, 21], [clips.good, 24], [clips.touch, 19],
      [clips.feedback, 21], [clips.fire, 80],
    ] as const) {
      expect(sampleEffectSprite(clip, end - 0.25, 0, out)).toBe(out);
      expect(sampleEffectSprite(clip, end, 0, out)).toBeNull();
      expect(sampleEffectSprite(clip, -1e-10, 0, out)).toBeNull();
      expect(sampleEffectSprite(clip, 0, clip.sprites.length, out)).toBeNull();
      expect(sampleEffectSprite(clip, 0, 0, out)).toEqual(sampleEffectSprite(clip, 0, 0));
    }
    expect(sampleJudge(clips.judge, 5, out)).toEqual([1, 1, 0]);
    expect(sampleHold(5, out)).toEqual(sampleHold(5));
    expect(sampleJudge(clips.judge, 16)).toBeNull();
    expect(sampleHold(18)).toBeNull();
  });
});
