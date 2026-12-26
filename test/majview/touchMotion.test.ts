import { describe, expect, it, vi } from 'vitest';
import atlas from '../../skin/atlas.json';
import { sensorPoint } from '../../src/core/geometry.js';
import { indexReplay, type ReplayJudgement } from '../../src/core/replay';
import { judgeNotes } from '../../src/core/replayNotes';
import { displayIndex, touchDuration } from '../../src/core/timeline.js';
import { buildTouchStacks, drawTouch, drawTouchBorders, touchPose, TouchHoldBorders } from '../../src/core/touchMotion.js';

vi.mock('pixi.js', () => ({
  Container: class {
    children: unknown[] = [];
    addChild(child: unknown) { this.children.push(child); }
  },
}));
vi.mock('../../src/core/spriteMaterial.js', () => ({
  createSpriteMesh: (_tex: unknown, _gl: unknown, _gpu: unknown, uniforms: { uShape: { value: Float32Array } }) => ({
    shader: { resources: { noteUniforms: { uniforms: { uShape: uniforms.uShape.value } } } },
  }),
  setSpriteFrame: vi.fn(),
}));

type Note = {
  kind: string; area: string; lane: number; time: number; end: number; speed: number;
  brk?: boolean; each?: boolean; mine?: boolean; judgement?: ReplayJudgement;
};
const touch: Note = { kind: 'touch', area: 'C', lane: 1, time: 1, end: 1, speed: 1 };
const hold = { ...touch, kind: 'touchHold', end: 2 };
const recorder = () => ({ draw: vi.fn() });

function render(notes: Note[], time: number, options: { skin?: object; fps?: number; auto?: number; scale?: number } = {}) {
  const settings = { NoteSpeed: 75, TouchSpeed: 75, TouchScale: options.scale ?? 1 };
  const index = displayIndex(notes, settings, options.fps ?? options.auto);
  const board = {
    skin: options.skin ?? atlas.sprites,
    settings, touchStacks: buildTouchStacks(index),
    chart: options.auto ? { autoplayFrameRate: options.auto } : { replay: { frameRate: options.fps } },
    touches: recorder(), touchBorders: recorder(), holdBorders: recorder(), effects: recorder(), judges: recorder(),
  };
  const slots = new Map();
  for (const entry of index.reverse()) {
    if (time >= entry.from && time <= entry.to) drawTouch(board, entry.n, time, slots, entry);
  }
  drawTouchBorders(board, slots, time);
  return board;
}

describe('TouchDrop and TouchHoldDrop', () => {
  // Game's 7.5 speed fixtures at Timing = 1, in 100 px / Unity unit.
  it('fades at the outer gap, closes exponentially and stops at the exact arrival pose', () => {
    expect(touchPose(-touchDuration(7.5), 7.5)).toBeNull();
    expect(render([touch], 0.5).touches.draw).not.toHaveBeenCalled();
    for (const [t, alpha, gap] of [
      [0.55, 0.198123, 52.6], [0.6, 0.731665, 52.6], [0.7, 1, 52.057016],
      [0.8, 1, 48.985374], [0.9, 1, 41.295511], [0.95, 1, 33.840132], [1, 1, 22.6], [1.2, 1, 22.6],
    ]) {
      const pose = touchPose(Math.fround(Math.fround(t) - 1), 7.5)!;
      expect(pose.alpha).toBeCloseTo(alpha, 5);
      expect(pose.radius).toBeCloseTo(gap, 4);
    }
    expect(touchPose(-0.2, -15)).toEqual(touchPose(-0.2, 15));
    expect(touchPose(-1, 0)).toEqual({ radius: 22.6, alpha: 1 });
  });

  it('keeps the point opaque, draws fan zero in front and rotates TouchHold by half a quadrant', () => {
    const calls = render([{ ...touch, area: 'E', lane: 3 }], 0.6).touches.draw.mock.calls;
    const p = sensorPoint('E', 3);
    expect(calls[3][0]).toBe('touch_01');
    expect(calls[3][1]).toBeCloseTo(p.x);
    expect(calls[3][2]).toBeCloseTo(p.y - 52.6);
    expect(calls[3][3]).toBeCloseTo(Math.PI);
    expect(calls[3][6]).toBeCloseTo(0.731665, 5);
    expect(calls[4]).toEqual(['touchpoint', p.x, p.y, 0, 1]);
    const fans = render([{ ...hold, each: true }], 1.5).touches.draw.mock.calls;
    expect(fans.map(([key]) => key)).toEqual(['touchhold_3', 'touchhold_2', 'touchhold_1', 'touchhold_0', 'toucheachpoint']);
    expect(fans[3][1]).toBeCloseTo(15.98061, 4);
    expect(fans[3][2]).toBeCloseTo(-15.98061, 4);
    expect(fans[3][3]).toBeCloseTo(5 * Math.PI / 4);
  });

  it('shows Just only while waiting for judgment and removes the entire note on that frame', () => {
    const missed = { ...touch, judgement: { time: 1.3, grade: 0 } };
    for (const t of [1.26, 1, 1.1]) {
      const calls = render([missed], t).touches.draw.mock.calls;
      expect(calls.at(-1)?.[0]).toBe('touchjust');
      expect(calls[3][2]).toBeCloseTo(-22.6);
    }
    const end = render([missed], 1.3);
    expect(end.touches.draw).not.toHaveBeenCalled();
    expect(end.effects.draw).not.toHaveBeenCalled();
    expect(end.judges.draw.mock.calls[0][0]).toBe('judge_text_miss');
    expect(render([missed], 1.6).judges.draw).not.toHaveBeenCalled();
    expect(render([{ ...touch, judgement: { time: 0.93, grade: 7 } }], 0.93).touches.draw).not.toHaveBeenCalled();
  });

  it('merges C lanes and uses the second and third registrations across both Touch types', () => {
    const queue = [
      touch, { ...hold, lane: 8, time: 1.05, each: true },
      { ...touch, time: 1.08, end: 1.08, brk: true, each: true },
      { ...touch, time: 1.12, end: 1.12, mine: true },
      { ...touch, area: 'D' },
    ];
    const keys = (time: number) => render(queue, time).touchBorders.draw.mock.calls.map(([key]) => key);
    expect(keys(0.58)).toEqual([]);
    expect(keys(0.59)).toEqual(['toucheachborder_02']);
    expect(keys(0.8)).toEqual(['toucheachborder_02', 'touch_break_border_3']);
    expect(keys(1)).toEqual(['touch_break_border_2', 'touchborder_03']);
    expect(keys(0.61)).toEqual(['toucheachborder_02']);
    expect(render(queue, 0.59, { scale: 2 }).touchBorders.draw.mock.calls[0].slice(3)).toEqual([0, 2]);
  });

  it('registers simultaneous Touch before TouchHold and shares one ripple per sensor', () => {
    const first = { ...hold, brk: true, judgement: { time: 2, grade: 1, headTime: 1, headGrade: 1 } };
    const second = { ...hold, time: 1.1, lane: 8, judgement: { time: 2, grade: 7, headTime: 1.1, headGrade: 7 } };
    for (const notes of [[first, touch], [touch, first]]) {
      expect(render(notes, 0.75).touchBorders.draw.mock.calls[0][0]).toBe('touch_break_border_2');
    }
    const board = render([first, second], 1.5);
    expect(board.effects.draw).toHaveBeenCalledTimes(3);
    expect(board.effects.draw.mock.calls[0][7]).toBe(0x8fff96);
  });

  it('removes the front registration when a faster, later entrant finishes first', () => {
    const slow = { ...hold, time: 0.9, speed: 0.5 };
    const each = { ...touch, time: 1.25, end: 1.25, speed: 0.75, each: true };
    const fast = { ...touch, speed: 2, brk: true };
    const borders = (time: number) => render([slow, fast, each], time, { fps: 120 })
      .touchBorders.draw.mock.calls.map(([key]) => key);
    expect(borders(0.95)).toEqual(['toucheachborder_02', 'touch_break_border_3']);
    // TouchBorder.Remove drops the oldest item even though the Break ended.
    expect(borders(1.1)).toEqual(['touch_break_border_2']);
    expect(borders(1.25)).toEqual([]);
    expect(borders(1.1)).toEqual(['touch_break_border_2']);
  });

  it('unregisters an early hit even when the fans never became visible at extreme HS', () => {
    const fast = { ...touch, speed: 40, judgement: { time: 118 / 120, grade: 7 } };
    const queue = [fast, { ...hold, time: 1.04 }, { ...touch, time: 1.08, end: 1.08, brk: true }];
    expect(render(queue, 117 / 120, { fps: 120 }).touchBorders.draw.mock.calls[0][0]).toBe('touch_break_border_2');
    expect(render(queue, 118 / 120, { fps: 120 }).touchBorders.draw).not.toHaveBeenCalled();
  });

  it('uses the break material on fans only and switches it off at the first checked body frame', () => {
    const brk = { ...hold, brk: true };
    const before = render([brk], 0.6);
    const wave = Math.sin(0.6 * 12.5);
    for (const fan of before.touches.draw.mock.calls.slice(0, 4)) {
      expect(fan[6]).toBeCloseTo(0.731665, 5);
      expect(fan[9]).toBeCloseTo((0.95 + 0.65 * wave) * (1 - 0.55 * wave));
      expect(fan[10]).toBeCloseTo(0.275 * wave);
    }
    expect(before.touches.draw.mock.calls[4][0]).toBe('touch_break_point');
    expect(before.touches.draw.mock.calls[4][9]).toBeUndefined();
    const body = render([brk], 1.5);
    expect(body.touches.draw.mock.calls[0][9]).toBeUndefined();
    expect(body.holdBorders.draw.mock.calls[0][0]).toBe('touchhold_break_border');
    expect(body.holdBorders.draw.mock.calls[0][3]).toBe(0.5);
    const short = { ...brk, end: 1.4 };
    expect(render([short], 1.3).touches.draw.mock.calls[0][9]).toBeDefined();
    // This body is shorter than a frame and falls between samples at 60 Hz.
    const skipped = { ...brk, time: 1.001, end: 1.456 };
    expect(render([skipped], 1.32, { fps: 60 }).touches.draw.mock.calls[0][9]).toBeDefined();
    expect(render([skipped], 1.32, { auto: 60 }).touches.draw.mock.calls[0][9]).toBeDefined();
    expect(render([skipped], 1.32, { fps: 240 }).touches.draw.mock.calls[0][9]).toBeUndefined();
  });

  it('avoids an off border on an autoplay mine and keeps a missed short hold full until timeout', () => {
    const mine = { ...hold, brk: true, mine: true,
      judgement: { time: 2, grade: 7, headTime: 59 / 60, headGrade: 7, held: [] } };
    const auto = render([mine], 1.6, { auto: 60 });
    expect(auto.holdBorders.draw.mock.calls[0][0]).toBe('touchhold_break_mine');
    expect(auto.touches.draw.mock.calls[0][9]).toBeDefined();
    expect(auto.effects.draw).not.toHaveBeenCalled();
    const short = { ...hold, end: 1.1, judgement: { time: 1.3, grade: 0, headTime: 1.3, headGrade: 0, held: [] } };
    const late = render([short], 1.25);
    expect(late.holdBorders.draw.mock.calls[0][3]).toBe(1);
    expect(late.touches.draw.mock.calls.at(-1)?.[0]).toBe('touchpoint');
    expect(render([short], 1.3).holdBorders.draw).not.toHaveBeenCalled();
  });

  it('reconstructs early ripples, release, re-press, filled tail and final text on the replay clock', () => {
    const fast = { ...hold, speed: 16 };
    const inputs = indexReplay([
      { inputId: 16, state: 1, time: 0.9 }, { inputId: 16, state: 0, time: 1.4 },
      { inputId: 16, state: 1, time: 1.7 },
    ], 120);
    const note = { ...fast, judgement: judgeNotes([fast], inputs).get(fast)! };
    const frame = (time: number) => render([note], time, { fps: 120 });
    const early = frame(0.92);
    expect(early.touches.draw).not.toHaveBeenCalled();
    expect(early.effects.draw).toHaveBeenCalledTimes(3);
    expect(early.holdBorders.draw).not.toHaveBeenCalled();
    expect(frame(1.8).holdBorders.draw.mock.calls[0][0]).toBe('touchhold_border');
    const off = frame(1.5);
    expect(off.holdBorders.draw.mock.calls[0][0]).toBe('touchhold_off');
    expect(off.effects.draw).not.toHaveBeenCalled();
    expect(frame(1.3).effects.draw).toHaveBeenCalledTimes(3);
    const tail = frame(note.judgement.time);
    expect(tail.touches.draw).not.toHaveBeenCalled();
    expect(tail.holdBorders.draw).not.toHaveBeenCalled();
    expect(tail.judges.draw).toHaveBeenCalledTimes(1);
  });

  it('retains old numbered fans, border and mine textures on a legacy skin', () => {
    const old = { touchholdborder: {}, touchhold_mine_3: {}, touchhold_break_mine: {} };
    const plain = render([hold], 1.5, { skin: old });
    expect(plain.touches.draw.mock.calls[0][0]).toBe('touchhold_01');
    expect(plain.holdBorders.draw.mock.calls[0][0]).toBe('touchholdborder');
    const mine = render([{ ...hold, brk: true, mine: true }], 1.5, { skin: old });
    expect(mine.touches.draw.mock.calls[0][0]).toBe('touchhold_mine_3');
    expect(mine.holdBorders.draw.mock.calls[0][0]).toBe('touchhold_break_mine');
  });
});

it('reuses a radial mesh across skins and hides stale progress when seeking backwards', () => {
  const skin = { on: { orig: { width: 240, height: 240 } }, off: { orig: { width: 211, height: 210 } } };
  const layer = new TouchHoldBorders({ addChild: vi.fn() }, skin);
  layer.draw('on', 0, 0, 0.5);
  layer.finish();
  const first = layer.container.children[0];
  const shape = () => (first as unknown as { shader: { resources: { noteUniforms: { uniforms: { uShape: Float32Array } } } } })
    .shader.resources.noteUniforms.uniforms.uShape;
  expect(Array.from(shape()).slice(0, 3)).toEqual([240, 240, 0.5]);
  expect(shape()[3]).toBeCloseTo(0.005);
  layer.draw('on', 0, 0, 0);
  layer.finish();
  expect(layer.lastUsed).toBe(0);
  expect(first.visible).toBe(false);
  layer.draw('off', 1, 2, 0.25);
  layer.finish();
  expect(layer.container.children[0]).toBe(first);
  expect(first.visible).toBe(true);
  expect(Array.from(shape()).slice(0, 3)).toEqual([211, 210, 0.25]);
});
