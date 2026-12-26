import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import MajView, { MajViewHost, type MajViewProps } from '../../src';
import { Transport } from '../../src/core/audio.js';

const board = vi.hoisted(() => ({ render: vi.fn(), setChart: vi.fn(), destroy: vi.fn() }));
const create = vi.hoisted(() => vi.fn(async () => board));
vi.mock('../../src/core/renderer.js', () => ({ Board: { create } }));

const props: MajViewProps = {
  chartText: '&inote_1=(120){4}1,2,3,4,',
  level: 0,
  title: 'Preview',
  cover: 'cover.png',
  trackUrl: 'track.mp3',
  mediaSession: false,
  settingsKey: false,
};
let container: HTMLElement;
let root: Root;
let idle: () => void;

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('requestIdleCallback', (callback: () => void) => { idle = callback; });
  container = document.createElement('div');
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

it('renders with no site provider, resolves the skin and cancels pending audio on unmount', async () => {
  const range = vi.fn();
  await act(async () => root.render(<MajView {...props} skinBase="/custom" judgeArea onMarkRange={range} />));
  expect(create).toHaveBeenCalledWith(expect.anything(), 'webgl', '/custom/', expect.anything());
  expect(container.querySelector('.majview-background img')?.getAttribute('src')).toBe('/custom/Default_Background.png');
  expect(container.querySelector('select[aria-label="播放速度"]')).toBeTruthy();
  expect(range).toHaveBeenLastCalledWith(expect.objectContaining({ maxCombo: 4 }));
  await act(async () => root.render(null));
  expect(range).toHaveBeenLastCalledWith(null);
  expect(board.destroy).toHaveBeenCalledOnce();
  const audio = vi.fn();
  vi.stubGlobal('AudioContext', audio);
  idle();
  expect(audio).not.toHaveBeenCalled();
});

it('keeps the board and last good chart during editor changes and host re-renders', async () => {
  const settings = document.createElement('div');
  const onTextError = vi.fn();
  const error = vi.fn();
  const render = (chartText: string) => act(async () => root.render(
    <MajViewHost.Provider value={{ translate: key => 'test-' + key, error }}>
      <MajView {...props} chartText={chartText} settingsOpen settingsHost={settings} onTextError={onTextError} />
    </MajViewHost.Provider>,
  ));
  await render('&inote_1=(120){4}1,');
  expect(settings.textContent).toContain('test-SettingNoteSpeed');
  expect(container.querySelector('[aria-label="test-Play"]')).toBeTruthy();
  board.setChart.mockClear();
  await render('&inote_1=');
  expect(error).toHaveBeenCalledOnce();
  expect(onTextError).toHaveBeenLastCalledWith(expect.any(String));
  expect(board.setChart).not.toHaveBeenCalled();
  await render('&inote_1=(120){4}1,2,');
  expect(onTextError).toHaveBeenLastCalledWith(null);
  expect(board.setChart).toHaveBeenCalledOnce();
  expect(create).toHaveBeenCalledOnce();
});

it.each([false, true])('keeps the previous chart during invalid timing edits (replay %s)', async (recording) => {
  const onTextError = vi.fn(), onReplayError = vi.fn();
  const show = (notes: string) => act(async () => root.render(
    <MajView {...props} chartText={'&inote_1=' + notes} replay={recording ? replay : undefined}
      onTextError={onTextError} onReplayError={onReplayError} />,
  ));
  await show('(120){4}1,');
  const first = board.setChart.mock.lastCall![0];
  for (const bad of ['(120){4}1h[0:1],', '(120){4}1-5[0:1],', '(0){4}1,2,']) {
    await show(bad);
    expect(onTextError).toHaveBeenLastCalledWith(expect.stringContaining('音符时间'));
    expect(board.setChart.mock.lastCall![0]).toBe(first);
    expect(onReplayError).not.toHaveBeenCalled();
  }
  await show('(120){4}1h[4:1],');
  expect(onTextError).toHaveBeenLastCalledWith(null);
  expect(board.setChart.mock.lastCall![0].notes[0].kind).toBe('hold');
  expect(create).toHaveBeenCalledOnce();
});

it('downloads the video again after an error, and gives up if it fails right away', async () => {
  const load = vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
  await act(async () => root.render(<MajView {...props} videoUrl="video.mp4" preloadVideo />));
  const video = () => container.querySelector('video')!;
  const first = video();
  expect(load.mock.contexts).toEqual([first]);

  await act(async () => first.dispatchEvent(new Event('loadeddata')));
  expect(first.className).toBe('visible');
  await act(async () => first.dispatchEvent(new Event('error')));
  const second = video();
  expect(second).not.toBe(first);
  expect(second.className).toBe('');
  expect(load.mock.contexts).toEqual([first, second]);

  // 重新加载成功后不能再换一次元素
  await act(async () => second.dispatchEvent(new Event('loadeddata')));
  expect(video()).toBe(second);
  expect(second.className).toBe('visible');

  await act(async () => second.dispatchEvent(new Event('error')));
  expect(video()).toBe(second);
  expect(second.className).toBe('');
  expect(load).toHaveBeenCalledTimes(2);
  load.mockRestore();
});

const replay = [
  { version: 1, inputId: 128, state: 1, timestampMs: -60 },
  { version: 1, inputId: 128, state: 0, timestampMs: 40 },
  { version: 1, inputId: 1, state: 1, timestampMs: 500 },
];

it('uses provided IO in preference to a URL, rejudges live edits and returns to autoplay', async () => {
  const request = vi.fn();
  vi.stubGlobal('fetch', request);
  const render = (changes: Partial<MajViewProps>) =>
    act(async () => root.render(<MajView {...props} {...changes} />));
  await render({ replay, replayUrl: '/unused' });
  expect(request).not.toHaveBeenCalled();
  expect(container.querySelector('.majview-replay')?.textContent).toBe('回放');
  const initial = board.setChart.mock.lastCall![0];
  expect(initial.notes.map((n: { judgement: { grade: number } }) => n.judgement.grade)).toEqual([10, 7, 0, 0]);
  expect(initial.replay.presses[128]).toEqual([{ start: -0.06, end: 0.04 }]);

  await render({ replay, chartText: '&inote_1=(120){4}3,2,' });
  const edit = board.setChart.mock.lastCall![0];
  expect(edit.replay).toBe(initial.replay);
  expect(edit.notes[0].judgement).toEqual({ time: 0.15, grade: 0 });
  expect(initial.notes[0].judgement.grade).toBe(10);

  await render({ replay: null });
  expect(board.setChart.mock.lastCall![0].notes[0].judgement).toEqual({ time: -1 / 60, grade: 7 });
  expect(board.setChart.mock.lastCall![0].replay).toBeUndefined();
  expect(container.querySelector('.majview-replay')).toBeNull();
  expect(create).toHaveBeenCalledOnce();
});

it('cancels replaced replay requests and applies a seek that arrived during loading', async () => {
  let resolve!: (response: Response) => void;
  const request = vi.fn()
    .mockReturnValueOnce(new Promise<Response>((done) => { resolve = done; }))
    .mockResolvedValueOnce(Response.json({ records: replay }));
  vi.stubGlobal('fetch', request);
  const onReplayError = vi.fn();
  const render = (replayUrl: string) => act(async () => root.render(
    <MajView {...props} replayUrl={replayUrl} onReplayError={onReplayError} seekTo={{ seconds: 0.6, key: 1 }} />,
  ));
  await render('/pending');
  const signal = request.mock.calls[0][1].signal;
  expect(board.setChart).not.toHaveBeenCalled();
  await render('/other');
  expect(signal.aborted).toBe(true);
  expect(board.setChart).toHaveBeenCalledOnce();
  expect(board.render).toHaveBeenLastCalledWith(0.6);
  await act(async () => resolve(new Response(null, { status: 404 })));
  expect(onReplayError).not.toHaveBeenCalled();
  expect(board.setChart).toHaveBeenCalledOnce();
});

it('surfaces bad recordings separately from chart errors and recovers on a new play', async () => {
  const onReplayError = vi.fn(), onTextError = vi.fn();
  const render = (data: MajViewProps['replay']) => act(async () => root.render(
    <MajView {...props} replay={data} onReplayError={onReplayError} onTextError={onTextError} />,
  ));
  await render({ records: null });
  expect(container.querySelector('[role="status"]')?.textContent).toContain('回放加载失败');
  expect(onReplayError).toHaveBeenCalledWith(expect.any(Error));
  expect(onTextError).toHaveBeenLastCalledWith(null);
  expect(container.querySelector('button[aria-label="播放"]')?.hasAttribute('disabled')).toBe(true);
  expect(board.setChart).not.toHaveBeenCalled();
  await render(new Uint8Array([129, 128, 0, 0, 0, 0]));
  expect(container.querySelector('[role="status"]')).toBeNull();
  expect(board.setChart.mock.lastCall![0].notes[0].judgement).toEqual({ time: 0, grade: 7 });
});

it('loads a single mmfcapi play and only re-requests when its identity changes', async () => {
  const first = '123456789abcdef012345678', second = '23456789abcdef0123456789';
  const request = vi.fn()
    .mockResolvedValueOnce(Response.json({ play_record_id: first, records: replay }))
    .mockResolvedValueOnce(Response.json({ code: 40400, message: 'No such replay' }, { status: 404 }));
  vi.stubGlobal('fetch', request);
  const onReplayError = vi.fn();
  const render = (playRecordId: string) => act(async () => root.render(
    <MajView {...props} replayApiBase="/api3/api" playRecordId={playRecordId} onReplayError={onReplayError} />,
  ));
  await render(first);
  expect(request.mock.calls[0][0]).toBe('/api3/api/maiscore/' + first + '/record');
  expect(board.setChart.mock.lastCall![0].notes[0].judgement.grade).toBe(10);
  await render(first);
  expect(request).toHaveBeenCalledOnce();
  await render(second);
  expect(request.mock.calls[1][0]).toBe('/api3/api/maiscore/' + second + '/record');
  expect(onReplayError).toHaveBeenCalledWith(expect.objectContaining({ status: 404 }));
  expect(container.querySelector('.majview-replay')).toBeNull();
});

it('keeps an external stop command pending while the replay loads', async () => {
  let resolve!: (response: Response) => void;
  vi.stubGlobal('fetch', () => new Promise<Response>((done) => { resolve = done; }));
  await act(async () => root.render(
    <MajView {...props} replayUrl="/play" seekTo={{ seconds: 0.6, key: 2 }} command={{ type: 'stop', key: 3 }} />,
  ));
  await act(async () => resolve(Response.json({ records: replay })));
  expect(board.render).toHaveBeenCalledWith(0.6);
  expect(board.render).toHaveBeenLastCalledWith(-2);
});

it('jumps to the new play when the source and jump change together', async () => {
  let resolve!: (response: Response) => void;
  vi.stubGlobal('fetch', () => new Promise<Response>((done) => { resolve = done; }));
  await act(async () => root.render(<MajView {...props} />));
  await act(async () => root.render(
    <MajView {...props} replayUrl="/play" jump={{ kind: 'combo', value: 3, key: 1 }} />,
  ));
  await act(async () => resolve(Response.json({ records: replay })));
  // The third note misses 150 ms after the 1.0 s target, then the jump adds 1 ms.
  expect(board.render.mock.lastCall![0]).toBeCloseTo(1.151);

  await act(async () => root.render(
    <MajView {...props} jump={{ kind: 'combo', value: 3, key: 2 }} />,
  ));
  // Game autoplay reports the third hit on frame 59, before the 1 s target.
  expect(board.render.mock.lastCall![0]).toBeCloseTo(59 / 60 + 0.001);
});

it.each([undefined, 1000])('keeps a combo jump between distinct replay results at %s Hz', async (fps) => {
  const data = [0, 0, fps ? 10_000 : 1].map((ticks, i) => ({
    version: 1, inputId: 128 + i, state: 1, timestampTicks: 10_000_000 + ticks,
  }));
  const jump = (value: number) => act(async () => root.render(
    <MajView {...props} chartText={'&first=1\n&inote_1=(120){4}1/2/3,'} replay={data}
      replayFrameRate={fps} jump={{ kind: 'combo', value, key: value }} />,
  ));
  await jump(1);
  const times = board.setChart.mock.lastCall![0].notes.map((n: { judgement: { time: number } }) => n.judgement.time);
  const first = board.render.mock.lastCall![0];
  expect(first).toBeGreaterThanOrEqual(times[1]);
  expect(first).toBeLessThan(times[2]);
  await jump(2);
  expect(board.render).toHaveBeenLastCalledWith(first);
  await jump(3);
  expect(board.render).toHaveBeenLastCalledWith(times[2] + 0.001);
});

function setFirstOffset(ms: number) {
  const label = Array.from(container.querySelectorAll('label')).find((item) => item.textContent === 'First 偏移')!;
  const slider = label.control!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(slider, String(ms));
  slider.dispatchEvent(new Event('input', { bubbles: true }));
}

it('redraws the paused replay with the new First offset on every input', async () => {
  await act(async () => root.render(
    <MajView {...props} replay={replay} settingsOpen seekTo={{ key: 1, seconds: 1 }} />,
  ));
  for (const ms of [300, 500, -200, 0]) {
    await act(async () => setFirstOffset(ms));
    expect(board.render).toHaveBeenLastCalledWith(1 - ms / 1000);
  }
});

function useLocalTrack(duration: number) {
  vi.stubGlobal('AudioContext', class {
    currentTime = 0;
    state = 'running';
    async resume() {}
    close() {}
    createGain() { return { gain: {}, connect() {}, disconnect() {} }; }
    createBufferSource() { return { playbackRate: {}, connect() {}, disconnect() {}, start() {}, stop() {} }; }
  });
  return vi.spyOn(Transport, 'load').mockImplementation(async (context, _url, chart, settings) =>
    new Transport(context, { duration }, {}, chart, settings));
}

it.each(['seek', 'gesture'])('stops the player and host at the replay end on %s', async (mode) => {
  const load = useLocalTrack(10);
  const onPlayingChange = vi.fn();
  const show = (seekTo?: MajViewProps['seekTo']) => act(async () => root.render(
    <MajView {...props} judgeArea gestures replay={replay} onPlayingChange={onPlayingChange}
      command={{ type: 'playPause', key: 1 }} seekTo={seekTo} />,
  ));
  try {
    await show();
    expect(onPlayingChange).toHaveBeenLastCalledWith(true);
    if (mode === 'seek') await show({ key: 1, seconds: 10 });
    else {
      const scene = container.querySelector<HTMLElement>('.majview-scene')!;
      scene.getBoundingClientRect = () => new DOMRect(0, 0, 100, 100);
      for (const [event, x] of [['pointerdown', 0], ['pointermove', 100], ['pointerup', 100]] as const) {
        await act(async () => scene.dispatchEvent(new PointerEvent(event, { bubbles: true, pointerId: 1, clientX: x })));
      }
    }
    expect(onPlayingChange).toHaveBeenLastCalledWith(false);
    expect(board.render).toHaveBeenLastCalledWith(10);
    expect(container.querySelector('button[aria-label="播放"]')).toBeTruthy();
  } finally {
    load.mockRestore();
  }
});

it('reserves the final replay animation after First changes, including while audio is pending', async () => {
  const load = useLocalTrack(3.6);
  const data = [
    [9, 1100, 1], [9, 1400, 0], [2, 2300, 1], [2, 2400, 0],
  ].map(([inputId, timestampMs, state]) => ({ version: 1, inputId, timestampMs, state }));
  const show = (first: number, seekTo?: MajViewProps['seekTo']) => act(async () => root.render(
    <MajView {...props} chartText={'&first=' + first + '\n&inote_1=(120){4}1?-3[2:1],'} replay={data}
      replayFrameRate={120} settingsOpen seekTo={seekTo} />,
  ));
  const end = () => Number(container.querySelector<HTMLInputElement>('input[aria-label="播放位置"]')!.max);
  try {
    await show(1);
    expect(end()).toBeCloseTo(3.3);
    await act(async () => setFirstOffset(500));
    expect(end()).toBeCloseTo(3.8);
    await show(1, { key: 1, seconds: 3.8 });
    expect(board.render.mock.lastCall![0]).toBeCloseTo(3.3);
    await act(async () => {
      idle();
      await load.mock.results[0].value;
    });
    const transport = await load.mock.results[0].value;
    expect(transport.duration).toBeCloseTo(3.8);
    expect(transport.time).toBeCloseTo(3.8);
    // Reducing the offset clamps the position and keeps the full audio track.
    await act(async () => setFirstOffset(100));
    expect(end()).toBe(3.6);
    expect(transport.time).toBe(3.6);
    expect(board.render.mock.lastCall![0]).toBeCloseTo(3.5);
    await show(3);
    const chartEnd = board.setChart.mock.lastCall![0].notes[0].judgement.time + 0.8;
    expect(end()).toBeCloseTo(chartEnd + 0.1);
    await act(async () => setFirstOffset(-500));
    expect(end()).toBeCloseTo(chartEnd - 0.5);
    expect(load).toHaveBeenCalledOnce();
  } finally {
    load.mockRestore();
  }
});

it.each([false, true])('preserves early input and clamps both ends on First changes (audio %s)', async (ready) => {
  const load = useLocalTrack(0.2);
  const data = [{ version: 1, inputId: 128, state: 1, timestampMs: -2250 }];
  const onTime = vi.fn();
  const show = (seekTo?: MajViewProps['seekTo']) => act(async () => root.render(
    <MajView {...props} replay={data} settingsOpen onTime={onTime} seekTo={seekTo} />,
  ));
  try {
    await show();
    if (ready) await act(async () => {
      idle();
      await load.mock.results[0].value;
    });
    const position = container.querySelector<HTMLInputElement>('input[aria-label="播放位置"]')!;
    const end = Number(position.max);
    await act(async () => setFirstOffset(-500));
    expect(Number(position.min)).toBe(-2.75);
    expect(position.valueAsNumber).toBe(-2.75);
    expect(Number(position.max)).toBeCloseTo(end - 0.5);
    expect(onTime).toHaveBeenLastCalledWith(-2.75);
    expect(board.render).toHaveBeenLastCalledWith(-2.25);
    await show({ key: 1, seconds: -2.5 });
    await act(async () => setFirstOffset(500));
    expect(onTime).toHaveBeenLastCalledWith(-1.75);
    await show({ key: 2, seconds: end + 0.4 });
    await act(async () => setFirstOffset(0));
    expect(onTime).toHaveBeenLastCalledWith(end);
  } finally {
    load.mockRestore();
  }
});

it('resamples autoplay in place without changing IO timing or enabling replay feedback', async () => {
  const show = (autoplayFrameRate: number, data?: typeof replay) => act(async () => root.render(
    <MajView {...props} chartText={'&first=1.007\n&inote_1=(120){4}1,'}
      replay={data} autoplayFrameRate={autoplayFrameRate} />,
  ));
  await show(60);
  const original = board.setChart.mock.lastCall![0];
  expect(original.notes[0].time).toBe(1.007);
  expect(original.notes[0].judgement.time).toBe(1);
  await show(120);
  const sampled = board.setChart.mock.lastCall![0];
  expect(sampled.autoplayFrameRate).toBe(120);
  expect(sampled.notes[0].time).toBe(1.007);
  expect(sampled.notes[0].judgement.time).toBe(119 / 120);
  expect(original.notes[0].judgement.time).toBe(1);
  expect(sampled.replay).toBeUndefined();
  expect(container.querySelector('.majview-replay')).toBeNull();
  await show(120, replay);
  const actual = board.setChart.mock.lastCall![0];
  expect(actual.autoplayFrameRate).toBeUndefined();
  expect(actual.notes[0].judgement.time).toBeCloseTo(1.157, 9);
  expect(actual.notes[0].judgement.grade).toBe(0);
  await show(240, replay);
  expect(board.setChart.mock.lastCall![0]).toBe(actual);
  expect(create).toHaveBeenCalledOnce();
});

it('rewinds to the new lead-in on a simultaneous local replay switch and stop', async () => {
  await act(async () => root.render(<MajView {...props} />));
  const early = [{ ...replay[0], timestampMs: -3250 }];
  await act(async () => root.render(
    <MajView {...props} replay={early} command={{ type: 'stop', key: 1 }} />,
  ));
  expect(board.render).toHaveBeenLastCalledWith(-3.25);
});

it('preloads the demo clock once and applies the selected replay speed', async () => {
  vi.stubGlobal('AudioContext', class {
    close() {}
    createGain() { return { gain: {}, connect() {}, disconnect() {} }; }
    async decodeAudioData() { return { duration: 10 }; }
  });
  const fetch = vi.fn(async (_url: string | URL) => new Response(new Uint8Array(1)));
  vi.stubGlobal('fetch', fetch);
  const load = vi.spyOn(Transport, 'load');
  try {
    await act(async () => root.render(
      <MajView {...props} skinBase="/" trackUrl="/clock.mp3" replay={replay} rate={1.5} />,
    ));
    await act(async () => {
      idle();
      await load.mock.results[0].value;
    });
    const transport = await load.mock.results[0].value;
    expect(transport.rate).toBe(1.5);
    expect(fetch.mock.calls.filter(([url]) => String(url).endsWith('/clock.mp3'))).toHaveLength(1);
    expect(transport.song).toBe(transport.samples.clock);
  } finally {
    load.mockRestore();
  }
});

it('rejudges a recording at the selected Game update rate without refetching or seeking', async () => {
  const recorded = [{ version: 1, inputId: 128, state: 1, timestampMs: 1155 }];
  const request = vi.fn(async () => Response.json({ records: recorded }));
  vi.stubGlobal('fetch', request);
  const show = (replayFrameRate?: number, chartText = '&first=1.007\n&inote_1=(120){4}1,') => act(async () =>
    root.render(<MajView {...props} chartText={chartText} replayUrl="/session" replayFrameRate={replayFrameRate}
      seekTo={{ key: 1, seconds: 0.6 }} />));
  const result = () => board.setChart.mock.lastCall![0].notes[0].judgement;
  await show();
  expect(result()).toMatchObject({ time: 1.155, grade: 1 });
  await show(120);
  expect(result()).toMatchObject({ time: 139 / 120, grade: 0 });
  expect(board.render).toHaveBeenLastCalledWith(0.6);
  await show(60, '&first=1.155\n&inote_1=(120){4}1,');
  expect(result()).toMatchObject({ time: 70 / 60, grade: 7 });
  await show();
  expect(result()).toMatchObject({ time: 1.155, grade: 1 });
  expect(request).toHaveBeenCalledOnce();
  expect(create).toHaveBeenCalledOnce();
});

it('uses the most recent update rate after a pending download and recovers invalid rates', async () => {
  let resolve!: (response: Response) => void;
  const request = vi.fn(() => new Promise<Response>((done) => { resolve = done; }));
  vi.stubGlobal('fetch', request);
  const onReplayError = vi.fn();
  const show = (replayFrameRate: number) => act(async () =>
    root.render(<MajView {...props} replayUrl="/session" replayFrameRate={replayFrameRate} onReplayError={onReplayError} />));
  await show(60);
  await show(120);
  expect(request).toHaveBeenCalledOnce();
  await act(async () => resolve(Response.json({ records: replay })));
  expect(board.setChart.mock.lastCall![0].replay.frameRate).toBe(120);
  await show(-1);
  expect(onReplayError).toHaveBeenCalledOnce();
  expect(container.querySelector('[role="status"]')?.textContent).toContain('帧率');
  expect(container.querySelector('.majview-replay')).toBeNull();
  await show(240);
  await act(async () => resolve(Response.json({ records: replay })));
  expect(board.setChart.mock.lastCall![0].replay.frameRate).toBe(240);
  expect(container.querySelector('[role="status"]')).toBeNull();
});

it.each(['resample', 'replace'])('keeps pending audio only for the same replay (%s)', async (change) => {
  vi.stubGlobal('AudioContext', class {
    async resume() {}
    close() {}
  });
  let ready!: (transport: Transport) => void;
  const pending = new Promise<Transport>((resolve) => { ready = resolve; });
  const load = vi.spyOn(Transport, 'load').mockReturnValue(pending);
  const audio = {
    start: vi.fn(), setChart: vi.fn(), move: vi.fn(), setFirstOffset: vi.fn(),
    dispose: vi.fn(), events: [], samples: {}, time: 0, duration: 10, rate: 1,
  };
  const show = (replayFrameRate?: number, data = replay) => act(async () => root.render(
    <MajView {...props} judgeArea replay={data} replayFrameRate={replayFrameRate} command={{ type: 'playPause', key: 1 }} />,
  ));
  try {
    await show();
    expect(container.querySelector('[role="status"]')?.textContent).toContain('加载音乐');
    if (change === 'replace') {
      await show(120, replay.slice(0, 2));
      await act(async () => ready(audio as unknown as Transport));
      expect(audio.dispose).toHaveBeenCalledOnce();
      expect(audio.start).not.toHaveBeenCalled();
      expect(board.setChart.mock.lastCall![0].replay.events).toHaveLength(2);
      return;
    }
    await show(120);
    expect(container.querySelector('[role="status"]')?.textContent).toContain('加载音乐');
    await act(async () => ready(audio as unknown as Transport));
    expect(load).toHaveBeenCalledOnce();
    expect(audio.setChart.mock.lastCall![0].replay.frameRate).toBe(120);
    expect(audio.start).toHaveBeenCalledOnce();
    expect(audio.dispose).not.toHaveBeenCalled();
    expect(container.querySelector('[role="status"]')).toBeNull();
  } finally {
    load.mockRestore();
  }
});
