import { describe, expect, it } from 'vitest';
import { autoNote } from '../../src/core/autoNotes';

const tap = { kind: 'tap', time: 2.5, end: 2.5 };
const hold = { ...tap, kind: 'hold', end: 3.5 };
const touchHold = { ...hold, kind: 'touchHold' };

describe('Game Enable autoplay', () => {
  // MajdataPlay 72f365c26, Modern, no offsets. Frame numbers from the C#
  // OnPreUpdate methods, sampling the music clock at frame / fps.
  it.each([
    // fps, head, hold rings, tail, Tap mine, Tap with Timing = 80 s
    [60, 149, 151, 210, 154, 4800],
    [120, 298, 301, 420, 307, 9599],
    [144, 358, 361, 504, 368, 11518],
    [240, 596, 601, 840, 613, 19197],
  ])('reproduces the head, feedback and End frames at %i Hz', (fps, head, rings, tail, mine, late) => {
    for (const kind of ['tap', 'star', 'touch']) {
      expect(autoNote({ ...tap, kind }, fps)).toEqual({ time: head / fps, grade: 7 });
      const avoided = autoNote({ ...tap, kind, mine: true }, fps);
      expect(avoided).toEqual({ time: (kind === 'touch' ? rings : mine) / fps, grade: 7 });
    }
    // Float subtraction at 80 s pushes the comparison across the 16.667 ms boundary.
    expect(autoNote({ kind: 'tap', time: 80, end: 80 }, fps).time).toBe(late / fps);

    const expected = {
      time: tail / fps, grade: 7, headTime: head / fps, headGrade: 7,
      held: [{ start: rings / fps, end: tail / fps }],
    };
    expect(autoNote(hold, fps)).toEqual(expected);
    expect(autoNote(touchHold, fps)).toEqual({ ...expected, riserStart: (head + 1) / fps });
    expect(autoNote({ ...hold, mine: true }, fps)).toEqual({
      ...expected, headTime: mine / fps, held: [{ start: mine / fps, end: tail / fps }],
    });
    expect(autoNote({ ...touchHold, mine: true }, fps)).toEqual({ ...expected, held: [] });
  });

  it('keeps the head frame and omits zero-length rings and risers on short holds', () => {
    for (const kind of ['hold', 'touchHold']) {
      expect(autoNote({ kind, time: 80, end: 80 }, 60)).toEqual({
        headTime: 80, time: 4801 / 60, grade: 7, headGrade: 7, held: [],
      });
    }
    expect(autoNote({ ...touchHold, end: 2.502 }, 120)).toEqual({
      headTime: 298 / 120, riserStart: 299 / 120, time: 301 / 120, grade: 7, headGrade: 7, held: [],
    });
    expect(autoNote({ ...hold, end: 2.502, mine: true }, 120)).toEqual({
      headTime: 307 / 120, time: 307 / 120, grade: 7, headGrade: 7, held: [],
    });
  });

  it('tests remaining time using the separately rounded timing and length', () => {
    const result = autoNote({ ...hold, end: 2.5 + 1 / 60 }, 60);
    expect(result.time).toBe(152 / 60);
    expect(result.held).toEqual([{ start: 151 / 60, end: 152 / 60 }]);
  });

  it('runs MineHeadCheck before TouchHold autoplay on a frame already past the head', () => {
    const note = { ...touchHold, time: 2.53 };
    expect(autoNote({ ...note, mine: true }, 30)).toEqual({
      headTime: 76 / 30, time: 3.5, grade: 7, headGrade: 7, held: [{ start: 76 / 30, end: 3.5 }],
    });
    expect(autoNote(note, 30).held).toEqual([{ start: 77 / 30, end: 3.5 }]);
  });

  it('can enter a checked hold body before the head check on a slow update', () => {
    const note = { ...hold, time: 136.425, end: 137.425 };
    expect(autoNote(note, 5).held).toEqual([{ start: 136.6, end: 137.6 }]);
    expect(autoNote({ ...note, end: 136.725 }, 5).held).toEqual([]);
  });
});
