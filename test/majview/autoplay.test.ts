import { describe, expect, it } from 'vitest';
import { compileChart } from '../../src/core/simai.js';
import { withAutoplay } from '../../src/core/replayChart';
import { gameFrameRate, hanabiTimeline, scoreTimeline, soundEvents } from '../../src/core/timeline.js';

function compile(token: string) {
  return compileChart({ first: 1, inote_1: '(120){4}' + token + ',' }, 0);
}

describe('autoplay preview clock', () => {
  it('keeps the source chart intact while all outcomes use the same frame clock', () => {
    const raw = compile('1/2h[2:1]/B3/4-8[2:1]');
    const preview = withAutoplay(raw, 120);
    expect(gameFrameRate(preview)).toBe(120);
    expect(gameFrameRate({ ...preview, replay: {} })).toBeUndefined();
    expect(raw.notes.every((n) => !n.judgement && n.time === 1)).toBe(true);
    expect(scoreTimeline(preview.notes).map((r: { time: number }) => r.time * 120)).toEqual([118, 118, 118, 240, 301]);
    expect(soundEvents(preview).filter((e) => e.name === 'answer').map((e) => e.time)).toEqual([1, 2]);
    expect(soundEvents(preview).find((e) => e.name === 'slide')?.time).toBe(182 / 120);
  });

  it('distinguishes TouchHold head SFX, sustained riser, release and visual firework', () => {
    const preview = withAutoplay(compile('Chf[2:1]'), 120);
    const events = soundEvents(preview);
    expect(events.filter((e) => e.name === 'judge').map((e) => e.time)).toEqual([118 / 120, 2]);
    expect(events.filter((e) => e.name === 'hanabi').map((e) => e.time)).toEqual([118 / 120, 2]);
    expect(events.find((e) => e.name === 'touchHold_riser')).toEqual({
      time: 119 / 120, name: 'touchHold_riser', length: 2 - 119 / 120,
    });
    expect(hanabiTimeline(preview.notes)).toEqual([expect.objectContaining({ area: 'C', time: 2 })]);
  });

  it('does not schedule a slide start on a path over before its first running update', () => {
    const preview = withAutoplay(compile('1-3[0##0.001]'));
    expect(soundEvents(preview).some((e) => e.name === 'slide')).toBe(false);
    expect(preview.notes.at(-1)?.judgement.time).toBe(63 / 60);
  });

  it('falls back to the default clock for unsupported automatic sample rates', () => {
    for (const rate of [NaN, -1, Infinity, 0, 1001]) {
      expect(gameFrameRate(withAutoplay(compile('1'), rate))).toBe(60);
    }
  });
});
