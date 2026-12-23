import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import MajView, { MajViewHost, type MajViewProps } from '../../src';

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
