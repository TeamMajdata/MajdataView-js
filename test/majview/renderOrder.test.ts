import { describe, expect, it, vi } from 'vitest';
import { Board } from '../../src/core/renderer.js';
import { compileChart } from '../../src/core/simai.js';
import { withAutoplay } from '../../src/core/replayChart';
import { displayIndex, hanabiTimeline, scoreTimeline } from '../../src/core/timeline.js';

vi.mock('pixi.js', () => ({}));

const settings = { NoteSpeed: 75, TouchSpeed: 75 };
const base = { kind: 'tap', lane: 1, time: 1, end: 1, speed: 1 };
const sensor = { ...base, kind: 'touch', area: 'C', firework: true };
const hold = { ...sensor, kind: 'touchHold', end: 2, brk: true };

function board(notes: object[], classic = false) {
  const order: string[] = [];
  const capture = (n: { id: string }) => order.push(n.id);
  const target = Object.assign(Object.create(Board.prototype), {
    app: { render: vi.fn() }, visible: [], slideResults: [], layers: [],
    base: { draw: vi.fn() }, drawHanabi: vi.fn(), skin: {},
    touches: { draw: vi.fn() }, touchBorders: { draw: vi.fn() },
    laneNote: capture, slide: capture,
  });
  target.setChart({ notes, autoplayFrameRate: 60 }, { ...settings, SlideClassic: classic });
  return (time: number) => {
    order.length = 0;
    target.touchBorders.draw.mockClear();
    target.render(time);
    return { order: [...order], border: target.touchBorders.draw.mock.calls[0]?.[0] };
  };
}

describe('Game note and effect depth', () => {
  it('stacks folded star copies next to one another without reordering the source chart', () => {
    const { notes } = compileChart({ first: 1, inote_1: '(120){4}1-5[4:1]/5-1[4:1]/1-5[4:1],E' }, 0);
    const draw = board(notes.map((n, index) => ({ ...n, id: String(index) })));
    expect(draw(0.9).order).toEqual(['2', '4', '0', '3', '1']);
    expect(notes.map((n) => n.lane)).toEqual([1, 1, 5, 5, 1, 1]);
  });

  it('keeps loading order across HS changes, including folded slide heads', () => {
    // Later notes can enter their pools earlier at low HS.
    const draw = board([
      { ...base, id: 'star', kind: 'star' }, { ...base, id: 'tap' },
      { ...base, id: 'later', time: 1.1, end: 1.1, speed: 0.25 },
    ]);
    expect(draw(0.9).order).toEqual(['later', 'star', 'tap']);
  });

  it('registers Touch borders in appearance order independently of visible layer order', () => {
    const slow = { ...sensor, speed: 0.5, time: 1.1, end: 1.1 };
    const draw = board([hold, slow]);
    expect(draw(0.8).border).toBe('touch_break_border_2');
    expect(draw(0.4).border).toBeUndefined();
    expect(draw(0.8).border).toBe('touch_break_border_2');
    // A 1 ms offset puts both starts in one Game update. Touch registers first.
    const near = { ...sensor, time: 1.001, end: 1.001 };
    expect(board([hold, near])(0.8).border).toBe('touch_break_border_2');
    // One more millisecond moves the Touch to the following update.
    const next = { ...sensor, time: 1.002, end: 1.002 };
    expect(board([hold, next])(0.8).border).toBe('touchborder_02');
  });

  it('reverses track depth in Classic and always puts lower grades above better results', () => {
    const notes = [0, 7, 8, 5, 10, 1, 14].map((grade, index) => ({
      ...base, id: String(grade), kind: 'slide', time: 1 + index / 100, end: 2, judgement: { time: 2, grade },
    }));
    for (const classic of [false, true]) {
      const draw = board(notes, classic);
      const ids = notes.map((n) => n.id);
      expect(draw(1.7).order).toEqual(classic ? ids : ids.reverse());
      expect(draw(2.1).order).toEqual(['7', '5', '8', '10', '1', '14', '0']);
    }
  });

  it.each([
    ['1-5[2:1]/1-5[2:1]', 2, 1, 4],
    ['1-5[2:1]*-5[2:1]', 1, 2, 3],
    ['1?-5[2:1]/1?-5[2:1]', 0, 1, 2],
    ['1x-5[2:1]/1-5[2:1]', 2, 2, 4],
    ['1-5[2:1]b/1-5[2:1]', 2, 2, 4],
    ['1-5[2:1]/1-5[4:2]', 2, 2, 4],
    ['1Q939K1[2:1]/1Q939K1[2:1]', 2, 1, 4],
    ['1w5[2:1]/1w5[2:1]', 2, 1, 4],
  ] as const)('folds duplicate tracks and results without losing stars or combo on %s', (text, heads, tracks, total) => {
    const { notes } = withAutoplay(compileChart({ first: 1, inote_1: '(120){4}' + text + ',' }, 0));
    const draw = board(notes.map((n) => ({ ...n, id: n.kind })));
    expect(draw(0.9).order.filter((kind) => kind === 'star')).toHaveLength(heads);
    expect(draw(1.5).order.filter((kind) => kind === 'slide')).toHaveLength(tracks);
    expect(draw(2.6).order.filter((kind) => kind === 'slide')).toHaveLength(tracks);
    expect(scoreTimeline(notes).at(-1)?.score).toMatchObject({ combo: total, dxScore: total * 3 });
  });

  it('uses the first mine flag of the group, matching the Game folding key', () => {
    for (const [text, mine] of [['1-5m[2:1]/1-5[2:1]', true], ['1-5[2:1]/1-5m[2:1]', false]] as const) {
      const { notes } = compileChart({ first: 1, inote_1: '(120){4}' + text + ',' }, 0);
      const paths = notes.filter((n) => n.kind === 'slide');
      expect(paths[0]).toMatchObject({ mine, each: !mine });
      expect(paths[1]).toMatchObject({ mine, each: !mine, folded: true });
    }
  });

  it('uses NoteManager report order to replace same-frame bursts, labels and fireworks', () => {
    const late = { ...base, judgement: { time: 1, grade: 7, order: 2 } };
    const early = { ...base, judgement: { time: 1, grade: 4, order: 1 } };
    const entries = displayIndex([late, early], settings);
    expect(entries[0]).toMatchObject({ effectUntil: 1.8, textUntil: 1.8 });
    expect(entries[1]).toMatchObject({ effectUntil: 1, textUntil: 1 });
    const same = { ...sensor, time: 2, end: 2, area: 'D' };
    expect(hanabiTimeline([hold, same]).map((n: { area: string }) => n.area)).toEqual(['D', 'C']);
  });

  it('resets the lane burst but retains the label through a missed Hold head and body', () => {
    // GameplayRig at 120 Hz. A missed head starts clearing on frame 139.
    const tapAt = (f: number) => ({ ...base, time: f / 120, end: f / 120 });
    const missed = { ...base, kind: 'hold', end: 2, judgement: {
      headGrade: 0, headTime: 139 / 120, grade: 0, time: 2,
    } };
    const [before, , during, after] = displayIndex([tapAt(115), missed, tapAt(155), tapAt(243)], settings, 120);
    expect(before.effectUntil).toBe(139 / 120);
    expect(before.textUntil).toBe(155 / 120);
    expect(during.effectUntil).toBe(155 / 120);
    expect(during.textUntil).toBe(2);
    expect(after.effectUntil).toBeGreaterThan(after.n.time);
  });

  it('resets once on avoiding a mine and starts automatic Hold resets after the head frame', () => {
    const earlier = { ...base, time: 0.9, end: 0.9 };
    const later = { ...base, time: 1.1, end: 1.1 };
    const long = { ...base, kind: 'hold', end: 2 };
    const mine = { ...long, mine: true, judgement: { time: 2, grade: 7, headTime: 127 / 120, headGrade: 7 } };
    const [first, , last] = displayIndex([earlier, mine, later], settings, 120);
    expect(first.effectUntil).toBe(127 / 120);
    expect(last.effectUntil).toBeGreaterThan(later.end);
    const head = { ...long, judgement: { time: 2, grade: 7, headTime: 118 / 120, headGrade: 7 } };
    const [before, tail] = displayIndex([earlier, head], settings, 120, true);
    expect(before.effectUntil).toBe(119 / 120);
    expect(tail.effectUntil).toBeGreaterThan(2);
  });
});
