// Reuses the player pipeline without loading Pixi, audio, PV or player profiles.
import {
  decodeReplay, indexReplay, isIndividualPlay, loadReplay, lookupReplay,
  type OnlinePlayRecord, type ReplayEvent, type ReplayJudgement,
} from '../src/core/replay';
import { withReplay } from '../src/core/replayChart';
import { compileChart, readMaidata } from '../src/core/simai.js';
import { scoreAt, scoreTimeline } from '../src/core/timeline.js';

interface Score {
  id: string;
  playRecordId?: string;
  hasRecord?: boolean;
  levelHash: string;
  acc: { dx: number; classic: number };
  dxScore: number;
  comboState: number;
}
type Step = Pick<ReplayJudgement, 'grade' | 'time' | 'headGrade' | 'slideProgress'> & {
  kind: string;
  combo: number;
  dxScore: number;
};
type Trace = { levelHash: string; notes: Step[] };

export function compareTrace(actual: Trace, expected: Trace) {
  if (actual.levelHash !== expected.levelHash || actual.notes.length !== expected.notes?.length) {
    throw Error('参考结果的难度哈希或音符数量不匹配');
  }
  const different = { grade: 0, headGrade: 0, time: 0, slideProgress: 0, combo: 0, dxScore: 0 };
  let first: number | null = null;
  // Allow for the float clock serialized by Game. Times are in seconds.
  const near = (a: number, b: number) => Math.abs(a - b) <= 0.00002;
  for (const [i, a] of actual.notes.entries()) {
    const b = expected.notes[i];
    if (a.kind !== b?.kind) throw Error('参考结果的音符种类不匹配，索引 ' + i);
    const mismatch = (key: keyof typeof different) => { first ??= i; different[key]++; };
    for (const key of ['grade', 'headGrade', 'combo', 'dxScore'] as const) {
      if (a[key] !== b[key]) mismatch(key);
    }
    if (!near(a.time, b.time)) mismatch('time');
    const left = a.slideProgress ?? [], right = b.slideProgress ?? [];
    if (left.length !== right.length || left.some((e, j) =>
      e.hidden !== right[j].hidden || !near(e.time, right[j].time))) mismatch('slideProgress');
  }
  return { first, different };
}

export function checkPlay(score: Score, level: number, text: string, events: ReplayEvent[], frameRate?: number) {
  if (!isIndividualPlay(score) || !score.levelHash ||
    !Number.isSafeInteger(score.dxScore) || !Number.isInteger(score.comboState) ||
    !Number.isFinite(score.acc?.dx) || !Number.isFinite(score.acc?.classic)) throw Error('缺少单次游玩的完整成绩');
  const original = compileChart(readMaidata(text), level);
  const { notes } = withReplay(original, indexReplay(events, frameRate));
  const timeline = scoreTimeline(notes);
  const final = scoreAt(timeline, timeline.length);
  const trace: Trace = { levelHash: score.levelHash, notes: new Array(notes.length) };
  const grades = Array<number>(15).fill(0);
  let slides = 0, arrowChanges = 0;
  for (const { index, time, score: { combo, dxScore } } of timeline) {
    const { kind, judgement } = notes[index];
    const { grade, headGrade, slideProgress } = judgement;
    trace.notes[index] = { kind, time, grade, headGrade, slideProgress, combo, dxScore };
    grades[grade]++;
    if (kind === 'slide') slides++;
    arrowChanges += slideProgress?.length ?? 0;
  }
  const recorded = { dxScore: score.dxScore, comboState: score.comboState, dx: score.acc.dx, classic: score.acc.classic };
  const computed = { dxScore: final.dxScore, comboState: final.comboState, dx: final.deluxe, classic: final.classic };
  const scoreMatched = recorded.dxScore === computed.dxScore && recorded.comboState === computed.comboState &&
    Math.abs(recorded.dx - computed.dx) < 1e-8 && Math.abs(recorded.classic - computed.classic) < 1e-8;
  const report = {
    frameRate: frameRate ?? null, inputs: events.length, notes: notes.length, slides, arrowChanges, grades,
    warnings: original.warnings.length, lastCombo: final.combo, maxCombo: final.maxCombo, recorded, computed, scoreMatched,
  };
  return { trace, report };
}

/** Use a saved /record response when the score and chart APIs are available separately. */
export async function checkOnlinePlay(id: string, apiBase: string, frameRate?: number, recording?: OnlinePlayRecord) {
  if (!/^https?:\/\//i.test(apiBase)) throw Error('命令行需要完整的 HTTP 或 HTTPS API 地址');
  if (recording !== undefined && (typeof recording?.playRecordId !== 'string'
    || recording.playRecordId.toLowerCase() !== id.toLowerCase())) throw Error('游玩 ID 不一致');
  const signal = AbortSignal.timeout(60_000);
  const { base, level, score, resources } = await lookupReplay(id, apiBase, signal);
  const events = recording ? decodeReplay(recording) : await loadReplay({ playRecordId: id, apiBase: base }, signal);
  if (!resources?.maidata?.url) throw Error('缺少回放谱面');
  const response = await fetch(new URL(resources.maidata.url, base + '/'), { signal });
  if (!response.ok) throw Error('谱面文本读取失败 (' + response.status + ')');
  return checkPlay(score, level, await response.text(), events, frameRate);
}
