import { describe, expect, it, vi } from 'vitest';
import { Board } from '../../src/core/renderer.js';
import { indexReplay, type ReplayEvent } from '../../src/core/replay';
import { judgeSlide } from '../../src/core/replaySlide';
import { compileChart } from '../../src/core/simai.js';
import {
  autoHiddenArrows, guideAlpha, guidePose, hiddenArrows, slideFadeComplete, slideFadeIn, slideProgress,
  slideResultAlpha, slideResultBrightness, slideResultTexture, starSpin,
} from '../../src/core/slideMotion.js';
import { lanePoint } from '../../src/core/geometry.js';
import { sprites } from '../../skin/atlas.json';

// Run the actual Board.slide routine, replacing only the GPU-backed layers.
vi.mock('pixi.js', () => ({}));
const compile = (path: string) =>
  compileChart({ first: '1', inote_1: '(120){4}' + path + ',' }, 0).notes;
const slide = (path = '1-5[2:1]') => compile(path).find((n) => n.kind === 'slide');
const draw = (note: ReturnType<typeof slide>, time: number, speed = 10, frameRate?: number) => {
  const trails = vi.fn(), stars = vi.fn(), slideOk = vi.fn();
  const board = Object.assign(Object.create(Board.prototype), {
    chart: { replay: { frameRate } },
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
    // Exactly zero duration at the speed where the two boundaries coincide.
    expect(slideFadeIn(n, 0.95, 3.926913 / 0.05)).toBe(0);
    expect(slideFadeIn(n, 0.951, 3.926913 / 0.05)).toBe(1);
  });

  it('uses the same Single boundary to finish fading and enable break shading', () => {
    // 0.35f - 0.05f rounds just below 0.30f, while 1f - 0.05f equals 0.95f.
    const early = { ...slide(), time: 0.35 };
    expect(slideFadeComplete(early, 0.3)).toBe(true);
    expect(slideFadeIn(early, 0.3, 10)).toBe(1);
    expect(slideFadeComplete(slide(), 0.95)).toBe(false);
    expect(slideFadeComplete(slide(), 0.951)).toBe(true);
  });

  it('matches Game samples well into a song on a short path and its double loop', () => {
    const clock = { time: 127.88, travel: 127.97375, end: 128.22375 };
    const wifi = { ...slide('3w7[2:1]'), ...clock };
    expect(slideFadeIn(wifi, 30679 / 240, 30)).toBeCloseTo(0.9898142, 6);
    const guides = draw(wifi, 30709 / 240, 30).stars;
    expect(guides).toHaveLength(3);
    for (const star of guides) {
      expect(star[4]).toBeCloseTo(1.29117846, 6);
      expect(star[6]).toBeCloseTo(0.7911784, 6);
    }
    const [loop] = draw({ ...slide('1qq6[2:1]'), ...clock }, 30772 / 240, 30).stars;
    expect(loop[1]).toBeCloseTo(-378.61171, 3);
    expect(loop[2]).toBeCloseTo(160.05341, 3);
    const [chain] = draw({ ...slide('1-4q7[2:1]'), ...clock }, 30727 / 240, 30).stars;
    expect(chain[2]).toBeCloseTo(204.03688, 3);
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

  it('uses Unity’s normalized blend for small turns and Slerp below the 0.95 dot threshold', () => {
    for (const [degrees, expected] of [[10, 2.49880934], [36.3, 9.017726], [36.4, 9.1]]) {
      const stars = [0, degrees].map((a) => ({ x: 0, y: 0, angle: -a * Math.PI / 180 }));
      const z = -(guidePose({ stars }, 0.25).angle + Math.PI / 10) * 180 / Math.PI;
      expect(z).toBeCloseTo(expected, 5);
    }
    // ExtendSlideDrop reference pose near a transfer into the rim, frame 505 at 240 Hz.
    const [guide] = draw(slide('1CA2Q9K4[2:1]'), 505 / 240).stars;
    expect(guide[1]).toBeCloseTo(467.91558, 3);
    expect(guide[2]).toBeCloseTo(-105.06655, 3);
    expect(Math.abs(guide[3] - -2.24499979)).toBeLessThan(0.000002);
  });

  it('follows Unity Slerp at exact half-turns, including every same-lane V', () => {
    // Unity 6000.3.17f1 Quaternion.SlerpUnclamped(Euler(a+18), Euler(b+18), .5).
    // Sign is inverted in View because its Y axis points downwards.
    const z = (angle: number) => ((-angle * 180 / Math.PI) % 360 + 360) % 360;
    const sameLane = [175.5, 130.5, 85.5, 220.5, 175.5, 130.5, 85.5, 220.5];
    for (const [i, expected] of sameLane.entries()) {
      const path = slide((i + 1) + 'v' + (i + 1) + '[2:1]').slidePath;
      expect(z(guidePose(path, 10.5 / 20).angle)).toBeCloseTo(expected, 4);
    }
    const midpoints = [108, 153, 18, 63, 108, 153, 18, 63, 288];
    for (const [i, expected] of midpoints.entries()) {
      const stars = [45 * i, (45 * i + 180) % 360].map((a) => ({ x: 0, y: 0, angle: -a * Math.PI / 180 }));
      expect(z(guidePose({ stars }, 0.5).angle)).toBeCloseTo(expected, 4);
    }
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

  it('includes the first rotating frame and the pool lead of reverse stars', () => {
    const [star] = compile('1-3[2:1]');
    // TapDrop at 120 Hz. Reverse stars with a very high HS still spawn
    // 150 ms before the 150 ms minimum approach window.
    for (const [speed, first, headAngle] of [
      [10, 32, 1.6775798], [-10, 14, 2.0168657],
      [100, 112, 0.16964292], [-100, 85, 0.6785716],
    ]) {
      expect(starSpin(star, (first - 1) / 120 - 1, speed, 0.265, 120)).toBeCloseTo(0);
      expect(starSpin(star, first / 120 - 1, speed, 0.265, 120)).toBeCloseTo(0.01884921, 6);
      expect(starSpin(star, 0, speed, 0.265, 120)).toBeCloseTo(headAngle, 5);
    }
    const [still] = compile('1$');
    const [spinning] = compile('1$$');
    expect(starSpin(still, 0, 10, 0.265)).toBe(0);
    expect(starSpin(spinning, 0, -100, 0.265)).toBeCloseTo(0.3 * 440 * Math.PI / 180);
    expect(starSpin({ ...star, kind: 'tap', slideHead: true }, 0, 10, 0.265, 120)).toBeCloseTo(1.6775798, 5);
  });

  it('keeps the previous erase count on the low side of a Single area boundary', () => {
    const n = slide();
    const erased = (t: number) => hiddenArrows(n, t, slideProgress(n, t));
    expect([1.7, 1.9, 1.901, 2.1, 2.101].map(erased)).toEqual([4, 4, 7, 7, 12]);
  });

  it('chooses track and guide variants independently of the EX or break star head', () => {
    for (const [path, suffix] of [
      ['1x-5[2:1]', ''], ['1b-5[2:1]', ''], ['1x-5[2:1]b', '_break'],
      ['1-5[2:1]/2-6[2:1]', '_each'], ['1-5[2:1]m', '_mine'],
    ]) {
      const { bars, stars } = draw(slide(path), 1.25);
      expect(bars[0][0], path).toBe('slide' + suffix);
      expect(stars[0][0], path).toBe('star' + suffix);
    }
  });
});

describe('early touches on the last fade update', () => {
  // At 120 Hz and a 1.5 s head the first checkable frame is 174, which
  // still uses the fade material. On 175 Game enables all arrows once more.
  const replay = (shape: string, contacts: number[][]) => {
    const chart = compileChart({ first: '1.5', inote_1: '(120){4}' + shape + '[2:1],' }, 0);
    const n = chart.notes.find((note) => note.kind === 'slide');
    const events = contacts.flatMap(([inputId, start, end]): ReplayEvent[] => [
      { inputId, time: start, state: 1 }, { inputId, time: end, state: 0 },
    ]);
    return { ...n, judgement: judgeSlide(n, indexReplay(events, 120)) };
  };

  it('restores a visible prefix until End even after seeking past the final contact', () => {
    const note = replay('1-5', [[8, 1.25, 1.69], [16, 1.85, 2.02], [12, 2.31, 2.7], [4, 2.85, 2.94]]);
    const at = (frame: number) => draw(note, frame / 120, 10, 120).bars;
    expect(note.judgement.time).toBe(363 / 120);
    expect(at(362)).toHaveLength(5);
    expect(at(363)).toHaveLength(0);
    expect(at(174)).toHaveLength(14);
    expect(at(175)).toHaveLength(19);
    // At 203 bars 5 and 6 have disappeared, leaving 0..4 and 7..18.
    const all = at(175);
    expect(at(203)).toEqual([...all.slice(0, 12), ...all.slice(14)]);
    expect(draw(note, 203 / 120).bars).toHaveLength(12);
  });

  it('restores only the bars hidden before the first visible frame at high speed', () => {
    const note = replay('1-5', [[8, 1.25, 1.46], [16, 1.47, 1.74]]);
    expect(draw(note, 176 / 120, 150, 120).bars).toHaveLength(0);
    // Seven bars reappear, then C erases three more in this same update.
    expect(draw(note, 177 / 120, 150, 120).bars).toHaveLength(16);
    expect(draw(note, 178 / 120, 150, 120).bars).toHaveLength(16);
  });

  it('keeps the original WiFi sprite indices on both sides of the erased range', () => {
    const note = replay('1w5', [
      ...[0, 15, 8, 9].map((id) => [id, 1.3, 1.58]),
      ...[14, 16, 10].map((id) => [id, 1.9, 2.18]),
      ...[12, 22, 21].map((id) => [id, 2.1, 2.38]),
    ]);
    const keys = (frame: number) => draw(note, frame / 120, 10, 120).bars.map(([key]) => key);
    expect(keys(174)).toHaveLength(9);
    expect(keys(175)).toHaveLength(11);
    expect(keys(190)).toEqual([10, 9, 8, 7, 6, 5, 4, 1, 0].map((index) => 'wifi_' + index));
    expect(keys(252)).toEqual(['wifi_10', 'wifi_9', 'wifi_1', 'wifi_0']);
    expect(keys(253)).toEqual(['wifi_1', 'wifi_0']);
    expect(keys(273)).toEqual(['wifi_1', 'wifi_0']);
    expect(keys(274)).toEqual([]);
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
    const pulse = draw(slide('1-5[2:1]b'), 2.5 + 2 / 60).results;
    expect(pulse).toHaveLength(1);
    expect(pulse[0].slice(7, 9)).toEqual([0xffffff, 'normal']);
    expect(pulse[0][9]).toBeCloseTo(1.6 * 0.79);
    expect(pulse[0][10]).toBeCloseTo(0.105);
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
