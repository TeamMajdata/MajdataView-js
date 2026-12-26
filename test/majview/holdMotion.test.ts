import { describe, expect, it, vi } from 'vitest';
import { sprites } from '../../skin/atlas.json';
import { autoNote } from '../../src/core/autoNotes';
import { hasHoldEffect, heldAt } from '../../src/core/effects.js';
import { drawLaneNote } from '../../src/core/laneMotion.js';
import { indexReplay, type ReplayJudgement } from '../../src/core/replay';
import { judgeNotes } from '../../src/core/replayNotes';
import { displayIndex } from '../../src/core/timeline.js';
import { drawTouch } from '../../src/core/touchMotion.js';

vi.mock('pixi.js', () => ({}));

const settings = { NoteSpeed: 75, TouchSpeed: 75 };
const note = (kind: string, time: number, length: number) =>
  ({ kind, time, end: time + length, area: 'B', lane: 1, speed: 1, brk: true });

describe('Game shared HoldEffectDisplayer', () => {
  // GameplayRig, 120 Hz. Each Hold and each TouchHold pair shares a slot.
  // When a later hold enters BodyCheck after a reset it can light up again.
  it.each([
    [2, 1.5, [[121, 360]], [[121, 360]]],
    [1, 1.95, [[121, 240], [246, 354]], [[121, 240], [264, 354]]],
    [1, 1.75, [[121, 240]], [[121, 330]]],
    [1, 1.9, [[121, 348]], [[121, 240], [258, 348]]],
  ] as const)('matches both effect slots for %s s holds with the second head at %s s', (length, second, lane, touch) => {
    for (const kind of ['hold', 'touchHold']) {
      const notes = [note(kind, 1, length), note(kind, second, length)].map((n) => ({
        ...n, judgement: autoNote(n, 120),
      }));
      const entries = displayIndex(notes, settings, 120, true);
      const spans = kind === 'hold' ? lane : touch;
      const actual = [], expected = [];
      for (let frame = 435; frame >= 0; frame--) {
        const time = frame / 120;
        actual.push(entries.filter((e: { n: object }) => heldAt(e.n, time) && hasHoldEffect(e, time)).length);
        expected.push(Number(spans.some(([start, end]) => frame >= start && frame < end)));
      }
      expect(actual).toEqual(expected);
    }
  });

  it.each(['hold', 'touchHold'])('restores a shared %s pulse only on a new press', (kind) => {
    const first = note(kind, 1, 1), second = note(kind, 1.5, 2);
    const result = (time: number, held: ReplayJudgement['held']) => ({ time, headTime: 1, grade: 7, held });
    const entries = displayIndex([
      { ...first, judgement: result(2, [{ start: 1, end: 2 }]) },
      { ...second, judgement: result(3.5, [{ start: 1.5, end: 2.4 }, { start: 2.7, end: 3.5 }]) },
    ], settings);
    expect(hasHoldEffect(entries[1], 2.75)).toBe(true);
    expect(hasHoldEffect(entries[1], 2.3)).toBe(false);
    expect(hasHoldEffect(entries[1], 1.7)).toBe(false);
    expect(hasHoldEffect(entries[0], 1.7)).toBe(true);
  });
});

describe('Hold body material updates', () => {
  it.each([['hold', 128, 0.31], ['touchHold', 8, 0.46]] as const)(
    'keeps the initial Break material when release grace covers every %s body check', (kind, inputId, length) => {
      const n = note(kind, 1, length);
      const replay = indexReplay([{ inputId, time: 1, state: 1 }, { inputId, time: 1.05, state: 0 }], 60);
      const judgement = judgeNotes([n], replay).get(n)!;
      expect(judgement.bodyTime).toBeNull();
      const [entry] = displayIndex([{ ...n, judgement }], settings, 60);
      const layer = () => ({ draw: vi.fn() });
      const skin = { ...sprites, holdSlices: { hold_break: { middle: 84 }, hold_break_on: { middle: 84 } } };
      const board = { settings, skin, chart: { replay }, effects: layer(), holdBorders: layer(),
        touches: layer(), lines: layer(), notes: layer() };
      const time = n.end - 0.1;
      if (kind === 'hold') {
        drawLaneNote(board, entry.n, time, entry.speed, entry);
        expect(board.notes.draw.mock.calls.map(([key]) => key)).toContain('hold_breakTop');
      } else {
        drawTouch(board, entry.n, time, new Map(), entry);
        expect(board.touches.draw.mock.calls[0][9]).toBeDefined();
      }
    },
  );
});
