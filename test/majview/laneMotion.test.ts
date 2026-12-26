import { describe, expect, it, vi } from 'vitest';
import { sprites } from '../../skin/atlas.json';
import { bindEachLines, drawLaneNote } from '../../src/core/laneMotion.js';
import { laneAngle } from '../../src/core/geometry.js';
import { compileChart } from '../../src/core/simai.js';
import { indexReplay, type ReplayJudgement } from '../../src/core/replay';
import { withReplay } from '../../src/core/replayChart';

type Note = {
  kind: string; lane: number; time: number; end: number; judgement?: ReplayJudgement;
  mine?: boolean; brk?: boolean; ex?: boolean; each?: boolean;
};
const tap = { kind: 'tap', lane: 1, time: 1, end: 1 };
const hold = { ...tap, kind: 'hold', end: 2 };
const compile = (path: string): Note[] => compileChart({ first: 1, inote_1: '(120){4}' + path + ',' }, 0).notes;
const layer = () => ({ skin: sprites, draw: vi.fn() });
const holdSlices = Object.fromEntries(Object.keys(sprites).filter((key) => key.startsWith('hold'))
  .map((key) => [key, { middle: 84 }]));
const entry = { textUntil: Infinity, effectUntil: Infinity };

function render(n: Note, time: number, speed = 7.5, group = [n], frameRate?: number, scale = 1) {
  const board = {
    skin: { ...sprites, holdSlices }, settings: { TapScale: scale, HoldScale: scale },
    chart: { replay: { frameRate } }, eachLinks: bindEachLines(group),
    lines: layer(), eachLines: layer(), notes: layer(), effects: layer(), judges: layer(),
  };
  drawLaneNote(board, n, time, speed, entry);
  return {
    lines: board.lines.draw.mock.calls, links: board.eachLines.draw.mock.calls,
    notes: board.notes.draw.mock.calls, effects: board.effects.draw.mock.calls, judges: board.judges.draw.mock.calls,
  };
}

const radius = ([, x, y]: unknown[], lane = 1) =>
  Math.sin(laneAngle(lane)) * Number(x) - Math.cos(laneAngle(lane)) * Number(y);

describe('Game TapDrop and stars', () => {
  it('scales in place, shows the guide above 0.3 scale, then runs radially in all eight lanes', () => {
    expect(render(tap, 0).notes).toHaveLength(0);
    for (let lane = 1; lane <= 8; lane++) {
      const n = { ...tap, lane };
      const small = render(n, 0.1);
      expect(small.lines).toHaveLength(0);
      expect(radius(small.notes[0], lane)).toBeCloseTo(122.5);
      expect(small.notes[0][4]).toBeCloseTo(-1.95 * 0.265 + 1 - 0.265 * 1.225, 6);
      expect(render(n, 0.25).lines[0][4]).toBeCloseTo(1.225 / 4.8, 6);
      const moving = render(n, 0.6);
      expect(radius(moving.notes[0], lane)).toBeCloseTo(180);
      expect(moving.notes[0][3]).toBeCloseTo((lane - 0.5) * Math.PI / 4);
      expect(moving.notes[0][4]).toBe(1);
      expect(moving.lines[0][4]).toBeCloseTo(0.375);
    }
  });

  it('keeps reverse taps at full size through the centre until the actual result', () => {
    const late = { ...tap, judgement: { time: 1.15, grade: 0 } };
    expect(render(late, 0.69, -50).notes).toHaveLength(0);
    expect(radius(render(late, 0.97, -50).notes[0])).toBeCloseTo(630);
    const past = render(late, 1.12, -50);
    expect(radius(past.notes[0])).toBeCloseTo(-120);
    expect(past.notes[0][4]).toBe(1);
    expect(past.lines[0][4]).toBeCloseTo(0.25);
    expect(render(late, 1.15, -50).judges[0][0]).toBe('judge_text_miss');
    expect(render(late, 1.15, -50).notes).toHaveLength(0);
    expect(render(late, 1.12, -50)).toEqual(past);
  });

  it('uses the star skin and guide for forced and double stars, with co-rotating EX overlays', () => {
    const still = render(compile('1$')[0], 0.8);
    expect(still.notes[0][0]).toBe('star');
    expect(still.notes[0][3]).toBe(laneAngle(1));
    expect(still.lines[0][0]).toBe('starline');
    const rotating = render(compile('1$$x')[0], 0.8);
    expect(rotating.notes[0][3]).not.toBe(laneAngle(1));
    expect(rotating.notes[1][3]).toBe(rotating.notes[0][3]);
    expect(rotating.notes[1][7]).toBe(0xffffff);
    const double = render(compile('1x-3[8:1]*-5[4:1]/3')[0], 0.8);
    expect(double.notes.map((call) => call[0])).toEqual(['star_each_double', 'star_ex_double']);
    expect(double.notes[1][7]).toBe(0xfffe77);
    expect(render({ ...tap, ex: true }, 0.8).notes[1][7]).toBe(0xfface1);
  });

  it('uses regular guides for mines and the break guide for break mines', () => {
    for (const [n, line] of [[tap, 'normal'], [hold, 'normal'], [compile('1-3[4:1]')[0], 'starline']] as const) {
      expect(render({ ...n, mine: true }, 0.8).lines[0][0]).toBe(line);
      expect(render({ ...n, mine: true, brk: true }, 0.8).lines[0][0]).toBe('break');
    }
  });

  it('uses the same BreakMaterial clock for simultaneous highlights without tinting the EX overlay', () => {
    const time = Math.PI / 25 + 0.16 * Math.PI;
    const first = render({ ...tap, brk: true, ex: true }, time);
    const second = render({ ...tap, time: 0.9, end: 0.9, brk: true }, time);
    expect(first.notes[0][9]).toBeCloseTo(1.6 * 0.45);
    expect(first.notes[0][10]).toBeCloseTo(0.275);
    expect(second.notes[0].slice(9)).toEqual(first.notes[0].slice(9));
    expect(first.notes[1][7]).toBe(0xfffe77);
    expect(first.notes[1][9]).toBeUndefined();
  });
});

describe('Game EachLineBinding', () => {
  it('keeps one link on the second repeated head when a different star separates the copies', () => {
    const chart = compileChart({ first: 1, inote_1: '(120){4}1-5[4:1]/5-1[4:1]/1-5[4:1],E' }, 0);
    const { notes } = withReplay(chart, indexReplay([
      { inputId: 128, time: 0.95, state: 1 }, { inputId: 132, time: 1.03, state: 1 },
    ], 120));
    const copy = notes[4];
    const bindings = bindEachLines(notes);
    expect([...bindings.keys()]).toEqual([copy]);
    // The first head leaves on frame 114. The remaining pair lasts to 124.
    expect(render(copy, 123 / 120, 7.5, notes).links.map((c) => c[0])).toEqual(['eachline4']);
    expect(render(copy, 124 / 120, 7.5, notes).links).toHaveLength(0);
  });

  it('links every adjacent pair in folding order, using the first tap as distance provider', () => {
    const notes = compile('1-3[4:1]/4h[2:1]/6/7/5m');
    const provider = notes.find((n) => n.lane === 6)!;
    const binding = bindEachLines(notes);
    expect([...binding.keys()]).toEqual([provider]);
    const { links } = render(provider, 0.6, 7.5, notes);
    expect(links.map((call) => call[0])).toEqual(['eachline2', 'eachline1', 'eachline2']);
    expect(links.map((call) => call[3])).toEqual([3, 5, 6].map((lane) => lane * Math.PI / 4));
    for (const call of links) expect(call[4]).toBeCloseTo(0.375);
  });

  it('rotates the half circle from the second key and ends the entire binding on an early hit', () => {
    const notes = compile('1/5/8');
    notes[2].judgement = { time: 0.91, grade: 12 };
    expect(render(notes[0], 0.91, 7.5, notes).links).toHaveLength(0);
    const { links } = render(notes[0], 0.9, 7.5, notes);
    expect(links).toHaveLength(2);
    expect(links[0].slice(0, 4)).toEqual(['eachline4', 0, 0, Math.PI]);
    expect(render(notes[0], 0.9, -7.5, notes).links).toHaveLength(0);
  });

  it('starts a new binding at a repeated lane and keeps an all-hold binding until the first tail', () => {
    const notes = compile('1/2/2/5');
    expect([...bindEachLines(notes).keys()]).toEqual([notes[0], notes[2]]);
    const pair = compile('1h[4:2]/3h[4:1]');
    expect(render(pair[0], 1.4, 7.5, pair).links[0][4]).toBe(1);
    expect(render(pair[0], 1.5, 7.5, pair).links).toHaveLength(0);
  });

  it('keeps a late-spawned reverse curve at the inner radius while the taps run through it', () => {
    const pair = compile('1/3');
    for (const n of pair) n.judgement = { time: 1.15, grade: 0 };
    const t = 1 + 4 / 30;
    const frame = render(pair[0], t, -27, pair, 30);
    expect(frame.lines[0][4]).toBeCloseTo(0.25, 4);
    expect(frame.links[0][4]).toBeCloseTo(1.225 / 4.8, 6);
    expect(render(pair[0], t - 1 / 30, -27, pair, 30).links).toHaveLength(0);
  });
});

describe('Game HoldDrop', () => {
  it('starts with the 142 px scaling sprite, stretches only the middle and anchors both caps', () => {
    const scaling = render(hold, 0.25);
    expect(scaling.lines[0][4]).toBe(0.2552);
    expect(scaling.notes[1][5] / scaling.notes[0][4]).toBeCloseTo(26 / 84);
    for (const [time, center, height] of [[0.6, 151.25, 197.5], [1.5, 301.25, 497.5], [1.9, 442.5, 215]]) {
      const { notes } = render(hold, time);
      const body = notes.filter((call) => /(?:Top|Middle|Bottom)$/.test(call[0]));
      expect(radius(body[1])).toBeCloseTo(center);
      expect(radius(body[0]) - radius(body[2])).toBeCloseTo(height - 58);
      expect(body[1][5] * 84 + 116).toBeCloseTo(height);
      expect(render(hold, time, -7.5).notes).toEqual(notes);
    }
  });

  it('places the end marker under the body and scales its local offset with the sprite', () => {
    const n = { ...hold, mine: true, brk: true, ex: true };
    const { notes } = render(n, 1.9, 7.5, [n], undefined, 1.2);
    expect(notes[0][0]).toBe('hold_break_end');
    expect(radius(notes[0])).toBeCloseTo(405 - 1.75 * 1.2);
    expect(notes[0][4]).toBe(1.2);
    expect(notes.find((call) => call[0] === 'hold_exTop')?.[7]).toBe(0xfffe77);
    expect(render({ ...hold, mine: true }, 1.9).notes[0][0]).toBe('hold_end');
    expect(render({ ...hold, each: true }, 1.9).notes[0][0]).toBe('hold_each_end');
  });

  it('retains the last running height while a short missed hold travels past the ring', () => {
    const n = { ...hold, end: 1.02, judgement: { time: 1.15, grade: 0, held: [] } };
    const past = render(n, 1.14, 7.5, [n], 120);
    expect(radius(past.notes[0])).toBeCloseTo(567);
    const middle = past.notes.find((call) => call[0] === 'holdMiddle')!;
    expect(radius(middle)).toBeCloseTo(570);
    expect(middle[5] * 84 + 116).toBeCloseTo(142.5);
    expect(render(n, 1.15).notes).toHaveLength(0);
  });

  it('changes the break body to HoldShine only during an active body and restores it on seek', () => {
    const n = { ...hold, brk: true, judgement: {
      time: 2, grade: 4, headTime: 1, headGrade: 7, held: [{ start: 1, end: 1.6 }],
    } };
    const on = render(n, 1.4).notes[0];
    expect(on[0]).toBe('hold_break_onTop');
    expect(on[9]).toBeCloseTo(0.95 + Math.abs(Math.sin(1.4 * 12.5)) * 0.5);
    expect(on[10]).toBe(0);
    expect(render(n, 1.65).notes.some((call) => call[0] === 'hold_offTop')).toBe(true);
    expect(render(n, 1.05).notes[0][0]).toBe('hold_breakTop');
    expect(render(n, 1.4).notes[0]).toEqual(on);
  });
});
