import { describe, expect, it, vi } from 'vitest';
import { Board } from '../../src/core/renderer.js';
import { compileChart } from '../../src/core/simai.js';
import {
  autoHiddenArrows, guideAlpha, guidePose, slideFadeIn, slideProgress,
  slideResultAlpha, slideResultBrightness, slideResultTexture, starSpin,
} from '../../src/core/slideMotion.js';
import { lanePoint } from '../../src/core/geometry.js';
import { sprites } from '../../skin/atlas.json';

// Run the actual Board.slide routine, replacing only the GPU-backed layers.
vi.mock('pixi.js', () => ({}));
const compile = (path: string) =>
  compileChart({ first: '1', inote_1: '(120){4}' + path + ',' }, 0).notes;
const slide = (path = '1-5[2:1]') => compile(path).find((n) => n.kind === 'slide');
const draw = (note: ReturnType<typeof slide>, time: number, speed = 10) => {
  const trails = vi.fn(), stars = vi.fn(), slideOk = vi.fn();
  const board = Object.assign(Object.create(Board.prototype), {
    skin: sprites, trails: { draw: trails }, stars: { draw: stars }, slideOk: { draw: slideOk },
  });
  board.slide(note, time, speed);
  return { bars: trails.mock.calls, stars: stars.mock.calls, results: slideOk.mock.calls };
};

describe('SlideBase and SingleSlideBase', () => {
  it('fades to half opacity over at most 200 ms, then switches to full just before the head', () => {
    const n = slide(), wifi = slide('1w5[2:1]');
    const start = 1 - 3.926913 / 10;
    expect(draw(n, start - 0.01).bars).toHaveLength(0);
    expect(draw(n, start + 0.1).bars[0][6]).toBeCloseTo(0.25);
    expect(slideFadeIn(wifi, start + 0.1, -10)).toBeCloseTo(0.5);
    expect(slideFadeIn(n, 0.95, 10)).toBe(0.5);
    expect(slideFadeIn(n, 0.951, 10)).toBe(1);
    // At high speed the duration shrinks, then the whole fade is skipped.
    expect(slideFadeIn(n, (1 - 3.926913 / 30 + 0.95) / 2, 30)).toBeCloseTo(0.25);
    expect(slideFadeIn(n, 0.955, 100)).toBe(0);
    expect(slideFadeIn(n, 0.97, 100)).toBe(1);
  });

  it('grows the guide from zero opacity and includes both ends in its movement', () => {
    const n = slide();
    expect(draw(n, 1).stars).toHaveLength(0);
    const [head] = draw(n, 1.1).stars;
    expect(head[1]).toBeCloseTo(lanePoint(1).x);
    expect(head[2]).toBeCloseTo(lanePoint(1).y);
    expect(head[3]).toBeCloseTo(n.slidePath.start.angle - Math.PI / 10);
    expect(head[4]).toBeCloseTo(0.7);
    expect(head[6]).toBeCloseTo(0.2);
    const [first] = draw(n, 1.55).stars;
    expect(first[1]).toBeCloseTo(n.slidePath.bars[0].x);
    expect(first[4]).toBe(1.5);
    const end = guidePose(n.slidePath, 1);
    expect(end.x).toBeCloseTo(lanePoint(5).x);
    expect(end.y).toBeCloseTo(lanePoint(5).y);
  });

  it('uses one continuous pose clock through a connection with unequal written durations', () => {
    const n = slide('1-4[8:1]q7[4:1]');
    const path = n.slidePath;
    const turn = lanePoint(4);
    const joint = path.stars.findIndex((p: ReturnType<typeof lanePoint>) => Math.hypot(p.x - turn.x, p.y - turn.y) < 0.01);
    expect(joint).toBe(19);
    const poseTime = n.travel + (n.end - n.travel) * joint / (path.stars.length - 1);
    const stars = draw(n, poseTime).stars;
    expect(stars).toHaveLength(1);
    expect(stars[0][1]).toBeCloseTo(turn.x);
    expect(stars[0][2]).toBeCloseTo(turn.y);
    expect(draw(n, n.segments[0].end).stars).toHaveLength(1);
    expect(draw(n, poseTime).stars).toEqual(stars);
  });

  it('selects the short rotation across the angle discontinuity', () => {
    const path = { stars: [{ x: 0, y: 0, angle: -6.2 }, { x: 2, y: 4, angle: -0.1 }] };
    const middle = guidePose(path, 0.5);
    expect(middle).toMatchObject({ x: 1, y: 2 });
    expect(Math.cos(middle.angle + Math.PI / 10)).toBeCloseTo(1, 3);
  });

  it('advances by judge areas in autoplay and by recorded events on a backward seek', () => {
    const n = slide();
    expect([0, 0.2, 0.4, 0.6, 0.8, 1].map((t) => autoHiddenArrows(n.slidePath, t)))
      .toEqual([0, 4, 7, 12, 16, 19]);
    const note = { ...n, judgement: { time: 2.9, grade: 1, slideProgress: [
      { time: 1.8, hidden: 5 }, { time: 2.1, hidden: 16 },
    ] } };
    expect(draw(note, 2.8).bars).toHaveLength(3);
    expect(draw(note, 2.8).stars[0][1]).toBeCloseTo(lanePoint(5).x);
    expect(draw(note, 1.8).bars).toHaveLength(14);
    expect(draw(note, 1.7).bars).toHaveLength(19);
    // End deactivates the slide during the same update that reports the score.
    expect(draw(note, 2.9)).toEqual({ bars: [], stars: [], results: [] });
    expect(draw(note, 2.9 - 1 / 120).bars).toHaveLength(3);
    expect(draw(note, 2.95).results[0][0]).toBe('just_str_l_late_gd');
    expect(draw(note, 2.95).stars).toHaveLength(0);
  });

  it('rotates the approach star from its appearance, capped at three revolutions per second', () => {
    const lead = (4.8 - 1.225 + 1 / 0.265) / 10;
    const [head] = compile('1-3[2:1]');
    expect(starSpin(head, -lead, 10, 0.265)).toBeCloseTo(0);
    expect(starSpin(head, 0.2 - lead, 10, 0.265)).toBeCloseTo(0.45238, 4);
    const [instant, n] = compile('1-5[0##0]');
    expect(starSpin(instant, 0.1 - lead, 10, 0.265)).toBeCloseTo(0.6 * Math.PI);
    expect(guideAlpha(n, n.time)).toBe(0);
    expect(slideProgress(n, n.end)).toBe(1);
  });
});

describe('WifiDrop', () => {
  it('keeps the three guides 22.5 degrees apart and follows the four-step erase sequence', () => {
    const note = slide('3w7[2:1]');
    const { bars, stars } = draw(note, 2);
    expect(bars).toHaveLength(6);
    expect(bars.at(-1)?.[0]).toBe('wifi_5');
    expect(stars).toHaveLength(3);
    for (const [i, star] of stars.entries()) {
      expect(star[1]).toBeCloseTo((lanePoint(3).x + lanePoint(6 + i).x) / 2);
      expect(star[2]).toBeCloseTo((lanePoint(3).y + lanePoint(6 + i).y) / 2);
      expect(star[3]).toBeCloseTo((12 + i) * Math.PI / 8);
    }
    expect([0.2, 0.25, 0.4, 0.41, 0.7, 0.71, 1].map((t) => autoHiddenArrows(note.slidePath, t)))
      .toEqual([0, 2, 2, 5, 5, 9, 11]);
  });
});

describe('SlideOK', () => {
  it('samples zero-slope keys for StarOver and the two-frame BreakStarOver pulse', () => {
    expect(slideResultAlpha(0)).toBe(0);
    expect(slideResultAlpha(0.5 / 60)).toBeCloseTo(0.15625);
    expect(slideResultAlpha(17 / 60)).toBe(1);
    expect(slideResultAlpha(21 / 60)).toBeCloseTo(0.5);
    expect(slideResultAlpha(25 / 60)).toBe(0);
    expect(slideResultBrightness(2 / 60)).toBeCloseTo(1.6);
    expect(slideResultBrightness(4 / 60)).toBeCloseTo(0.9);
    expect(draw(slide('1-5[2:1]b'), 2.5 + 2 / 60).results[1].at(-1)).toBe('add');
  });

  it('selects the correct replay grade, direction and default Perfect texture with old-skin fallbacks', () => {
    expect(slideResultTexture('str_r', 0, sprites)).toBe('miss_str_r');
    expect(slideResultTexture('wifi_d', 14, sprites)).toBe('toofast_wifi_d');
    expect(slideResultTexture('str_l', 11, sprites)).toBe('just_str_l_fast_gr');
    expect(slideResultTexture('curv_l', 7, sprites)).toBe('just_curv_l_p');
    expect(slideResultTexture('curv_l', 7, {})).toBe('just_curv_l');
    expect(slideResultTexture('curv_l', 1, {})).toBe('judge_text_good');
  });
});

it('draws every WiFi arrow and guide with a valid atlas key, including break mines', () => {
  for (const mine of [false, true]) for (const brk of [false, true]) {
    const result = draw({ ...slide('1w5[2:1]'), mine, brk }, 1.2);
    expect(result.bars.length).toBeGreaterThanOrEqual(11);
    for (const [key] of [...result.bars, ...result.stars]) expect(sprites).toHaveProperty(key);
  }
  expect(sprites.star.slice(5, 7)).toEqual([139, 139]);
  expect(sprites.slide.slice(5, 7)).toEqual([70, 94]);
});
