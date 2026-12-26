import { afterEach, describe, expect, it, vi } from 'vitest';
import { decodeReplay, firstSample, frameAtOrAfter, indexReplay, loadReplay, sensorId, type ReplayData } from '../../src/core/replay';

const press = { version: 1, inputId: 128, state: 1, timestampMs: 1000 };
const release = { ...press, timestampMs: 1050, state: 0 };
const packed = [0x81, 128, 0xe8, 3, 0, 0, 1, 128, 0x1a, 4, 0, 0];
const decoded = [{ inputId: 128, state: 1, time: 1 }, { inputId: 128, state: 0, time: 1.05 }];

describe('mmfcapi GameIORecord / MajdataPlay IORecorder v1', () => {
  it('locates strict and inclusive sample boundaries on the Game clock', () => {
    const target = Math.fround(30.1);
    expect(firstSample(30.1, 120, (t) => t >= target)).toBe(30.1);
    expect(firstSample(30.1, 120, (t) => t > target)).toBe(3613 / 120);
    expect(firstSample(60, 120, (t) => t >= 59)).toBe(59);
    expect(firstSample(60, 120, (t) => t >= 61)).toBe(61);
    expect(() => firstSample(Infinity, 120, () => false)).toThrow('时间');
    expect(() => firstSample(1, 120, () => false)).toThrow('时间');
  });

  it('samples exact frame boundaries without shifting the recorded click times', () => {
    for (const rate of [59.94, 60, 120, 144, 240, 1000]) {
      for (const frame of [-123, -1, 0, 1, 31, 1103, 29191]) {
        const at = frame / rate;
        expect(frameAtOrAfter(at, rate)).toBe(frame);
        expect(frameAtOrAfter(at - 1e-7, rate)).toBe(frame);
        expect(frameAtOrAfter(at + 1e-7, rate)).toBe(frame + 1);
      }
    }
    const events = decodeReplay([{ ...press, timestampMs: 1001 }]);
    expect(indexReplay(events, 120)).toMatchObject({ events, frameRate: 120 });
    expect(events[0].time).toBe(1.001);
    expect(indexReplay(events).frameRate).toBeUndefined();
    for (const rate of [NaN, Infinity, 0, -1, 1001]) expect(() => indexReplay(events, rate)).toThrow('帧率');
  });

  it('reads the documented button press from both score JSON and little-endian storage', () => {
    expect(decodeReplay({ records: [press, release] })).toEqual(decoded);
    expect(decodeReplay([press, release])).toEqual(decoded);
    expect(decodeReplay(new Uint8Array(packed).buffer)).toEqual(decoded);
    const bytes = new Uint8Array([255, ...packed, 255]);
    expect(decodeReplay(bytes.subarray(1, -1))).toEqual(decoded);
  });

  it('keeps signed milliseconds, including the lead-in and int32 boundaries', () => {
    expect(decodeReplay(new Uint8Array([129, 16, 0, 0, 0, 128, 1, 16, 255, 255, 255, 127])))
      .toEqual([{ inputId: 16, state: 1, time: -2147483.648 }, { inputId: 16, state: 0, time: 2147483.647 }]);
    expect(decodeReplay([{ ...press, timestampMs: -16 }])[0].time).toBe(-0.016);
  });

  it('uses the explicit field or unit for older ticks without inferring a time scale', () => {
    const first = { version: 1, inputId: 128, state: 1, timestampTicks: 10000000 };
    expect(decodeReplay([first])[0]).toEqual(decoded[0]);
    expect(decodeReplay(new Uint8Array([0x81, 128, 128, 150, 152, 0]), 'ticks')[0]).toEqual(decoded[0]);
  });

  it('rejects missing, invalid, empty and unsupported recordings instead of playing perfect hits', () => {
    for (const bad of [
      false, 1, 'records', null, { play_record_id: 'id' }, { records: null }, [], [null], [{}],
      [{ ...press, inputId: -1 }], [{ ...press, inputId: 256 }], [{ ...press, inputId: 1.5 }],
      [{ ...press, version: 2 }], [{ ...press, state: true }], [{ ...press, state: 2 }],
      [{ ...press, timestampMs: -2147483649 }], [{ ...press, timestampMs: 2147483648 }],
      [{ ...press, timestampTicks: 0 }], [{ ...press, timestampMs: '2' }],
      Array(174763).fill(press), new Uint8Array(0), new Uint8Array(5), new Uint8Array(6),
    ]) expect(() => decodeReplay(bad as ReplayData)).toThrow();
  });

  it('maps the eight physical lanes and merged centre independently of screen rotation', () => {
    expect(['A', 'B', 'C', 'D', 'E'].map((area) => sensorId(area, 1))).toEqual([0, 8, 16, 17, 25]);
    expect(['A', 'B', 'C', 'D', 'E'].map((area) => sensorId(area, 8))).toEqual([7, 15, 16, 24, 32]);
  });

  it('keeps stable same-ms release / press pairs and open holds when seeking', () => {
    const events = decodeReplay([release, press, press, { ...press, timestampMs: 1050 }, { ...press, inputId: 0 }]);
    const inputs = indexReplay(events);
    expect(events[0].state).toBe(0);
    expect(inputs.events.map((e) => e.time)).toEqual([1, 1, 1.05, 1.05]);
    expect(inputs.byInput[128].map((e) => e.state)).toEqual([1, 0, 1]);
    expect(inputs.presses[128]).toEqual([{ start: 1, end: 1.05 }, { start: 1.05, end: Infinity }]);
    expect(inputs.presses[0]).toEqual([{ start: 1, end: Infinity }]);
    expect(inputs.presses[16]).toEqual([]);
  });
});

describe('replay loading', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('accepts JSON and packed responses and passes cancellation to fetch', async () => {
    const controller = new AbortController();
    const fetch = vi.fn()
      .mockResolvedValueOnce(Response.json({ records: [press, release] }))
      .mockResolvedValueOnce(new Response(new Uint8Array(packed), { headers: { 'Content-Type': 'application/octet-stream' } }));
    vi.stubGlobal('fetch', fetch);
    expect(await loadReplay('/play.json', controller.signal)).toEqual(decoded);
    expect(fetch).toHaveBeenCalledWith('/play.json', { signal: controller.signal });
    expect(await loadReplay('/play.bin')).toEqual(decoded);
  });

  it('rejects HTTP errors and responses completed after cancellation', async () => {
    const controller = new AbortController();
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(Response.json([press, release])));
    await expect(loadReplay('/missing')).rejects.toThrow('404');
    const late = loadReplay('/late', controller.signal);
    controller.abort();
    await expect(late).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('mmfcapi GET /api/maiscore/{scoreId}/record', () => {
  const playRecordId = '123456789abcdef012345678';
  const ticks = (timestampTicks: number, state: number) => ({ version: 1, inputId: 128, state, timestampTicks });
  afterEach(() => vi.unstubAllGlobals());

  it('accepts both the current millisecond response and earlier tick responses for six-byte records', async () => {
    const request = vi.fn();
    vi.stubGlobal('fetch', request);
    for (const records of [[press, release], [ticks(10_000_000, 1), ticks(10_500_000, 0)]]) {
      request.mockResolvedValueOnce(Response.json({ play_record_id: playRecordId, records }, { headers: { 'X-Record-Size': '6' } }));
      expect(await loadReplay({ playRecordId })).toEqual(decoded);
    }
    expect(request).toHaveBeenCalledWith('/api/maiscore/' + playRecordId + '/record', { signal: undefined });
  });

  it('supports a proxy prefix and legacy timestamps beyond 32 bits, even when the header is not exposed', async () => {
    const request = vi.fn();
    vi.stubGlobal('fetch', request);
    for (const headers of [new Headers({ 'X-Record-Size': '11' }), new Headers()]) {
      request.mockResolvedValueOnce(Response.json({ play_record_id: playRecordId, records: [ticks(2 ** 32, 1)] }, { headers }));
      const events = await loadReplay({ playRecordId: playRecordId.toUpperCase(), apiBase: '/api3/api/' });
      expect(events[0].time).toBeCloseTo(429.4967296, 7);
      expect(request).toHaveBeenLastCalledWith('/api3/api/maiscore/' + playRecordId.toUpperCase() + '/record', { signal: undefined });
    }
  });

  it('requires play_record_id even when the response has valid input events', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ records: [press] })));
    await expect(loadReplay({ playRecordId })).rejects.toThrow('ID');
  });

  it('never interprets an aggregate or an unrelated play as the requested replay', async () => {
    const request = vi.fn()
      .mockResolvedValueOnce(Response.json({ modifications: [{ play_record_id: playRecordId, type: 31 }] }))
      .mockResolvedValueOnce(Response.json({ play_record_id: '000000000000000000000000', records: [press] }));
    vi.stubGlobal('fetch', request);
    await expect(loadReplay({ playRecordId: 'bad/id' })).rejects.toMatchObject({ status: 400 });
    expect(request).not.toHaveBeenCalled();
    await expect(loadReplay({ playRecordId })).rejects.toThrow('ID');
    await expect(loadReplay({ playRecordId })).rejects.toThrow('ID');
  });

  it.each([400, 404, 500])('exposes HTTP %i without falling back to autoplay', async (status) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status })));
    await expect(loadReplay({ playRecordId })).rejects.toMatchObject({ name: 'ReplayRequestError', status });
  });
});
