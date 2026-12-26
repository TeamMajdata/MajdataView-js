import { afterEach, expect, it, vi } from 'vitest';
import { chart, replay } from '../../example/replay';
import { checkOnlinePlay, checkPlay, compareTrace } from '../../scripts/replay-check';
import { decodeReplay } from '../../src/core/replay';
import reference120 from '../fixtures/replay/game-120.json';

const id = '123456789abcdef012345678';
const score = {
  id, playRecordId: id, chartId: 'chart', levelHash: 'a'.repeat(64), comboState: 0, dxScore: 28,
  acc: { dx: 84.49615384615385, classic: 84.61538461538461 },
};
const info = {
  levelHashes: [null, score.levelHash], resources: { maidata: { url: '/maidata.txt' }, track: { url: '/track.mp3' } },
};
afterEach(() => vi.unstubAllGlobals());

it('matches Game at 120 Hz and catches timing drift even when the final score matches', () => {
  // Frozen C# results for the synthetic example, indexed in chart order.
  const sampled = checkPlay(score, 0, chart, decodeReplay(replay), 120);
  expect(sampled.report.scoreMatched).toBe(true);
  expect(compareTrace(sampled.trace, reference120).first).toBeNull();
  const eventOnly = checkPlay(score, 0, chart, decodeReplay(replay));
  expect(eventOnly.report.scoreMatched).toBe(true);
  expect(compareTrace(eventOnly.trace, reference120).different).toMatchObject({
    grade: 0, combo: 0, dxScore: 0, slideProgress: 2,
  });
});

it('compares a single play, loads only IO and chart text, and omits player information', async () => {
  const request = vi.fn()
    .mockResolvedValueOnce(Response.json({ ...score, playRecordId: undefined, playerId: 'private', hasRecord: true }))
    .mockResolvedValueOnce(Response.json(info))
    .mockResolvedValueOnce(Response.json({ playRecordId: id, records: replay }))
    .mockResolvedValueOnce(new Response(chart.replace('inote_1', 'inote_2')));
  vi.stubGlobal('fetch', request);
  const { report, trace } = await checkOnlinePlay(id, 'https://test.example/api');
  expect(request.mock.calls.map(([url]) => String(url))).toEqual([
    'https://test.example/api/maiscore/by-id/' + id, 'https://test.example/api/maichart/chart/info',
    'https://test.example/api/maiscore/' + id + '/record', 'https://test.example/maidata.txt',
  ]);
  expect(report).toMatchObject({ scoreMatched: true, inputs: 48, notes: 12, slides: 2, maxCombo: 8, lastCombo: 8 });
  expect(trace.notes[3]).toMatchObject({ grade: 0, combo: 0, dxScore: 7 });
  expect(trace.notes[7].slideProgress?.at(-1)?.hidden).toBe(19);
  expect(JSON.stringify({ report, trace })).not.toMatch(/playerId|private|inputId|playRecordId/);
});

it('compares the original note indices and individual arrow transitions even with equal totals', () => {
  const { trace } = checkPlay(score, 0, chart, decodeReplay(replay));
  const reference = structuredClone(trace);
  expect(compareTrace(trace, reference).first).toBeNull();
  reference.notes[7].slideProgress![1].hidden++;
  reference.notes[8].time += 0.01;
  reference.notes[9].combo++;
  reference.notes[10].grade++;
  reference.notes[10].headGrade = 0;
  reference.notes[10].dxScore--;
  expect(compareTrace(trace, reference)).toEqual({
    first: 7, different: { grade: 1, headGrade: 1, time: 1, slideProgress: 1, combo: 1, dxScore: 1 },
  });
  expect(() => compareTrace(trace, { ...reference, levelHash: 'other' })).toThrow('难度');
});

it('checks the submitted score independently of any reference trace', () => {
  const play = (changes: Partial<typeof score>) => checkPlay({ ...score, ...changes }, 0, chart, decodeReplay(replay));
  expect(play({ dxScore: 29 }).report.scoreMatched).toBe(false);
  expect(play({ comboState: 1 }).report.scoreMatched).toBe(false);
  expect(play({ acc: { ...score.acc, dx: 100 } }).report.scoreMatched).toBe(false);
  expect(() => play({ playRecordId: 'other' })).toThrow('单次游玩');
});

it('rejects an exported recording from a different play before reading any game files', async () => {
  const request = vi.fn();
  vi.stubGlobal('fetch', request);
  await expect(checkOnlinePlay(id, 'https://test.example/api', 120,
    { playRecordId: '23456789abcdef0123456789', records: replay })).rejects.toThrow('ID');
  expect(request).not.toHaveBeenCalled();
});

it('accepts an exported recording and fetches only its score, metadata and chart', async () => {
  const request = vi.fn().mockResolvedValueOnce(Response.json(score)).mockResolvedValueOnce(Response.json(info))
    .mockResolvedValueOnce(new Response(chart.replace('inote_1', 'inote_2')));
  vi.stubGlobal('fetch', request);
  const { report } = await checkOnlinePlay(id, 'https://test.example/api', 120, { playRecordId: id, records: replay });
  expect(report).toMatchObject({ frameRate: 120, scoreMatched: true });
  expect(request).toHaveBeenCalledTimes(3);
  expect(request.mock.calls.some(([url]) => String(url).endsWith('/record'))).toBe(false);
});
