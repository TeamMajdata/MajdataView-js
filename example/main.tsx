import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import MajView, { type MajViewProps, type MarkRange } from '../src';
import { defaultCover } from '../src/skin';
import './style.css';

const skin = import.meta.env.BASE_URL;
const chart = '&title=MajView\n&first=2.5\n&inote_1=(120){4}1,2,3,4,5,6,7,8,';

function Demo() {
  const [jump, setJump] = useState<MajViewProps['jump']>(null);
  const [range, setRange] = useState<MarkRange | null>(null);
  return (
    <main className="mx-auto max-w-4xl p-3 sm:p-6">
      <h1 className="mb-4 text-xl font-semibold">MajdataView-js</h1>
      <div className="h-[min(72svh,680px)]">
        <MajView
          title="MajView"
          level={0}
          cover={defaultCover(skin)}
          skinBase={skin}
          trackUrl={skin + 'clock.mp3'}
          chartText={chart}
          settingsKey="MajViewDemo"
          jump={jump}
          onMarkRange={setRange}
          gestures
          shortcuts
          showTimeline
        />
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm">
        <p className="text-slate-300">示例使用短节拍音，共 {range?.maxCombo ?? '—'} 个音符。</p>
        <button
          type="button"
          className="cursor-pointer rounded-lg bg-slate-700 px-3 py-2 hover:bg-slate-600"
          disabled={!range || range.maxCombo < 3}
          onClick={() => setJump({ kind: 'combo', key: Date.now(), value: 3 })}
        >
          跳到第 3 连击
        </button>
      </div>
    </main>
  );
}

createRoot(document.getElementById('root')!).render(<StrictMode><Demo /></StrictMode>);
