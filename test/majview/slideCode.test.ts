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
    const [first, last] = compile('1Q9K3[8:1]-7[4:1]').notes[1].segments;
    expect(first.end).toBe(last.start);
    expect(last.end).toBeCloseTo(1.25);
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

  it.each(['1Q09K5', '1P9B3K3', '1Q9K4[8:1]-7', '1Q9K4w8', '1B0K5'])('rejects %s and keeps unaffected notes', (path) => {
    const text = path.includes('[') ? path : path + '[8:1]';
    const { notes, warnings } = compile(text + ',3');
    expect(warnings[0].token).toBe(text);
    expect(notes.map((n) => n.kind)).toEqual(['tap']);
  });
});
