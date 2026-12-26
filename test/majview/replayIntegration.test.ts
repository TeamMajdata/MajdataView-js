import { expect, it } from 'vitest';
import { chart, replay } from '../../example/replay';
import { decodeReplay, indexReplay } from '../../src/core/replay';
import { withReplay } from '../../src/core/replayChart';
import { compileChart, readMaidata } from '../../src/core/simai.js';
import { hiddenArrows, slideProgress } from '../../src/core/slideMotion.js';
import { scoreAt, scoreTimeline, soundEvents } from '../../src/core/timeline.js';

it('plays the sample trace from either mmfcapi timestamp format with identical results', () => {
  const original = compileChart(readMaidata(chart), 0);
  const play = withReplay(original, indexReplay(decodeReplay(replay)));
  const ticks = replay.map(({ version, inputId, state, timestampMs }) => ({
    version, inputId, state, timestampTicks: timestampMs! * 10000,
  }));
  const old = withReplay(original, indexReplay(decodeReplay({ play_record_id: '123456789abcdef012345678', records: ticks })));
  expect(old.notes).toEqual(play.notes);
  expect(play.notes.map((n) => n.judgement.grade)).toEqual([7, 7, 10, 0, 7, 7, 7, 7, 7, 7, 7, 1]);
  expect(original.notes.every((n) => !n.judgement)).toBe(true);
  const scores = scoreTimeline(play.notes);
  expect(scoreAt(scores, 12)).toMatchObject({ combo: 8, dxScore: 28 });
  expect(scoreAt(scores, 4)).toMatchObject({ combo: 0, dxScore: 7 });
  expect(scoreAt(scores, 3)).toMatchObject({ combo: 3 });
  const straight = play.notes[7];
  const hidden = (time: number) => hiddenArrows(straight, time, slideProgress(straight, time));
  expect([7.24, 7.9, 7.24, 6.5].map(hidden)).toEqual([5, 19, 5, 0]);
  const sounds = soundEvents(play);
  expect(sounds).toContainEqual({ time: 3.44, name: 'tap_great', length: 0 });
  expect(sounds.filter((e) => e.time === 4).map((e) => e.name)).toEqual(['answer']);
  expect(sounds.filter((e) => e.name === 'slide').map((e) => e.time)).toEqual([7, 9]);
  expect(soundEvents(old)).toEqual(sounds);
});

it('does not consume an adjacent zone or crash on invalid lanes from the lenient reader', () => {
  const chart = compileChart({ inote_1: '(120){4}0,9,A9/B1,E9,1,' }, 0);
  expect(chart.warnings).toHaveLength(4);
  const play = withReplay(chart, indexReplay([{ inputId: 8, time: 1, state: 1 }]));
  expect(play.notes).toHaveLength(2);
  expect(play.notes[0]).toMatchObject({ kind: 'touch', area: 'B', lane: 1, each: false, judgement: { grade: 7 } });
  expect(play.notes[1].judgement.grade).toBe(0);
});
