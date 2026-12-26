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
  it('checks the first slide sensor on the same 50 ms boundary as the Game clock', () => {
    const { notes } = compileChart({ first: '2.55', inote_1: '(150){16},1?-3[2:1],E' }, 0);
    const result = judgeSlide(notes[0], indexReplay([...press(9, 2.558, 2.602), ...press(2, 3.6, 4)], 120));
    // The B2 press is still held on frame 312 but has ended on frame 313.
    expect(result).toMatchObject({ slideStart: 312 / 120, time: 452 / 120, grade: 7 });
  });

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
    const framed = judgeSlide(note, indexReplay([...route, down(21, 2.33713)], 120));
    expect(framed).toMatchObject({ grade: 7, time: 303 / 120 });
    // A sampled WiFi keeps its two end arrows on the last touch frame.
    // Without a frame clock both updates share the event timestamp above.
    expect(framed.slideProgress?.at(-1)).toEqual({ time: 282 / 120, hidden: 11 });
    const sampled = { ...note, judgement: framed };
    expect(hiddenArrows(sampled, 281 / 120, 0)).toBe(9);
    expect(hiddenArrows(sampled, 282 / 120, 0)).toBe(11);
    expect(judgeSlide(note, indexReplay(route, 120))).toMatchObject({ grade: 1, time: 373 / 120 });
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

// Frame numbers from SingleSlideBase/WifiDrop with SlideCheck in OnPreUpdate
// and SensorCheck + MineCheck in OnUpdate, at zero phase.
describe('fixed-rate slide replay', () => {
  const line = slide('1-3');
  const finish = (at: number, fps?: number) =>
    judgeSlide(line, indexReplay([...press(9, 1.8, 2), down(2, at)], fps));

  it.each([
    [60, 140, 153],
    [120, 279, 303],
    [240, 557, 603],
    [59.94, 139, 152],
  ])('hides the final arrow before the guide star disappears at %s Hz', (fps, hide, end) => {
    const result = finish(2.318, fps);
    expect(result).toMatchObject({ grade: 7, time: end / fps });
    expect(result.slideProgress?.at(-1)).toEqual({ time: hide / fps, hidden: 13 });
  });

  it('judges on the update after the last contact and checks completion before timeout', () => {
    expect(finish(2.595).grade).toBe(7);
    expect(finish(2.595, 120)).toMatchObject({ grade: 4, time: 336 / 120 });
    // A press on the last eligible frame still counts. The 50 ms tail
    // needs seven Single subtractions, then one more update to emit End.
    const last = finish(3.1, 120);
    expect(last.time).toBe(381 / 120);
    expect(last.slideProgress?.at(-1)).toEqual({ time: 372 / 120, hidden: 13 });
    const missed = finish(3.1001, 120);
    expect(missed).toMatchObject({ grade: 1, time: 373 / 120 });
    expect(missed.slideProgress?.at(-1)?.hidden).toBe(9);
  });

  it('uses the held snapshot, including pre-held sensors but excluding sub-frame pulses', () => {
    const pulse = indexReplay([...press(9, 1.801, 1.803), down(2, 2.31)], 120);
    expect(judgeSlide(line, pulse)).toMatchObject({ grade: 0, slideProgress: [] });
    expect(pulse.presses[9]).toEqual([{ start: 1.801, end: 1.803 }]);
    // The Single delta at exactly 0.95 s is just below -0.05f.
    const held = indexReplay([...press(9, 0.8, 1.2), down(2, 1.23)], 120);
    expect(judgeSlide(line, held)).toMatchObject({ grade: 13, slideStart: 115 / 120, time: 166 / 120 });
    const early = { ...line, time: -0.5, travel: 0, end: 1 };
    const negative = indexReplay([...press(9, -0.6, -0.38), down(2, 0.216)], 120);
    expect(judgeSlide(early, negative)).toMatchObject({ slideStart: -65 / 120, time: 50 / 120 });
  });

  it('rechecks a held area one frame after releasing the area two steps behind', () => {
    const route = indexReplay([...press(0, 1.5, 1.763), ...press(16, 1.7, 2.12), down(4, 2.348)], 120);
    expect(judgeSlide(slide('1-5'), route).slideProgress).toEqual([
      { time: 212 / 120, hidden: 4 }, { time: 213 / 120, hidden: 10 },
      { time: 255 / 120, hidden: 12 }, { time: 282 / 120, hidden: 19 },
    ]);
  });

  it('advances mine queues between inputs at the actual rounded progress thresholds', () => {
    const empty = indexReplay([], 120);
    const mine = slide('1-5m');
    expect(judgeSlide(mine, empty)).toMatchObject({
      grade: 7, time: 302 / 120,
      slideProgress: [
        { time: 204 / 120, hidden: 4 }, { time: 229 / 120, hidden: 7 },
        { time: 253 / 120, hidden: 12 }, { time: 277 / 120, hidden: 16 },
        { time: 282 / 120, hidden: 19 },
      ],
    });
    expect(judgeSlide(mine, indexReplay([down(4, 2.23)], 120))).toMatchObject({ grade: 14, time: 289 / 120 });
    expect(judgeSlide(slide('1w5m'), empty).slideProgress).toEqual([
      { time: 210 / 120, hidden: 2 }, { time: 229 / 120, hidden: 5 },
      { time: 264 / 120, hidden: 9 }, { time: 281 / 120, hidden: 11 },
    ]);
  });

  it('does not iterate through an empty chart span or stall on a timer below Single resolution', () => {
    const inputs = indexReplay([down(9, 1.8), down(2, 2.1)], 120);
    // The 9.1 s countdown accumulates enough rounding error to require one
    // additional subtraction on the 120 Hz clock.
    expect(judgeSlide({ ...line, end: 51.5 }, inputs).time).toBe(1347 / 120);
    const long = { ...line, end: 1e11 };
    const silent = judgeSlide(long, indexReplay([], 1000));
    expect(silent.grade).toBe(0);
    expect(silent.time).toBeGreaterThan(1e10);
    const hit = judgeSlide(long, indexReplay([down(9, 1.8), down(2, 2)], 1000));
    expect(hit.time).toBeGreaterThan(1e10);
    expect(hit.time).toBeLessThan(long.end);
    expect(() => judgeSlide({ ...line, end: Number.MAX_VALUE }, indexReplay([], 120))).toThrow();
  });
});
