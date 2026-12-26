import { useRef, useState } from 'react';
import MajView, { type GameIORecord } from '../src';
import { defaultCover } from '../src/skin';

const skin = import.meta.env.BASE_URL;
const samples: { title: string; notes: string; at: number; replay?: GameIORecord[] }[] = [
  { title: 'Touch · 同区重叠', notes: '{16}B2h[2:1]/C/E5b,B2/C1,B2b/C1,B2/C1,E4h[2:1]/A2f/B3,,5,,C1f,', at: 0.875 },
  { title: 'TouchHold · 松开与回按', notes: '{4}Chf[2:1]/E6hb[2:1],', at: 1.425, replay: [
    { version: 1, inputId: 16, state: 1, timestampMs: 1000 },
    { version: 1, inputId: 30, state: 1, timestampMs: 1000 },
    { version: 1, inputId: 16, state: 0, timestampMs: 1350 },
    { version: 1, inputId: 16, state: 1, timestampMs: 1500 },
    { version: 1, inputId: 16, state: 0, timestampMs: 2000 },
    { version: 1, inputId: 30, state: 0, timestampMs: 2000 },
  ] },
  { title: 'SlideCode · 外环换轨', notes: '{4}4P891K5[2:1]b,', at: 1.875 },
  { title: 'SlideCode · 多段折返', notes: '{4}3P9A4Q9A6P9K1[2:1],', at: 1.75 },
  { title: 'Slide · 短连接', notes: '{4}1-4q7[0.5##0.1],', at: 1.525 },
  { title: 'WiFi · 三条分支', notes: '{4}3w7[2:1],', at: 1.75 },
  { title: 'Tap 与 Hold · 同押', notes: '{4}1xb/3h[2:1]/5x/7hb[2:1],', at: 0.925 },
];

const control = 'rounded-lg bg-slate-800 px-3 py-2 text-slate-100 enabled:hover:bg-slate-700 disabled:opacity-45';
const nearest = (seconds: number, fps: number) => Math.round(seconds * fps);

// Use the public player controls. The displayed timestamp and the seek target
// use the same zero as IORecorder, even during the negative count-in.
export default function FrameCheck() {
  const [index, setIndex] = useState(0);
  const [fps, setFps] = useState(120);
  const [playing, setPlaying] = useState(false);
  const item = samples[index];
  const [seekTo, setSeekTo] = useState({ seconds: item.at, key: 1 });
  const time = useRef(item.at);
  const readout = useRef<HTMLOutputElement>(null);
  function seekFrame(frame: number, rate = fps) {
    time.current = frame / rate;
    setSeekTo((previous) => ({ seconds: frame / rate, key: previous.key + 1 }));
  }
  function report(seconds: number) {
    time.current = seconds;
    if (readout.current) readout.current.value = '第 ' + nearest(seconds, fps) + ' 帧 · ' + seconds.toFixed(4) + ' s';
  }
  return (
    <main className="mx-auto max-w-4xl p-3 sm:p-6">
      <header className="mb-4 flex items-center justify-between gap-3">
        <h1 className="text-xl font-semibold">逐帧检查</h1>
        <a className="text-sm text-sky-300 hover:underline" href={skin}>返回播放器</a>
      </header>
      <div className="mb-3 flex flex-wrap gap-2 text-sm">
        <select className={control + ' min-w-0 flex-1'} aria-label="检查谱例" value={index}
          onChange={(event) => {
            const next = Number(event.target.value);
            setIndex(next);
            setPlaying(false);
            seekFrame(nearest(samples[next].at, fps));
          }}>
          {samples.map((s, i) => <option key={s.title} value={i}>{s.title}</option>)}
        </select>
        <select className={control} aria-label="Game 更新频率" value={fps}
          onChange={(event) => {
            const rate = Number(event.target.value);
            setFps(rate);
            if (!playing) seekFrame(nearest(time.current, rate), rate);
          }}>
          {[60, 90, 120, 144, 165, 240].map((hz) => <option key={hz} value={hz}>{hz} Hz</option>)}
        </select>
      </div>
      <div className="h-[min(68svh,640px)]">
        <MajView key={index} title={item.title} level={0} cover={defaultCover(skin)} skinBase={skin}
          chartText={'&first=1\n&inote_1=(120)' + item.notes} trackUrl={skin + 'clock.mp3'}
          autoplayFrameRate={fps} replay={item.replay} replayFrameRate={fps}
          settingsKey={false} mediaSession={false} seekTo={seekTo} onTime={report}
          onPlayingChange={setPlaying} showTimeline />
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-2 text-sm">
        <output ref={readout} aria-live="off" className="mr-auto w-full font-mono tabular-nums text-sky-200 sm:w-auto" />
        <button type="button" className={control} disabled={playing}
          onClick={() => seekFrame(nearest(time.current, fps) - 1)}>上一帧</button>
        <button type="button" className={control} disabled={playing}
          onClick={() => seekFrame(nearest(time.current, fps) + 1)}>下一帧</button>
        <button type="button" className={control} disabled={playing}
          onClick={() => seekFrame(nearest(item.at, fps))}>回到示例帧</button>
      </div>
      <p className="mt-4 text-sm text-slate-400">
        {item.replay ? '合成输入回放 · 中心 1.35 s 松开，1.50 s 回按' : '自动预览 · 首个音符在第 1 秒'}
        {playing && ' · 暂停后可逐帧查看'}
      </p>
      <code className="mt-1 block break-all text-sm text-slate-200">{'(120)' + item.notes}</code>
    </main>
  );
}
