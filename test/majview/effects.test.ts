import { describe, expect, it, vi } from 'vitest';
import atlas from '../../skin/atlas.json';
import animations from '../../src/core/generated/effects.json';
import { addJudgeFallbacks, drawBurst, drawJudgement, heldAt } from '../../src/core/effects.js';
import { lanePoint, sensorPoint } from '../../src/core/geometry.js';
import { Board } from '../../src/core/renderer.js';
import { displayIndex, hanabiTimeline } from '../../src/core/timeline.js';
import type { ReplayJudgement } from '../../src/core/replay';

// Call the actual Board note paths without needing a WebGL context.
vi.mock('pixi.js', () => ({}));
vi.mock('../../src/core/hanabi.js', () => ({}));

const settings = { NoteSpeed: 75, TouchSpeed: 75 };
const entry = { effectUntil: Infinity, textUntil: Infinity };
const tap = { kind: 'tap', time: 1, end: 1, lane: 1, speed: 1 };
type Note = typeof tap & { area?: string; brk?: boolean; mine?: boolean; judgement?: ReplayJudgement };

function layer() {
  return { skin: atlas.sprites, draw: vi.fn(), finish: vi.fn() };
}

function board() {
  const slices = Object.keys(atlas.sprites).filter((k) => k.startsWith('hold'))
    .map((k) => [k, { middle: 84 }]);
  return {
    settings,
    skin: { ...atlas.sprites, holdSlices: Object.fromEntries(slices) },
    notes: layer(), lines: layer(), touches: layer(), holdBorders: layer(), judges: layer(), effects: layer(),
  };
}

function render(note: Note, time: number) {
  const target = board();
  const [index] = displayIndex([note], settings);
  if (note.kind.startsWith('touch')) Board.prototype.touch.call(target, note, time, new Map(), index);
  else Board.prototype.laneNote.call(target, note, time, index.speed, index);
  return target;
}

describe('Game judgment effects', () => {
  it('places the label 1 unit inwards, separate from the hit burst and 1080px guides', () => {
    for (let lane = 1; lane <= 8; lane++) {
      const b = render({ ...tap, lane }, 1 + 5 / 60);
      const [label, x, y, angle, sx, sy, alpha] = b.judges.draw.mock.calls[0];
      const p = lanePoint(lane, 380);
      expect(label).toBe('judge_text_perfect');
      expect(x).toBeCloseTo(p.x);
      expect(y).toBeCloseTo(p.y);
      expect([sx, sy, alpha]).toEqual([1, 1, 1]);
      const [hex, hx, hy, rotation, scale] = b.effects.draw.mock.calls[0];
      expect(hex).toBe('hex');
      expect(Math.hypot(hx, hy)).toBeCloseTo(480);
      expect(rotation - angle).toBeCloseTo(-Math.PI / 2, 4);
      expect(scale).toBeCloseTo(0.7);
      expect(b.lines.draw).not.toHaveBeenCalled();
    }
  });

  it('interpolates the pop and fade between authored frames and steps the 2600 shine every two frames', () => {
    const critical = { ...tap, kind: 'star', brk: true };
    expect(render(critical, 1).judges.draw.mock.calls[0][4]).toBe(1.2);
    expect(render(critical, 1 + 1 / 120).judges.draw.mock.calls[0][4]).toBeCloseTo(1.1703);
    for (let frame = 0; frame < 16; frame++) {
      const calls = render(critical, 1 + frame / 60).judges.draw.mock.calls;
      expect(calls[0][0]).toBe('judge_text_break_2600');
      expect(calls[1]?.[0]).toBe(frame % 4 >= 2 ? 'judge_text_break_2600_shine' : undefined);
      if (calls[1]) {
        expect(calls[1][9]).toBeCloseTo(1.3 * 0.79);
        expect(calls[1][10]).toBeCloseTo(0.105);
      }
    }
    expect(render(critical, 1 + 13 / 60).judges.draw.mock.calls[0][6]).toBeCloseTo(0.5);
    expect(render(critical, 1 + 16 / 60).judges.draw).not.toHaveBeenCalled();
    expect(render(critical, 1 + 25 / 60).effects.draw).not.toHaveBeenCalled();
  });

  it('maps every replay grade to the default labels, break points and hit sprites', () => {
    const labels = ['perfect', 'perfect', 'perfect', 'great', 'great', 'great', 'good', 'miss'];
    const points = [2600, 2550, 2500, 2000, 1500, 1250, 1000, 0];
    for (let grade = 0; grade <= 14; grade++) {
      const rank = Math.abs(7 - grade);
      const n = { ...tap, judgement: { time: 1, grade } };
      const plain = render(n, 1.1);
      const brk = render({ ...n, brk: true }, 1.1);
      const suffix = rank < 3 ? '' : '_' + labels[rank];
      expect(plain.judges.draw.mock.calls[0][0]).toBe('judge_text_' + labels[rank]);
      expect(brk.judges.draw.mock.calls[0][0]).toBe('judge_text_break_' + points[rank]);
      expect(brk.judges.draw.mock.calls.length).toBe(grade === 7 ? 2 : 1);
      expect(plain.effects.draw.mock.calls[0]?.[0]).toBe(rank === 7 ? undefined : 'hex' + suffix);
      expect(brk.effects.draw.mock.calls[0]?.[0]).toBe(rank === 7 ? undefined : 'stareffect' + suffix);
    }
    expect(render({ ...tap, mine: true }, 1.1).judges.draw).not.toHaveBeenCalled();
    const mine = render({ ...tap, mine: true, judgement: { time: 0.96, grade: 14 } }, 1);
    expect(mine.judges.draw.mock.calls[0][0]).toBe('judge_text_miss');
    expect(mine.effects.draw).not.toHaveBeenCalled();
  });

  it('uses the actual hit time for early taps, late touches and the autoplay touch', () => {
    const early = { ...tap, judgement: { time: 0.94, grade: 10 } };
    expect(render(early, 0.93).notes.draw).toHaveBeenCalled();
    expect(render(early, 0.94).notes.draw).not.toHaveBeenCalled();
    expect(render(early, 0.95).judges.draw.mock.calls[0][0]).toBe('judge_text_great');
    const touch = { ...tap, kind: 'touch', area: 'B' };
    expect(render(touch, 1).effects.draw.mock.calls[0][0]).toBe('toucheff');
    const late = { ...touch, judgement: { time: 1.26, grade: 1 } };
    expect(render(late, 1.2).touches.draw.mock.calls.at(-1)?.[0]).toBe('touchjust');
    const judged = render(late, 1.26);
    expect(judged.touches.draw).not.toHaveBeenCalled();
    const [key, x, y, angle] = judged.judges.draw.mock.calls[0];
    expect(key).toBe('judge_text_good');
    expect(Math.hypot(x, y)).toBeCloseTo(220 - 66);
    expect(angle).toBeCloseTo(Math.PI / 8);
    expect(judged.effects.draw.mock.calls[0][7]).toBe(animations.touchTint.good);
    const fading = render(late, 1.56).effects.draw.mock.calls;
    expect(fading).toHaveLength(13);
    for (const draw of fading) expect(draw[6]).toBeCloseTo(0.008);
  });

  it('restarts text independently of the previous successful burst', () => {
    const first = board();
    drawJudgement(first, tap, lanePoint(1), 1.1, { effectUntil: 1.2, textUntil: 1.1 });
    expect(first.effects.draw).toHaveBeenCalled();
    expect(first.judges.draw).not.toHaveBeenCalled();
    const second = board();
    drawJudgement(second, tap, lanePoint(1), 1.1, { effectUntil: 1.1, textUntil: 1.2 });
    expect(second.effects.draw).not.toHaveBeenCalled();
    expect(second.judges.draw).toHaveBeenCalled();
  });

  it('draws a Touch burst above the label layer, keeping TouchHold with lane bursts', () => {
    const target = { ...board(), touchEffects: layer() };
    const p = sensorPoint('C', 1);
    drawJudgement(target, { ...tap, area: 'C', kind: 'touch' }, p, 1.1, entry);
    expect(target.touchEffects.draw.mock.calls[0][0]).toBe('toucheff');
    expect(target.effects.draw).not.toHaveBeenCalled();
    drawJudgement(target, { ...tap, area: 'C', kind: 'touchHold' }, p, 1.1, entry);
    expect(target.effects.draw.mock.calls[0][0]).toBe('hex');
  });

  it('recovers hold rings, head tint and on/off textures after seeking across releases', () => {
    const hold = { ...tap, kind: 'hold', end: 3, judgement: {
      time: 3, grade: 1, headGrade: 4, headTime: 1.06, held: [{ start: 1.06, end: 2 }, { start: 2.4, end: 3 }],
    } };
    expect(heldAt(hold, 1)).toBe(false);
    expect(render(hold, 2.5).notes.draw.mock.calls[0][0]).toBe('hold_onTop');
    const released = render(hold, 2);
    expect(released.notes.draw.mock.calls[0][0]).toBe('hold_offTop');
    expect(released.effects.draw).not.toHaveBeenCalled();
    const held = render(hold, 1.06);
    expect(held.effects.draw).toHaveBeenCalledTimes(3);
    expect(held.effects.draw.mock.calls[0][7]).toBe(0xffb3f0);
    expect(held.judges.draw).not.toHaveBeenCalled();
    expect(render(hold, 3).judges.draw.mock.calls[0][0]).toBe('judge_text_good');
    const center = { ...hold, kind: 'touchHold', area: 'C', brk: true };
    expect(render(center, 2.2).holdBorders.draw.mock.calls[0][0]).toBe('touchhold_off');
    expect(render(center, 2.5).holdBorders.draw.mock.calls[0][0]).toBe('touchhold_break_border');
    const tail = render(center, 3.1);
    expect(tail.judges.draw.mock.calls[0].slice(0, 4)).toEqual(['judge_text_break_1000', 0, 100, 0]);
    expect(tail.effects.draw.mock.calls[0][0]).toBe('stareffect_good');
  });

  it('keeps the original hold width across state changes and handles a late short hold head', () => {
    for (const key of ['hold', 'hold_each', 'hold_break'] as const) {
      expect(atlas.sprites[key].slice(5, 7)).toEqual([122, 200]);
      expect(atlas.sprites[key + '_on' as keyof typeof atlas.sprites]).toEqual(atlas.sprites[key]);
    }
    const short = { ...tap, kind: 'hold', end: 1.02, judgement: { time: 1.15, grade: 0, held: [] } };
    const [end, ...calls] = render(short, 1.14).notes.draw.mock.calls;
    expect(end[0]).toBe('hold_end');
    expect(calls[0][0]).toBe('holdTop');
    expect(calls[1][5]).toBeCloseTo(24 / 84);
    expect(render(short, 1.15).judges.draw.mock.calls[0][0]).toBe('judge_text_miss');
    const mine = { ...tap, kind: 'hold', mine: true, end: 2 };
    expect(render(mine, 1.04).effects.draw).not.toHaveBeenCalled();
    expect(render(mine, 1.06).effects.draw).toHaveBeenCalledTimes(3);
  });

  it('renders the last firework at the correct sensor and clears it on rewind', () => {
    const touch = { ...tap, area: 'D', kind: 'touch', firework: true };
    const fires = hanabiTimeline([touch, { ...touch, lane: 3, end: 2, time: 2 }]);
    const target = {
      chart: {}, fires, glows: layer(), hideNotes: false,
      rays: { visible: false, position: { set: vi.fn() }, scale: { set: vi.fn() },
        shader: { resources: { fireUniforms: { uniforms: { uFire: [0, 0] }, update: vi.fn() } } } },
    };
    Board.prototype.drawHanabi.call(target, 2.2);
    expect(target.rays.visible).toBe(true);
    const p = sensorPoint('D', 3);
    expect(target.rays.position.set).toHaveBeenCalledWith(p.x, p.y);
    Board.prototype.drawHanabi.call(target, 2 + 6.5 / 60);
    expect(target.rays.scale.set.mock.calls.at(-1)?.[0]).toBeCloseTo(0.07910126, 6);
    Board.prototype.drawHanabi.call(target, 1);
    expect(target.rays.visible).toBe(false);
    expect(target.glows.draw.mock.calls.at(-1)?.[6]).toBe(0.5);
    Board.prototype.drawHanabi.call(target, 0.9);
    expect(target.rays.visible).toBe(false);
    target.hideNotes = true;
    Board.prototype.drawHanabi.call(target, 2.25);
    expect(target.rays.visible).toBe(false);
  });

  it('samples both feedback rings with the half-scale from NoteEffectPool', () => {
    const output = layer();
    drawBurst(output, animations.feedback, 7, { x: 0, y: 0 });
    expect(output.draw.mock.calls[0].slice(0, 7)).toEqual(['feedback_circle', 0, 0, 0, 0.35, 0.35, 0.4]);
    expect(output.draw).toHaveBeenCalledTimes(2);
    const old = { ...layer(), skin: { circle: true } };
    drawBurst(old, animations.feedback, 7, { x: 0, y: 0 });
    expect(old.draw.mock.calls[0][0]).toBe('circle');
    expect(old.draw.mock.calls[0][4]).toBe(0.7);
  });

  it('packs the entire default grade set and provides old skin labels without guide collisions', () => {
    const create = vi.fn((canvas: HTMLCanvasElement) => (y: number, height: number) => ({ canvas, y, height }));
    addJudgeFallbacks(atlas.sprites, create);
    expect(create).not.toHaveBeenCalled();
    const old: Record<string, unknown> = { normal: 'guide', break: 'guide' };
    const canvas = HTMLCanvasElement.prototype as { getContext(type: '2d'): CanvasRenderingContext2D | null };
    const context = vi.spyOn(canvas, 'getContext')
      .mockReturnValue({ strokeText: vi.fn(), fillText: vi.fn() } as unknown as CanvasRenderingContext2D);
    try {
      addJudgeFallbacks(old, create);
      const other = { judge_text_good: 'custom' } as Record<string, unknown>;
      addJudgeFallbacks(other, create);
      expect(create).toHaveBeenCalledTimes(1);
      expect(old.normal).toBe('guide');
      expect(old.judge_text_perfect).toMatchObject({ y: 0, height: 82 });
      expect(old.judge_text_break_2600).toBe(other.judge_text_break_2600);
      expect(other.judge_text_good).toBe('custom');
    } finally {
      context.mockRestore();
    }
  });
});
