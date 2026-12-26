import { describe, expect, it } from 'vitest';
import { compileChart } from '../../src/core/simai.js';
import { withAutoplay, withReplay } from '../../src/core/replayChart';
import { indexReplay } from '../../src/core/replay';
import { chartStart, gameFrameRate, hanabiTimeline, scoreTimeline, soundEvents } from '../../src/core/timeline.js';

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

  it('keeps distinct judgment requests on consecutive updates, including fractional rates', () => {
    const dense = compileChart({ first: 1.007, inote_1: '(120){#0.018}1,2,3,4,5,6,7,8,' }, 0);
    const preview = withAutoplay(dense);
    expect(soundEvents(preview).filter((e) => e.name === 'judge').map((e) => e.time))
      .toEqual(Array.from({ length: 8 }, (_, i) => (60 + i) / 60));
    for (const fps of [59.94, 60, 120, 144, 240]) {
      const notes = [144, 145, 145, 146].map((frame) => ({
        kind: 'tap', time: frame / fps, end: frame / fps, judgement: { time: frame / fps, grade: 7 },
      }));
      const events = soundEvents({ notes, replay: { frameRate: fps } });
      expect(events.filter((e) => e.name === 'judge').map((e) => e.time))
        .toEqual([144 / fps, 145 / fps, 146 / fps]);
    }
  });

  it('plays a short Hold tail even when the chart has no second Answer sound', () => {
    const preview = withAutoplay(compileChart({ first: 2.5, inote_1: '(120){4}1h[#0.01],' }, 0), 120);
    const events = soundEvents(preview);
    expect(events.filter((e) => e.name === 'answer').map((e) => e.time)).toEqual([2.5]);
    expect(events.filter((e) => e.name === 'judge').map((e) => e.time)).toEqual([298 / 120, 302 / 120]);
  });

  it('plays the riser from an early TouchHold head through the sampled short tail', () => {
    const chart = compileChart({ first: 2.5, inote_1: '(120){4}Ch[#0.01],' }, 0);
    const inputs = indexReplay([
      { inputId: 16, state: 1, time: 2.4 }, { inputId: 16, state: 0, time: 2.6 },
    ], 120);
    const events = soundEvents(withReplay(chart, inputs));
    expect(events.find((e) => e.name === 'touchHold_riser')).toEqual({
      name: 'touchHold_riser', time: 288 / 120, length: (302 / 120) - (288 / 120),
    });
    expect(events.filter((e) => e.name === 'answer')).toHaveLength(1);
  });

  it('keeps the first early head audible when it precedes the first clock tick', () => {
    const fragment = withAutoplay(compileChart({ inote_1: '1,' }, 0));
    expect(chartStart(fragment)).toBe(-1 / 60);
    const hold = withAutoplay(compileChart({ first: -2, inote_1: '(120){4}1h[2:1],' }, 0));
    expect(chartStart(hold)).toBe(-121 / 60);
    expect(soundEvents(hold)[0]).toMatchObject({ name: 'judge', time: -121 / 60 });
  });
});
