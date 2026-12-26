import { describe, expect, it } from 'vitest';
import { compileChart } from '../../src/core/simai.js';
import { indexReplay, type ReplayEvent } from '../../src/core/replay';
import { judgeSlide } from '../../src/core/replaySlide';

const compile = (text: string) => compileChart({ inote_1: '(120){4}' + text + ',' }, 0);
const slide = (code: string) => compile(code + '[2:1]').notes.find((n) => n.kind === 'slide');

describe('Slide Code in the Game scene', () => {
  // C# SlideCodeParser + ExtendSlideHelper (72f365c26), in 1080 px disc units.
  it.each([
    ['1A357K1', 57, -187.11221, 435.19549, 0.05411106],
    ['1B46K1', 32, -76.16193, 120.62485, 0.103069864],
    ['1Q892K8', 65, 0, -480, 0.052512508],
    ['1Q9Q9K1', 127, 183.68804, -443.46218, 0.02901262],
    ['6Q0380K4', 75, -42.64287, 130.49272, 0.03850962],
    ['1P13CQ75K5', 94, -1.21383, 23.16929, 0.028882306],
    ['5P98CQ49K1', 116, 11.46122, -10.67865, 0.0317403],
  ] as const)('places arrows, guide poses and judge timing on %s', (code, count, x, y, slideConst) => {
    const path = slide(code).slidePath;
    expect(path.bars).toHaveLength(count);
    expect(path.stars).toHaveLength(count + 2);
    const middle = path.bars[Math.floor(count / 2)];
    expect(middle.x).toBeCloseTo(x, 3);
    expect(middle.y).toBeCloseTo(y, 3);
    expect(path.slideConst).toBeCloseTo(slideConst, 7);
  });

  it('resets the spacing at a rim node and smoothly adjusts the step on a transfer arc', () => {
    const line = slide('1CA2Q9K4').slidePath;
    expect(line.bars[20].distance).toBeCloseTo(960 + 15 * Math.PI);
    const curve = slide('1Q1Q9K3').slidePath;
    expect(curve.bars[34].distance - curve.bars[33].distance).toBeCloseTo(46.3558, 3);
    expect(curve.bars[34].distance).toBeCloseTo(1641.655, 3);
    const backToRim = slide('1Q939K1').slidePath;
    expect(backToRim.stars[50].distance).toBeCloseTo(2371.982, 3);
    expect(backToRim.slideConst).toBeCloseTo(0.03993135, 7);
  });

  // A transfer ending one rounding step either side of the join can leave a
  // different spacing for every arrow that follows. Compare poses well past it.
  it.each([
    ['4P89K1', 74, 266.86571, -398.97707, -5.644568, 0.048798878],
    ['4P891K5', 99, -190.26363, 329.59194, -1.628479, 0.029244138],
    ['7P939K1', 75, 266.67371, -399.10541, -5.645049, 0.04822877],
    ['6P5CP59K7', 82, -400.39835, -264.72847, -0.937526, 0.044799775],
    ['5CP2249K6', 125, -470.77694, 93.64336, -1.718058, 0.029241066],
  ] as const)('keeps the guide aligned after the outer transfer in %s', (code, i, x, y, angle, slideConst) => {
    const path = slide(code).slidePath;
    const pose = path.stars[i];
    expect(pose).toEqual(path.bars[i - 1]);
    expect(pose.x).toBeCloseTo(x, 3);
    expect(pose.y).toBeCloseTo(y, 3);
    expect(pose.angle).toBeCloseTo(angle, 5);
    expect(path.slideConst).toBeCloseTo(slideConst, 7);
  });

  it.each([
    ['7Q9A1P9K7', 16, -5.76403934],
    ['7Q9A8P9K7', 8, -Math.PI / 4],
    ['2P9A7Q9A7P9K1', 88, -1.190290],
    ['2P9A2Q9A3P9K7', 72, -3.605240],
  ] as const)('uses the direction of the returning chord in %s', (code, i, angle) => {
    const { stars } = slide(code).slidePath;
    expect(stars[i].x).toBeCloseTo(stars[i - 1].x, 8);
    expect(stars[i].y).toBeCloseTo(stars[i - 1].y, 8);
    expect(stars[i].angle).toBeCloseTo(angle, 5);
  });

  it('keeps the incoming angle when a return chord has exactly zero length', () => {
    const { stars } = slide('5P9A2Q9A2P9K4').slidePath;
    const { x, y, angle } = stars[87];
    expect(Number.isFinite(angle)).toBe(true);
    expect(stars[88]).toMatchObject({ x, y, angle });
  });

  // Unity Play Mode, SlideDataBuilder's generated sensor areas. A tiny
  // change at an earlier transfer can shift an unrelated later crossing.
  it.each([
    ['3P9A4Q9A6P9K1', 111, 10, 79, 83],
    ['1P76969K1', 152, 14, 102, 104],
    ['5P11969K5', 174, 13, 81, 85],
    ['8Q48959K4', 174, 15, 100, 102],
  ] as const)('preserves the in-flight arrow counts after multiple transfers in %s', (code, count, area, on, finish) => {
    const path = slide(code).slidePath;
    expect(path.bars).toHaveLength(count);
    expect(path.queues[0][area]).toMatchObject({ on, finish });
  });

  it.each([
    ['1Q9A7Q9K2', 71, 74], ['1Q69K4', 75, 77], ['2P59K3', 36, 39], ['6Q69K4', 78, 81],
    ['2Q9A1P9K7', 71, 74], ['3P9A4Q9K6', 71, 74],
  ] as const)('preserves the raw terminal count without adding a visible endpoint in %s', (code, count, finish) => {
    const path = slide(code).slidePath;
    expect(path.bars).toHaveLength(count);
    expect(path.queues[0].at(-1)).toMatchObject({ on: finish, finish, last: true });
    expect(path.stars).toHaveLength(count + 2);
  });

  it('uses the known table for equivalent shorthand, preserves repeated nodes and same-head slides', () => {
    expect(slide('1P33K4').slidePath).toEqual(slide('1pp4').slidePath);
    expect(slide('1A1A3K3').slidePath.bars).toEqual(slide('1-3').slidePath.bars);
    const { notes } = compile('1P0K5[2:1]*Q0K5[2:1]');
    expect(notes.map((n) => n.kind)).toEqual(['star', 'slide', 'slide']);
    expect(notes[0].double).toBe(true);
    expect(notes[1].each && notes[2].each).toBe(true);
  });

  it('distinguishes a continuous code from connection joints and supports mixed syntax', () => {
    const continuous = slide('1A357K1');
    const connected = slide('1-3-5-7-1');
    expect(continuous.slidePath.code).toEqual(connected.slidePath.code);
    expect(continuous.slidePath.bars[14].x).not.toBeCloseTo(connected.slidePath.bars[14].x);
    expect(slide('1^2^3Q9K4').slidePath).toMatchObject({ code: '1Q9A2Q9A3Q9K4', stars: { length: 25 } });
    const [first, last] = compile('1-3[8:1]Q9K7[4:1]').notes[1].segments;
    expect(first.end).toBe(last.start);
    expect(last.end).toBeCloseTo(1.25);
  });

  it('uses a bracketed leading Slide Code for the full duration read by MajSimai', () => {
    const [head, path] = compile('1Q9K3[8:1]-7[4:1]').notes;
    expect(path.segments).toMatchObject([{ mark: 'Q9K', to: 3, start: 0.5, end: 1.25 }]);
    expect(path.slidePath).toMatchObject({ code: '1Q9K3', bars: { length: 15 } });
    expect(head).toMatchObject({ spinLength: 16, spinPeriod: 0.75 });
    expect(compile('1Q9K4[8:1]-7').notes[1].slidePath.bars).toHaveLength(23);
    expect(compile('1Q9K3-7[8:1]').notes[1].slidePath).toMatchObject({ code: '1Q9A3K7', bars: { length: 34 } });
  });

  it.each([
    ['5CP2249K6', 2, 126], ['1Q3CQ29K7', 3, 83], ['2P9A3Q9A5P9K8', 4, 110],
    ['4P9A1Q9A1P9K3', 7, 134], ['3P798K4', 8, 100],
  ] as const)('matches Game arrows and sensor areas on %s with a timed suffix', (code, lane, bars) => {
    const path = compile(`${code}[16:9]-${lane}[16:4]`).notes[1];
    const single = compile(`${code}[16:13]`).notes[1];
    expect(path.slidePath.bars).toHaveLength(bars);
    expect(path.slidePath).toEqual(single.slidePath);
    expect(path.end).toBe(single.end);
  });

  it('replays the alternative B and C sensors of the triangular path', () => {
    const note = slide('1B46K1');
    const path = note.slidePath;
    expect(path.queues[0].map((a: { sensors: number[] }) => a.sensors)).toEqual([
      [0], [8, 9], [10, 16], [11], [12, 16], [13], [14, 16], [8, 15], [0],
    ]);
    const events: ReplayEvent[] = [];
    for (const [i, inputId] of [0, 9, 16, 11, 12, 13, 14, 15, 0].entries()) {
      const time = 0.6 + i * 0.1;
      events.push({ time, inputId, state: 1 }, { time: time + 0.06, inputId, state: 0 });
    }
    const result = judgeSlide(note, indexReplay(events));
    expect(result.grade).toBe(7);
    expect(result.time).toBeCloseTo(1.4 + path.slideConst);
    expect(result.slideProgress?.at(-1)?.hidden).toBe(32);
  });

  it.each(['1Q09K5', '1P9B3K3', '1Q9K4w8', '1B0K5'])('rejects %s and keeps unaffected notes', (path) => {
    const text = path.includes('[') ? path : path + '[8:1]';
    const { notes, warnings } = compile(text + ',3');
    expect(warnings[0].token).toBe(text);
    expect(notes.map((n) => n.kind)).toEqual(['tap']);
  });
});
