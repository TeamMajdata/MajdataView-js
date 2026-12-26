import { describe, expect, it, vi } from 'vitest';
import frames from '../fixtures/animation/game-slides.json';
import { Board } from '../../src/core/renderer.js';
import { compileChart } from '../../src/core/simai.js';
import { indexReplay, type ReplayEvent } from '../../src/core/replay';
import { withAutoplay, withReplay } from '../../src/core/replayChart';
import { displayIndex } from '../../src/core/timeline.js';
import { sprites } from '../../skin/atlas.json';

vi.mock('pixi.js', () => ({}));

// Unity 6000.3.17f1, Game 72f365c26. GameplayRig.Step(frame / fps) with
// the real NoteLoader, Tap_01, ExtendSlide, Slide_Wifi and SlideOK prefabs.
// Each list stores [first frame of a new visible count, count], starting
// from zero. Guide poses are [frame, x, y, rotation] in View units.
function changes(counts: number[]) {
  return counts.flatMap((n, i) => n === (counts[i - 1] ?? 0) ? [] : [[i, n]]);
}

function layer() {
  return {
    count: 0, x: 0, y: 0, angle: 0,
    draw(_key: string, x: number, y: number, angle = 0, sx = 1, _sy = sx, alpha = 1) {
      if (alpha <= 1e-6 || Math.abs(sx) <= 1e-6) return;
      this.count++;
      if (this.count > 1) return;
      this.x = x;
      this.y = y;
      this.angle = angle;
    },
  };
}

function slidePresses(fps: number) {
  const events: ReplayEvent[] = [{ time: 1, inputId: 128, state: 1 }];
  for (const [i, inputId] of [0, 8, 16, 12, 4].entries()) {
    const frame = Math.floor(fps * (1.5 + i * 0.2));
    events.push({ inputId, time: frame / fps, state: 1 }, { inputId, time: (frame + fps / 10) / fps, state: 0 });
  }
  return events;
}

describe('Game Play Mode frame traces', () => {
  it.each(frames)('$token at $fps Hz ($mode)', (ref) => {
    const { token, fps, mode } = ref;
    const raw = compileChart({ first: 1, inote_1: '(120){4}' + token + ',' }, 0);
    const chart = mode === 'auto' ? withAutoplay(raw, fps)
      : withReplay(raw, indexReplay(mode === 'io' ? slidePresses(fps) : [], fps));
    const n = chart.notes.find((note) => note.kind === 'slide')!;
    const star = chart.notes.find((note) => note.kind === 'star');
    const settings = { NoteSpeed: 75, TouchSpeed: 75 };
    const target = {
      chart, settings, skin: sprites, notes: layer(), stars: layer(), slideOk: layer(),
      trails: layer(), lines: layer(), effects: layer(), judges: layer(),
    };
    const entry = star && displayIndex([star], settings)[0];
    expect(n.judgement.time).toBe(ref.end / fps);
    const head = [], bars = [], guide = [], result = [];
    for (let frame = 0; frame < ref.frames; frame++) {
      const time = frame / fps;
      target.notes.count = target.stars.count = target.trails.count = target.slideOk.count = 0;
      Board.prototype.slide.call(target, n, time, 10);
      if (star) Board.prototype.laneNote.call(target, star, time, 10, entry);
      head.push(target.notes.count);
      guide.push(target.stars.count);
      bars.push(target.trails.count);
      result.push(target.slideOk.count);
      for (const [f, x, y, a] of ref.poses) {
        if (frame !== f) continue;
        const p = target.stars, delta = p.angle - a;
        expect(Math.hypot(p.x - x, p.y - y)).toBeLessThan(0.001);
        expect(Math.abs(Math.atan2(Math.sin(delta), Math.cos(delta)))).toBeLessThan(0.000002);
      }
    }
    expect(changes(head)).toEqual(ref.head);
    expect(changes(guide)).toEqual(ref.guide);
    expect(changes(bars)).toEqual(ref.bars);
    expect(changes(result)).toEqual(ref.result);
  });
});
