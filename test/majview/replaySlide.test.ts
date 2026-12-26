import { describe, expect, it } from 'vitest';
import { indexReplay, type ReplayEvent } from '../../src/core/replay';
import { judgeSlide } from '../../src/core/replaySlide';
import { compileChart } from '../../src/core/simai.js';
import { hiddenArrows } from '../../src/core/slideMotion.js';

// Head at 1 s, travel from 1.5 to 2.5 s.
const slide = (shape: string) => {
  const chart = compileChart({ first: '1', inote_1: '(120){4}' + shape + '[2:1],' }, 0);
  return chart.notes.find((n) => n.kind === 'slide') as Parameters<typeof judgeSlide>[0];
};
const down = (inputId: number, time: number): ReplayEvent => ({ inputId, time, state: 1 });
const up = (inputId: number, time: number): ReplayEvent => ({ inputId, time, state: 0 });
const press = (inputId: number, start: number, end: number) => [down(inputId, start), up(inputId, end)];

describe('Game slide replay', () => {
  it('samples already held sensors, hides arrows on press and release, then lets the star finish', () => {
    const note = slide('1-5');
    const inputs = indexReplay([
      ...press(0, 0.5, 1.55), ...press(8, 1.6, 1.75), ...press(16, 1.9, 2.2),
      down(12, 2.15), down(4, 2.348),
    ]);
    const result = judgeSlide(note, inputs);
    expect(result.slideStart).toBeCloseTo(0.95);
    expect(result.slideProgress).toEqual([
      { time: 1.55, hidden: 4 }, { time: 1.6, hidden: 5 }, { time: 1.75, hidden: 7 },
      { time: 1.9, hidden: 10 }, { time: 2.15, hidden: 13 }, { time: 2.348, hidden: 19 },
    ]);
    expect(result.grade).toBe(7);
    expect(result.time).toBeCloseTo(2.5);
    const played = { ...note, judgement: result };
    expect(hiddenArrows(played, 2.4, 0.9)).toBe(19);
    expect(hiddenArrows(played, 1.6, 0.1)).toBe(5);
    expect(hiddenArrows(played, 1.5, 0)).toBe(0);
    // Neither the shared shape nor the input edges are consumed by this path.
    expect(judgeSlide(note, inputs)).toEqual(result);
    expect(judgeSlide(note, indexReplay([]))).toMatchObject({ grade: 0, slideProgress: [] });
  });

  it('requires the first sensor of a short curve and ignores ring buttons and out-of-window contacts', () => {
    const note = slide('1>2');
    const result = judgeSlide(note, indexReplay([
      ...press(0, 0.5, 0.94), down(128, 1), down(1, 2.035), down(0, 3.101),
    ]));
    expect(result.grade).toBe(0);
    expect(result.slideStart).toBeUndefined();
    expect(result.time).toBeCloseTo(3.1);
    expect(result.slideProgress).toEqual([]);
    expect(judgeSlide(note, indexReplay([down(0, 1), down(1, 2.035)])).grade).toBe(7);
  });

  it('uses the final sensor state at each timestamp even when a tap has two click edges', () => {
    const note = slide('1-3');
    // IORecorder may deliver a click that was released before the frame was sampled.
    const pulse = indexReplay([down(9, 1.8), up(9, 1.8), down(2, 2.3)]);
    expect(judgeSlide(note, pulse)).toMatchObject({ grade: 0, slideProgress: [] });
    // A second contact on an already held sensor is encoded as off/on. The
    // release at 2.1, not the re-press at 1.8, completes the middle area.
    const secondContact = indexReplay([
      down(9, 1.65), up(9, 1.8), down(9, 1.8), up(9, 2.1), down(2, 2.3),
    ]);
    expect(judgeSlide(note, secondContact)).toMatchObject({
      grade: 7,
      slideProgress: [{ time: 1.65, hidden: 6 }, { time: 2.1, hidden: 9 }, { time: 2.3, hidden: 13 }],
    });
    expect(secondContact.byInput[9]).toHaveLength(4);
  });

  it('permits a skipped area but requires the middle A or B zone on a short line', () => {
    const note = slide('1-3');
    const end = down(2, 2.318);
    expect(judgeSlide(note, indexReplay([...press(0, 1, 1.2), end])).grade).toBe(0);
    for (const id of [1, 9]) {
      const result = judgeSlide(note, indexReplay([...press(id, 1.8, 2), end]));
      expect(result.grade).toBe(7);
      expect(result.slideProgress).toEqual([
        { time: 1.8, hidden: 6 }, { time: 2, hidden: 9 }, { time: 2.318, hidden: 13 },
      ]);
    }
  });

  it('awards LateGood on timeout only when the final area alone is missing', () => {
    const note = slide('1-3');
    expect(judgeSlide(note, indexReplay([down(9, 2)])).grade).toBe(0);
    const timeout = judgeSlide(note, indexReplay([...press(9, 2, 2.01), down(2, 3.101)]));
    expect(timeout).toMatchObject({ time: 3.1, grade: 1, slideStart: 2 });
    expect(timeout.slideProgress?.at(-1)).toEqual({ time: 2.01, hidden: 9 });
  });

  it('uses the path constant for modern timing and preserves fast and late grades', () => {
    const note = slide('1-3');
    const finishAt = (time: number) => judgeSlide(note, indexReplay([down(9, 1), down(2, time)]));
    const target = 2.5 - 0.182;
    for (const [delta, band] of [[0.278, 0], [0.350, 3], [0.416, 4], [0.483, 5], [0.5, 6]]) {
      expect(finishAt(target - delta).grade).toBe(7 + band);
      expect(finishAt(target + delta).grade).toBe(7 - band);
    }
    // Finishing before departure waits half the remaining time. A very late
    // contact instead gets the short 50 ms tail.
    expect(finishAt(1.2).time).toBeCloseTo(1.35);
    expect(finishAt(3.1).time).toBeCloseTo(3.15);
  });

  it('compares exact 350 and 600 ms boundaries like SlideBase.Judge using Single precision', () => {
    const loop = slide('2qq8');
    const route = loop.slidePath.queues[0].slice(0, -1).flatMap((a, i) =>
      press(a.sensors[0], 1 + i * 0.1, 1.05 + i * 0.1));
    expect(judgeSlide(loop, indexReplay([...route, down(7, 2.692)])).grade).toBe(4);
    expect(judgeSlide(loop, indexReplay([...route, down(7, 2.693)])).grade).toBe(3);
    const finish = (time: number) => judgeSlide(slide('1-3'), indexReplay([down(9, 1), down(2, time)]));
    expect(finish(2.918).time).toBeCloseTo(2.918 + 0.182);
    expect(finish(2.919).time).toBeCloseTo(2.919 + 0.05);
    // SlideCheck computes its own cutoff from the rounded travel and length.
    const shifted = { ...slide('1-3'), time: 98.135, travel: 98.672, end: 98.866 };
    const at = (time: number) => judgeSlide(shifted, indexReplay([down(9, 98.7), down(2, time)]));
    expect(at(99.465).grade).toBe(1);
    expect(at(99.466).grade).toBe(0);
  });

  it('checks the full connected path as one queue, clamping the final arrow count', () => {
    const note = slide('1-3-5');
    const inputs = indexReplay([...press(1, 1.7, 1.8), down(11, 2.1), down(4, 2.395)]);
    const result = judgeSlide(note, inputs);
    expect(result.grade).toBe(7);
    expect(result.time).toBeCloseTo(2.5);
    expect(result.slideProgress?.at(-1)?.hidden).toBe(note.slidePath.bars.length);
  });

  it('plays a generated connection table that crosses the same sensor twice', () => {
    const note = slide('1-4q7');
    const sensors = [0, 9, 10, 3, 12, 13, 14, 15, 8, 9, 10, 11, 12, 13, 6];
    const events = sensors.flatMap((sensor, i) => press(sensor, 1.5 + i * 0.07, 1.55 + i * 0.07));
    const result = judgeSlide(note, indexReplay(events));
    expect(result.grade).toBe(7);
    expect(result.slideProgress?.filter((event) => event.hidden === 6 || event.hidden === 40)).toHaveLength(2);
    expect(result.slideProgress?.at(-1)?.hidden).toBe(note.slidePath.bars.length);
  });

  it('uses the slowest of three WiFi queues and accepts both outer D alternatives', () => {
    const note = slide('1w5');
    const route = [
      ...press(0, 1, 1.1),
      ...press(15, 1.5, 1.6), ...press(8, 1.5, 1.6), ...press(9, 1.5, 1.7),
      ...press(14, 1.8, 2), ...press(16, 1.8, 2), ...press(10, 1.8, 2.1),
      down(12, 2.2), down(22, 2.3),
    ];
    expect(judgeSlide(note, indexReplay(route)).grade).toBe(1);
    const result = judgeSlide(note, indexReplay([...route, down(21, 2.33713)]));
    expect(result.grade).toBe(7);
    expect(result.time).toBeCloseTo(2.5);
    expect(result.slideProgress).toEqual([
      { time: 1.1, hidden: 2 }, { time: 1.7, hidden: 4 }, { time: 2.1, hidden: 7 },
      { time: 2.2, hidden: 9 }, { time: 2.33713, hidden: 11 },
    ]);
  });

  it('advances mines automatically until the judge frame, penalizing early completion', () => {
    const mine = slide('1-5m');
    const avoided = judgeSlide(mine, indexReplay([down(4, 2.4)]));
    expect(avoided).toMatchObject({ grade: 7, time: 2.5 });
    expect(avoided.slideProgress?.map((e) => e.hidden)).toEqual([4, 7, 12, 16, 19]);
    expect(avoided.slideStart).toBeUndefined();
    expect(judgeSlide(mine, indexReplay([down(4, 2.348)])).grade).toBe(7);
    const triggered = judgeSlide(mine, indexReplay([down(4, 2.2)]));
    expect(triggered.grade).toBe(14);
    expect(triggered.slideProgress?.at(-1)).toEqual({ time: 2.2, hidden: 19 });
    const wifi = judgeSlide(slide('1w5m'), indexReplay([]));
    expect(wifi.grade).toBe(7);
    expect(wifi.slideProgress?.map((e) => e.hidden)).toEqual([2, 5, 9, 11]);
  });
});
