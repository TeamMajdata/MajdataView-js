import { afterEach, expect, it, vi } from 'vitest';
import { loadChartText } from '../../src/core/chartCache';

afterEach(() => {
  vi.unstubAllGlobals();
});

it('shares a chart between preload and playback, even if one consumer aborts', async () => {
  const fetchChart = vi.fn(async () => new Response('&title=Test'));
  vi.stubGlobal('fetch', fetchChart);
  const controller = new AbortController();
  const preload = loadChartText('/shared');
  const cancelled = loadChartText('/shared', controller.signal);
  controller.abort();
  await expect(cancelled).rejects.toMatchObject({ name: 'AbortError' });
  await expect(preload).resolves.toBe('&title=Test');
  await expect(loadChartText('/shared')).resolves.toBe('&title=Test');
  expect(fetchChart).toHaveBeenCalledTimes(1);
});

it('allows a failed request to be retried', async () => {
  const fetchChart = vi.fn().mockResolvedValueOnce(new Response('', { status: 503 }))
    .mockResolvedValueOnce(new Response('ok'));
  vi.stubGlobal('fetch', fetchChart);
  await expect(loadChartText('/retry')).rejects.toThrow('503');
  await expect(loadChartText('/retry')).resolves.toBe('ok');
  expect(fetchChart).toHaveBeenCalledTimes(2);
});
