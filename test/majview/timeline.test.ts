import { describe, expect, it } from 'vitest';
import { chartDuration, chartStart, displayIndex, hanabiTimeline, holdSpan, noteSpeed, sameEvents, soundEvents, touchDuration } from '../../src/core/timeline.js';

it('matches the Unity Single speed curve before chart HS is applied', () => {
  for (const [setting, speed, duration] of [
    [0.1, 1.64591694, 28.9323769],
    [7.5, 12.3725109, 0.468566746],
    [20, 30.1759224, 0.183648527],
  ]) {
    expect(noteSpeed(setting)).toBe(Math.fround(speed));
    expect(noteSpeed(-setting)).toBe(-Math.fround(speed));
    expect(touchDuration(setting)).toBe(Math.fround(duration));
  }
});

type Note = { kind: string; time: number; end: number; travel?: number; mine?: boolean; brk?: boolean; ex?: boolean; firework?: boolean };
const tap = (time: number, extra: Partial<Note> = {}): Note => ({ kind: 'tap', time, end: time, ...extra });
const answers = (notes: Note[]) => soundEvents({ notes }).filter((e) => e.name === 'answer').map((e) => e.time);

describe('MajView sound events (aligned with MajdataPlay NoteAudioManager)', () => {
  it('plays one answer for notes at the same time', () => {
    expect(answers([tap(1), tap(1), tap(1)])).toEqual([1]);
  });

  it('merges answers less than one 60fps frame apart, keeping the first', () => {
    expect(answers([tap(1), tap(1.01), tap(1.02)])).toEqual([1, 1.02]);
  });

  it('adds an answer at the end of a hold, but not for holds shorter than a frame', () => {
    expect(answers([{ kind: 'hold', time: 1, end: 2 }])).toEqual([1, 2]);
    expect(answers([{ kind: 'hold', time: 1, end: 1.01 }])).toEqual([1]);
  });

  it('never answers for a slide path or a mine', () => {
    expect(answers([{ kind: 'slide', time: 1, travel: 1.25, end: 2 }, tap(3, { mine: true })])).toEqual([]);
  });

  it('touch holds start only the riser, stop it at the end and play a tap judge there (TouchHoldDrop)', () => {
    const events = soundEvents({ notes: [{ kind: 'touchHold', time: 1, end: 2.5 }] })
      .filter((e) => e.name !== 'answer')
      .map((e) => [e.name, e.time, e.length]);
    expect(events).toEqual([['touchHold_riser', 1, 1.5], ['judge', 2.5, 0]]);
  });

  it('ends every long hold with a plain tap judge, even EX and break holds (HoldDrop.End)', () => {
    const judgesAt = (hold: Partial<Note>) =>
      soundEvents({ notes: [{ kind: 'hold', time: 1, end: 2, ...hold }] })
        .filter((e) => e.time === 2 && e.name.startsWith('judge'))
        .map((e) => e.name);
    expect(judgesAt({})).toEqual(['judge']);
    expect(judgesAt({ ex: true })).toEqual(['judge']);
    expect(judgesAt({ brk: true })).toEqual(['judge']);
  });

  it('merging notes a few ms apart keeps one-shot sounds full length', () => {
    const merged = soundEvents({ notes: [tap(80.7273), tap(80.7386)] }).filter((e) => e.name === 'judge' || e.name === 'answer');
    expect(merged.map((e) => [e.name, e.time, e.length])).toEqual([['answer', 80.7273, 0], ['judge', 80.7273, 0]]);
  });

  it('requests each sound at most once per frame', () => {
    const judges = soundEvents({ notes: [tap(1), tap(1.005), tap(1.5)] }).filter((e) => e.name === 'judge');
    expect(judges.map((e) => e.time)).toEqual([1, 1.5]);
  });
});

describe('MajView display windows', () => {
  const settings = { NoteSpeed: 75, TouchSpeed: 75 };

  it('keeps a note with a negative HS in the display window', () => {
    // <HS*-0.5> scrolls backwards: the note comes from outside the ring, so it has to be
    // visible before its time instead of dropping out of the timeline (the chart used to
    // go blank from the first reverse section).
    const [entry] = displayIndex([{ kind: 'tap', time: 10, end: 10, lane: 1, speed: -0.5 }], settings);
    expect(entry.from).toBeLessThan(10);
    expect(entry.to).toBeGreaterThanOrEqual(10);
  });

  it('keeps a reverse touch and hold in the display window', () => {
    const entries = displayIndex(
      [
        { kind: 'touch', time: 10, end: 10, lane: 1, speed: -0.5 },
        { kind: 'hold', time: 10, end: 11, lane: 2, speed: -1 },
      ],
      settings,
    );
    for (const entry of entries) {
      expect(entry.from).toBeLessThan(10);
      expect(entry.to).toBeGreaterThan(10);
    }
  });
});

describe('hold body (aligned with MajdataPlay HoldDrop)', () => {
  const hold = { kind: 'hold', time: 10, end: 11, lane: 1 };
  // 1000px per second keeps the numbers exact: 1s before the head it is 1000px away.
  const speed = 10;

  it('pins the tail at the inner radius and hides the end point until it appears', () => {
    expect(holdSpan(9.5, hold, speed)).toEqual({ head: 122.5, tail: 122.5, endVisible: false, size: 140 });
  });

  it('stops the head at the judgment ring once it has passed', () => {
    expect(holdSpan(10.5, hold, speed)).toEqual({ head: 480, tail: 122.5, endVisible: false, size: 497.5 });
  });

  it('shows the end point once the tail has left the inner radius', () => {
    const span = holdSpan(10.7, hold, speed);
    expect(span.head).toBe(480);
    expect(span.tail).toBeCloseTo(180, 6);
    expect(span.endVisible).toBe(true);
    expect(span.size).toBeCloseTo(440, 6);
  });

  it('draws a hold with a negative HS exactly like a positive one', () => {
    const forward = holdSpan(10.5, hold, speed);
    const reverse = holdSpan(10.5, hold, -speed);
    expect(reverse).toEqual(forward);
    expect(reverse).toEqual({ head: 480, tail: 122.5, endVisible: false, size: 497.5 });
  });
});

describe('MajView clocks (aligned with MajdataPlay AnswerSoundSchedule)', () => {
  const clocks = (notes: Note[], firstBpm = 120) =>
    soundEvents({ notes, firstBpm }).filter((e) => e.name === 'clock').map((e) => e.time);

  it('puts four clocks before zero when a note falls within the first four beats', () => {
    expect(clocks([tap(0)])).toEqual([-2, -1.5, -1, -0.5]);
    expect(clocks([tap(0)], 60)).toEqual([-4, -3, -2, -1]);
    expect(chartStart({ notes: [tap(0)], firstBpm: 120 })).toBe(-2);
  });

  it('starts the clocks at zero when the first note comes later', () => {
    expect(clocks([tap(2)])).toEqual([0, 0.5, 1, 1.5]);
    expect(chartStart({ notes: [tap(2)], firstBpm: 120 })).toBe(0);
  });
});

describe('sameEvents', () => {
  const chart = (first: number) => ({
    notes: [
      { kind: 'tap', time: first, end: first },
      { kind: 'hold', time: first + 1, end: first + 2 },
    ],
  });

  it('treats the same schedule as unchanged', () => {
    expect(sameEvents(soundEvents(chart(4.11)), soundEvents(chart(4.11)))).toBe(true);
  });

  it('notices a chart shift such as a new &first', () => {
    // 改了 First 之后音效要重新排：这就是「音频还在按旧 first 播」的回归点
    expect(sameEvents(soundEvents(chart(4.11)), soundEvents(chart(6.11)))).toBe(false);
  });

  it('notices a different event list', () => {
    expect(sameEvents(soundEvents(chart(0)), soundEvents({ notes: [{ kind: 'tap', time: 0, end: 0 }] }))).toBe(false);
  });
});
describe('Game effect lifetimes', () => {
  const settings = { NoteSpeed: 75, TouchSpeed: 75 };
  const note = { kind: 'tap', time: 1, end: 1, lane: 1, speed: 1 };

  it('restarts the lane text on a miss while the previous hit continues until a hold head', () => {
    const entries = displayIndex([
      note,
      { ...note, time: 1.05, end: 1.05, judgement: { grade: 0, time: 1.2 } },
      { ...note, kind: 'hold', time: 1.3, end: 2, judgement: { grade: 7, time: 2, headGrade: 7, headTime: 1.29 } },
    ], settings);
    expect(entries[0]).toMatchObject({ textUntil: 1.2, effectUntil: 1.29, to: 1.29 });
    expect(entries[1].textUntil).toBe(2);
    expect(entries[2].to).toBe(2.8);
  });

  it('keeps Touch, TouchHold and lane effects independent and shares one centre slot', () => {
    const touch = { ...note, kind: 'touch', area: 'C' };
    const entries = displayIndex([
      note, touch,
      { ...touch, kind: 'touchHold', end: 1.1 },
      { ...touch, time: 1.2, end: 1.2, lane: 2 },
    ], settings);
    expect(entries.find((e: { n: Note }) => e.n === touch)?.effectUntil).toBe(1.2);
    expect(entries.find((e: { n: Note }) => e.n === note)?.effectUntil).toBe(1.8);
    expect(entries.find((e: { n: Note }) => e.n.kind === 'touchHold')?.textUntil).toBeCloseTo(1.9);
  });

  it('uses actual judgement times for early visibility, late fireworks and the end of playback', () => {
    const touch = { ...note, kind: 'touch', area: 'B', firework: true };
    const notes = [
      touch, { ...touch, judgement: { grade: 14, time: 1.1 } },
      { ...touch, judgement: { grade: 3, time: 1.22 } },
    ];
    expect(hanabiTimeline(notes).map((e: { time: number }) => e.time)).toEqual([1, 1.22]);
    expect(chartDuration({ notes })).toBeCloseTo(2.62);
    const [early] = displayIndex([{ ...note, speed: 100, judgement: { time: 0.9, grade: 12 } }], settings);
    expect(early.from).toBe(0.9);
  });
});

describe('replay audio', () => {
  it('keeps the chart answers while feedback follows the player and misses stay silent', () => {
    const events = soundEvents({ notes: [
      { ...tap(1), judgement: { time: 0.94, grade: 10 } },
      { ...tap(2), judgement: { time: 2.15, grade: 0 } },
      { ...tap(3), brk: true, judgement: { time: 3.03, grade: 6 } },
      { ...tap(4), mine: true, judgement: { time: 4, grade: 14 } },
    ] });
    expect(events.map((e) => [e.time, e.name])).toEqual([
      [0.94, 'tap_great'], [1, 'answer'], [2, 'answer'], [3, 'answer'], [3.03, 'judge_break'], [4, 'tap_miss'],
    ]);
  });

  it('keeps a successful TouchHold riser until the tail even if the body is released early', () => {
    const events = soundEvents({ notes: [
      { kind: 'touchHold', time: 1, end: 2.45, judgement: {
        time: 2.45, grade: 1, headGrade: 7, headTime: 1, held: [{ start: 1, end: 1.5 }],
      } },
    ] });
    const risers = events.filter((e) => e.name === 'touchHold_riser');
    expect(risers).toHaveLength(1);
    expect(risers[0].time).toBe(1);
    expect(risers[0].length).toBeCloseTo(1.45);
  });

  it('gates recovered touch risers on held spans and suppresses a missed firework', () => {
    const events = soundEvents({ notes: [
      { kind: 'touchHold', time: 1, end: 4, judgement: { time: 4, grade: 1, headGrade: 0, held: [
        { start: 1.5, end: 2 }, { start: 3.5, end: 4 },
      ] } },
      { kind: 'touch', time: 3, end: 3, firework: true, judgement: { grade: 0, time: 3.3 } },
    ] });
    expect(events.filter((e) => e.name !== 'answer')).toEqual([
      { time: 1.5, name: 'touchHold_riser', length: 0.5 },
      { time: 3.5, name: 'touchHold_riser', length: 0.5 },
      { time: 4, name: 'tap_good', length: 0 },
    ]);
  });

  it('uses separate head/tail grades and only sounds a slide the player started', () => {
    const events = soundEvents({ notes: [
      { kind: 'hold', time: 1, end: 2, ex: true, judgement: { time: 2, grade: 3, headGrade: 7, headTime: 0.91 } },
      { kind: 'slide', travel: 3, end: 4, judgement: { grade: 0, time: 4.6 } },
      { kind: 'slide', travel: 5, end: 6, brk: true, judgement: { grade: 7, time: 6.1, slideStart: 5.1 } },
    ] });
    expect(events.filter((e) => e.name !== 'answer').map((e) => [e.name, e.time])).toEqual([
      ['judge_ex', 0.91], ['tap_great', 2], ['slide_break_start', 5.1], ['slide_break_slide', 6.1], ['break', 6.1],
    ]);
  });
});

it('preserves recorded contacts before the first clock and after the last judgement', () => {
  const notes = [tap(3)];
  const replay = { events: [{ time: -1, state: 1 }, { time: 5, state: 0 }] };
  expect(chartStart({ notes, firstBpm: 120, replay })).toBe(-1);
  expect(chartDuration({ notes, replay })).toBe(5);
  expect(chartDuration({ notes, replay: { events: [{ time: 5, state: 1 }] } })).toBeCloseTo(5.35);
});
