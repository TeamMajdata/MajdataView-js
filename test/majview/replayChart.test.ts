import { afterEach, expect, it, vi } from 'vitest';
import { resolveReplayChart } from '../../src/replay';

const id = '123456789abcdef012345678';
const score = { id, playRecordId: id, chartId: '11111111-1111-1111-1111-111111111111', levelHash: 'a'.repeat(64) };
const info = {
  metadata: { title: 'Test', artist: 'Artist' },
  resources: { maidata: { url: '/maidata.txt' }, track: { url: '/track.mp3' }, coverArt: null, video: null },
  levelHashes: [null, null, null, 'b'.repeat(64), score.levelHash, null, null],
};

afterEach(() => vi.unstubAllGlobals());

it('resolves the difficulty by level hash and leaves downloading IO to the player', async () => {
  const request = vi.fn().mockResolvedValueOnce(Response.json(score)).mockResolvedValueOnce(Response.json(info));
  vi.stubGlobal('fetch', request);
  const { signal } = new AbortController();
  expect(await resolveReplayChart(id, { signal, apiBase: '/api3/api/', skinBase: '/skin/' })).toMatchObject({
    level: 4, chartUrl: '/maidata.txt', title: 'Test', artist: 'Artist', trackUrl: '/track.mp3',
    cover: '/skin/Default_Background.png', playRecordId: id, replayApiBase: '/api3/api',
  });
  expect(request.mock.calls).toEqual([
    ['/api3/api/maiscore/by-id/' + id, { signal }],
    ['/api3/api/maichart/' + score.chartId + '/info', { signal }],
  ]);
});

it('requires an individual play and does not silently select a different difficulty', async () => {
  const request = vi.fn().mockResolvedValueOnce(Response.json({ id, modifications: [{ playRecordId: id, type: 31 }] }))
    .mockResolvedValueOnce(Response.json(score)).mockResolvedValueOnce(Response.json({ ...info, levelHashes: [] }));
  vi.stubGlobal('fetch', request);
  await expect(resolveReplayChart(id)).rejects.toThrow('playRecordId');
  expect(request).toHaveBeenCalledOnce();
  await expect(resolveReplayChart(id)).rejects.toThrow('难度');
});

it('skips chart requests for a confirmed missing replay and accepts an available one', async () => {
  const request = vi.fn()
    .mockResolvedValueOnce(Response.json({ ...score, hasRecord: false }))
    .mockResolvedValueOnce(Response.json({ ...score, hasRecord: true }))
    .mockResolvedValueOnce(Response.json(info));
  vi.stubGlobal('fetch', request);
  await expect(resolveReplayChart(id)).rejects.toMatchObject({ status: 404 });
  expect(request).toHaveBeenCalledOnce();
  await expect(resolveReplayChart(id)).resolves.toMatchObject({ level: 4, playRecordId: id });
  expect(request).toHaveBeenCalledTimes(3);
});

it('uses the single-play id when by-id omits the redundant playRecordId', async () => {
  const current = { id, chartId: score.chartId, levelHash: score.levelHash };
  const request = vi.fn()
    .mockResolvedValueOnce(Response.json({ ...current, hasRecord: false }))
    .mockResolvedValueOnce(Response.json({ ...current, hasRecord: true }))
    .mockResolvedValueOnce(Response.json(info));
  vi.stubGlobal('fetch', request);
  await expect(resolveReplayChart(id)).rejects.toMatchObject({ status: 404 });
  await expect(resolveReplayChart(id)).resolves.toMatchObject({ level: 4, playRecordId: id });
  expect(request).toHaveBeenCalledTimes(3);
});

it('rejects an aggregate or conflicting identifiers even with a recording flag', async () => {
  for (const response of [
    { ...score, modifications: [] }, { ...score, id: '0'.repeat(24) }, { ...score, playRecordId: '0'.repeat(24) },
  ]) {
    const request = vi.fn().mockResolvedValue(Response.json({ ...response, hasRecord: true }));
    vi.stubGlobal('fetch', request);
    await expect(resolveReplayChart(id)).rejects.toThrow('playRecordId');
    expect(request).toHaveBeenCalledOnce();
  }
});

it('handles a deleted chart, missing media and an aborted lookup', async () => {
  const request = vi.fn().mockResolvedValueOnce(Response.json(score)).mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockResolvedValueOnce(Response.json(score)).mockResolvedValueOnce(Response.json({ ...info, resources: {} }))
    .mockResolvedValueOnce(Response.json(score));
  vi.stubGlobal('fetch', request);
  await expect(resolveReplayChart(id)).rejects.toThrow('404');
  await expect(resolveReplayChart(id)).rejects.toThrow('音频');
  const controller = new AbortController();
  const pending = resolveReplayChart(id, { signal: controller.signal });
  controller.abort();
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  expect(request).toHaveBeenCalledTimes(5);
});

it('reports a missing reverse proxy without exposing the host HTML as a JSON error', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('<html>Preview</html>', {
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  })));
  await expect(resolveReplayChart(id)).rejects.toThrow('反向代理');
});
