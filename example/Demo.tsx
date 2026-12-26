import { useEffect, useRef, useState, type FormEvent } from 'react';
import MajView, { type MajViewProps, type MarkRange } from '../src';
import { resolveReplayChart } from '../src/replay';
import { defaultCover } from '../src/skin';
import { chart, replay } from './replay';

const skin = import.meta.env.BASE_URL;
const sample: MajViewProps = {
  title: 'MajView', level: 0, cover: defaultCover(skin), skinBase: skin,
  trackUrl: skin + 'clock.mp3', chartText: chart, replay,
};

export default function Demo() {
  const [showReplay, setShowReplay] = useState(false);
  const [frameRate, setFrameRate] = useState<number>();
  const [song, setSong] = useState(sample);
  const [jump, setJump] = useState<MajViewProps['jump']>(null);
  const [range, setRange] = useState<MarkRange | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  const openPlay = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const id = String(new FormData(event.currentTarget).get('playRecordId')).trim();
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    setError('');
    try {
      const props = await resolveReplayChart(id, {
        apiBase: import.meta.env.VITE_MMFC_API_BASE, skinBase: skin, signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      setJump(null);
      setSong(props);
      setShowReplay(true);
    } catch (cause) {
      if (!controller.signal.aborted) setError((cause as Error).message);
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  };

  return (
    <main className="mx-auto max-w-4xl p-3 sm:p-6">
      <header className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold">{song === sample ? 'MajdataView-js' : song.title}</h1>
        <div className="flex rounded-lg bg-slate-800 p-1 text-sm">
          {['自动预览', '输入回放'].map((label, i) => (
            <button
              key={label}
              type="button"
              aria-pressed={showReplay === Boolean(i)}
              className="cursor-pointer rounded-md px-3 py-1.5 text-slate-300 aria-pressed:bg-sky-300 aria-pressed:text-slate-950"
              onClick={() => setShowReplay(Boolean(i))}
            >
              {label}
            </button>
          ))}
        </div>
      </header>
      <div className="h-[min(72svh,680px)]">
        <MajView
          {...song}
          playRecordId={showReplay ? song.playRecordId : undefined}
          replay={showReplay ? song.replay : undefined}
          replayFrameRate={showReplay ? frameRate : undefined}
          settingsKey="MajViewDemo"
          jump={jump}
          onMarkRange={setRange}
          gestures
          shortcuts
          showTimeline
        />
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm">
        <p className="text-slate-300">
          {song === sample && (showReplay ? '模拟回放中第 3 个音符早按，第 4 个漏按。' : '示例使用短节拍音。')}
          {showReplay ? '蓝色为触区，黄色为外键。' : <>共 {range?.maxCombo ?? '—'} 个音符。</>}
        </p>
        {showReplay && (
          <label className="flex items-center gap-2 text-slate-300">
            判定采样
            <select
              className="rounded-lg bg-slate-800 px-2 py-2 text-slate-100"
              value={frameRate ?? ''}
              onChange={(e) => setFrameRate(e.target.value ? Number(e.target.value) : undefined)}
            >
              <option value="">按事件</option>
              {[59.94, 60, 90, 120, 144, 165, 240].map((hz) =>
                <option key={hz} value={hz}>{hz} Hz</option>)}
            </select>
          </label>
        )}
        <button
          type="button"
          className="cursor-pointer rounded-lg bg-slate-700 px-3 py-2 hover:bg-slate-600"
          disabled={!range || range.maxCombo < 3}
          onClick={() => setJump({ kind: 'combo', key: Date.now(), value: 3 })}
        >
          {showReplay ? '跳到第 3 个判定' : '跳到第 3 连击'}
        </button>
      </div>
      <a className="mt-4 inline-block text-sm text-sky-200 hover:underline" href="?frames=1">
        逐帧检查音符动画
      </a>
      <details className="mt-4 text-sm">
        <summary className="cursor-pointer text-sky-200">载入在线回放</summary>
        <form className="mt-3 flex flex-wrap items-center gap-2" onSubmit={openPlay}>
          <label htmlFor="play-id">单次游玩 ID</label>
          <input
            id="play-id" name="playRecordId" required autoComplete="off"
            placeholder="playRecordId" className="min-w-0 flex-1 rounded-lg bg-slate-800 px-3 py-2 font-mono"
          />
          <button className="cursor-pointer rounded-lg bg-sky-300 px-3 py-2 text-slate-950" disabled={loading}>
            {loading ? '加载中…' : '载入'}
          </button>
          {song !== sample && (
            <button type="button" className="cursor-pointer px-2 py-2" disabled={loading}
              onClick={() => { setError(''); setSong(sample); setJump(null); }}>
              返回示例
            </button>
          )}
        </form>
        {error && <p className="mt-2 text-rose-300" role="alert">{error}</p>}
      </details>
    </main>
  );
}
