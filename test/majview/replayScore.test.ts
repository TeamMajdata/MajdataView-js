import { describe, expect, it } from 'vitest';
import { indexReplay } from '../../src/core/replay';
import { withReplay } from '../../src/core/replayChart';
import { createScoreAccumulator, displayedDeluxe, replayAccuracy } from '../../src/core/replayScore';
import { compileChart } from '../../src/core/simai.js';
import { scoreAt, scoreTimeline, upperBound } from '../../src/core/timeline.js';

describe('replay scoring (MajdataPlay ObjectCounter)', () => {
  it.each([
    [0, 500], [1, 1000], [2, 1500], [3, 500],
  ])('weights ordinary category %i at every grade', (category, full) => {
    const fractions = [0, 0.5, 0.8, 0.8, 0.8, 1, 1, 1, 1, 1, 0.8, 0.8, 0.8, 0.5, 0];
    fractions.forEach((fraction, grade) => {
      expect(createScoreAccumulator()(category, grade)).toMatchObject({
        base: full * fraction, classicBonus: 0, deluxeBonus: 0,
      });
    });
  });

  it.each([
    [7, 104, 101], [8, 102, 100.75], [9, 100, 100.5],
    [10, 80, 80.4], [11, 60, 60.4], [12, 50, 50.4], [13, 40, 40.3], [14, 0, 0],
  ])('applies separate FiNALE and DX break bonuses for grade %i and its mirror', (grade, classic, deluxe) => {
    for (const g of [grade, 14 - grade]) {
      const score = createScoreAccumulator()(4, g);
      expect(replayAccuracy(score, [0, 0, 0, 0, 1])).toEqual({ classic, deluxe });
    }
  });

  it('keeps combo on Good, resets on Miss and TooFast and preserves snapshots for seeks', () => {
    const add = createScoreAccumulator();
    const grades = [7, 9, 3, 13, 0, 7, 14];
    const history = grades.map((grade) => add(0, grade));
    expect(history.map((score) => score.combo)).toEqual([1, 2, 3, 4, 0, 1, 0]);
    expect(history.map((score) => score.dxScore)).toEqual([3, 5, 6, 6, 6, 9, 9]);
    expect(replayAccuracy(history[1], [7, 0, 0, 0, 0])).toEqual({ classic: 200 / 7, deluxe: 200 / 7 });
    expect(createScoreAccumulator()(0, 7)).toEqual(history[0]);
  });

  it('distinguishes the uploaded combo state from the current and maximum streaks', () => {
    const add = createScoreAccumulator();
    // GetPlayRecord checks only the Break subset for theoretical scores.
    const snapshots = [
      add(0, 7), add(0, 5), add(4, 7), add(4, 8), add(1, 10), add(2, 1), add(3, 14), add(0, 7),
    ];
    expect(snapshots.map((s) => s.comboState)).toEqual([3, 3, 4, 3, 2, 1, 0, 0]);
    expect(snapshots.at(-1)).toMatchObject({ combo: 1, maxCombo: 6, dxScore: 14 });
    expect(scoreAt([], 0)).toMatchObject({ combo: 0, maxCombo: 0, comboState: 0 });
  });

  it('uses full chart totals at every prefix and shares a single DX bonus point across breaks', () => {
    const add = createScoreAccumulator();
    const totals = [1, 1, 1, 1, 2];
    const first = add(4, 7);
    add(0, 7);
    add(1, 7);
    add(2, 7);
    add(3, 7);
    const last = add(4, 6);
    expect(replayAccuracy(first, totals)).toEqual({ classic: 2600 / 85, deluxe: 2500 / 85 + 0.5 });
    expect(replayAccuracy(last, totals)).toEqual({ classic: 8650 / 85, deluxe: 100.875 });
    expect(replayAccuracy(undefined, totals)).toEqual({ classic: 0, deluxe: 0 });
    expect(replayAccuracy(undefined, [0, 0, 0, 0, 0])).toEqual({ classic: 0, deluxe: 0 });
  });

  it('preserves the exact rate while displaying the Mono counter at a recurring decimal boundary', () => {
    const add = createScoreAccumulator();
    add(4, 2);
    add(4, 2);
    const score = add(4, 2), totals = [0, 0, 0, 0, 7];
    const { deluxe } = replayAccuracy(score, totals);
    expect(deluxe).toBe(21.6);
    expect(displayedDeluxe(deluxe, score, totals)).toBe(215999);
    expect(displayedDeluxe(0, undefined, totals)).toBe(0);
    const perfect = createScoreAccumulator()(4, 7);
    expect(displayedDeluxe(101, perfect, [0, 0, 0, 0, 1])).toBe(1010000);
  });
});

describe('score timeline', () => {
  it('visits a later slow slide first when both time out on the same frame', () => {
    const chart = compileChart({ first: 1, inote_1: '(120){4}1?-3[2:1],<HS*0.25>5?-7[4:1],E' }, 0);
    const inputs = indexReplay([{ inputId: 9, time: 1.8, state: 1 }, { inputId: 9, time: 2, state: 0 }], 120);
    const { notes } = withReplay(chart, inputs);
    const scores = scoreTimeline(notes);
    // Game frame 373 visits the slow Miss before the first path's LateGood.
    expect(scores.map((e: { index: number; time: number; score: { combo: number } }) =>
      [e.index, e.time, e.score.combo])).toEqual([[1, 373 / 120, 0], [0, 373 / 120, 1]]);
  });

  it('counts a folded slide in one burst before a simultaneous miss on another path', () => {
    const chart = compileChart({ first: 1, inote_1: '(120){4}1?-5[4:1]/2?-6[4:1]/1?-5[4:1],E' }, 0);
    // A1, B1, C and B5 leave only the final A5 unpressed on both copies.
    const inputs = indexReplay([0, 8, 16, 12].flatMap((inputId, i) => [
      { inputId, time: 1.5 + i / 10, state: 1 as const },
      { inputId, time: 1.56 + i / 10, state: 0 as const },
    ]), 60);
    const { notes } = withReplay(chart, inputs);
    const scores = scoreTimeline(notes);
    const at = (frame: number) => scoreAt(scores, upperBound(scores, frame / 60, (e: { time: number }) => e.time));
    expect(at(156).counts).toEqual([0, 0, 0, 0, 0]);
    // SlideBase.End reports LateGood with Multiple=2, then Miss with Multiple=1.
    expect(at(157)).toMatchObject({ counts: [0, 0, 3, 0, 0], combo: 0, maxCombo: 2, dxScore: 0, comboState: 0 });
    expect(at(157).deluxe).toBeCloseTo(100 / 3);
  });

  it('uses the actual report order when a recycled lane slot finishes before a simultaneous miss', () => {
    const scores = scoreTimeline([
      { kind: 'star', judgement: { time: 13, grade: 0, order: 2 } },
      { kind: 'tap', judgement: { time: 13, grade: 7, order: 1 } },
    ]);
    expect(scores[0].index).toBe(1);
    expect(scoreAt(scores, 1)).toMatchObject({ combo: 1, dxScore: 3 });
    expect(scoreAt(scores, 2)).toMatchObject({ combo: 0, dxScore: 3 });
  });

  it('applies same-time misses in Game updater order, independent of the scoring category', () => {
    // A long note can appear first in the chart but end together with a new tap.
    const scores = scoreTimeline([
      { kind: 'touchHold', judgement: { time: 2, grade: 7 } },
      { kind: 'touch', judgement: { time: 2, grade: 7 } },
      { kind: 'slide', judgement: { time: 2, grade: 7 } },
      { kind: 'hold', judgement: { time: 2, grade: 0 } },
      { kind: 'star', brk: true, judgement: { time: 2, grade: 7 } },
    ]);
    // ObjectCounter after TapDrop, HoldDrop, SlideBase, TouchDrop and TouchHoldDrop.
    const snapshots = [1, 2, 3, 4, 5].map((count) => scoreAt(scores, count));
    expect(snapshots.map(({ combo, dxScore }) => [combo, dxScore])).toEqual([
      [1, 3], [0, 3], [1, 6], [2, 9], [3, 12],
    ]);
    expect(scoreAt(scores, 5)).toMatchObject({ counts: [0, 2, 1, 1, 1], combo: 3, dxScore: 12 });
  });

  it('settles all results at the actual input time and restores combo when seeking backwards', () => {
    const scores = scoreTimeline([
      { kind: 'tap', end: 1, judgement: { time: 1.15, grade: 0 } },
      { kind: 'touch', end: 1.1, judgement: { time: 1, grade: 7 } },
      { kind: 'star', end: 1.1, judgement: { time: 1, grade: 7 } },
      { kind: 'slide', end: 2, judgement: { time: 2.1, grade: 7 } },
    ]);
    const at = (t: number) => scoreAt(scores, upperBound(scores, t, (e: { time: number }) => e.time));
    expect(at(0.99)).toMatchObject({ combo: 0, dxScore: 0, deluxe: 0 });
    expect(at(1.15)).toMatchObject({ combo: 0, dxScore: 6, counts: [2, 0, 0, 1, 0] });
    expect(at(2.1)).toMatchObject({ combo: 1, dxScore: 9, deluxe: 500 / 6 });
    expect(at(1)).toMatchObject({ combo: 2, dxScore: 6, counts: [1, 0, 0, 1, 0] });
  });

  it('keeps automatic previews perfect, including touch notes on the beat', () => {
    const scores = scoreTimeline([{ kind: 'touch', end: 1 }, { kind: 'hold', brk: true, end: 2 }]);
    expect(scores[0].time).toBe(1);
    expect(scoreAt(scores, 2)).toMatchObject({ combo: 2, classic: 310 / 3, deluxe: 101 });
  });
});
