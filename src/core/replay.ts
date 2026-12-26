// MajdataPlay IORecorder v1 uses physical zones (with C merged), on the music clock.
// Different mmfcapi builds use milliseconds or TimeSpan ticks. Only the field name selects the unit.
type InputFields = { version: number; inputId: number; state: number };
export type GameIORecord = InputFields & (
  | { timestampMs: number; timestampTicks?: never }
  | { timestampTicks: number; timestampMs?: never }
);
export interface OnlinePlayRecord {
  playRecordId: string;
  records: readonly GameIORecord[];
}

export type ReplayData =
  | readonly GameIORecord[]
  | { playRecordId?: string; records: readonly GameIORecord[] | null }
  | ArrayBuffer
  | Uint8Array;

export interface ReplayEvent {
  time: number;
  inputId: number;
  state: 0 | 1;
}

export interface ReplayPress {
  start: number;
  end: number;
}

export interface ReplayInputs {
  events: ReplayEvent[];
  byInput: ReplayEvent[][];
  presses: ReplayPress[][];
  /** Optional Game update rate. The recording itself has no frame boundaries. */
  frameRate?: number;
}

export interface ReplayJudgement {
  /** Time of the final result on the chart clock, in seconds. */
  time: number;
  /** MajdataPlay JudgeGrade, from Miss (0) through Perfect (7) to TooFast (14). */
  grade: number;
  /** Order of ReportResult inside the sampled note pool, for simultaneous hits. */
  order?: number;
  headTime?: number;
  headGrade?: number;
  held?: ReplayPress[];
  /** Delayed first press/release of the body, or null if grace covered every check. */
  bodyTime?: number | null;
  /** First body update requesting the TouchHold riser, when sampled separately. */
  riserStart?: number;
  slideStart?: number;
  slideProgress?: { time: number; hidden: number }[];
}

// Game compares single-precision deltas in milliseconds. Keep chart and
// display times as doubles, rounding only where the C# judgement code does.
// A fractional &first can change which side of a Single boundary the sum
// lands on. The compiler supplies an override only where they differ.
export const gameNoteTime = (n: { time: number; gameTime?: number }) => n.gameTime ?? Math.fround(n.time);
export const gameSlideStart = (n: { travel: number; gameTravel?: number }) => n.gameTravel ?? Math.fround(n.travel);
export const gameMilliseconds = (seconds: number) => Math.fround(Math.fround(seconds) * 1000);
const frameMs = gameMilliseconds(1 / 60);
export const frameWindow = (frames: number) => Math.fround(frames * frameMs);

/** First update at or after a contact, with frame zero at the start of the music. */
export function frameAtOrAfter(time: number, fps: number): number {
  // Multiplication can push a time that is exactly on a frame just past it.
  // Compare against the time actually sampled instead of rounding contact times.
  const frame = Math.floor(time * fps);
  return frame / fps < time ? frame + 1 : frame;
}

/** First sampled time satisfying a monotone Game comparison on the single-precision clock. */
export function firstSample(near: number, fps: number, reached: (seconds: number) => boolean): number {
  const frame = frameAtOrAfter(near, fps);
  // Float rounding or a strict inequality can move the transition to either
  // side of the nominal frame. Bracket it without replaying empty frames.
  let lo = frame - 1, hi = frame;
  for (let span = 1; ; span *= 2) {
    if (!Number.isSafeInteger(lo) || !Number.isSafeInteger(hi)) throw Error('回放判定时间超出可采样范围');
    if (!reached(Math.fround(lo / fps)) && reached(Math.fround(hi / fps))) break;
    lo = frame - span;
    hi = frame + span;
  }
  while (hi - lo > 1) {
    const mid = lo + Math.floor((hi - lo) / 2);
    if (reached(Math.fround(mid / fps))) hi = mid;
    else lo = mid;
  }
  return hi / fps;
}

const RECORD_SIZE = 6;
const MAX_RECORDS = Math.floor(1024 * 1024 / RECORD_SIZE);
const sensorBase: Record<string, number> = { A: 0, B: 8, C: 16, D: 17, E: 25 };

export function sensorId(area: string, lane: number): number {
  return area === 'C' ? 16 : sensorBase[area] + lane - 1;
}

function checkCount(count: number) {
  if (count === 0) throw Error('没有可播放的输入记录');
  if (count > MAX_RECORDS) throw Error('回放超过记录数上限');
}

function decodeRecord(record: GameIORecord, index: number): ReplayEvent {
  const invalid = () => Error(`第 ${index + 1} 条回放记录格式错误`);
  if (!record || typeof record !== 'object') throw invalid();
  const { version, inputId, state, timestampMs, timestampTicks } = record;
  if (!Number.isInteger(version) || !Number.isInteger(inputId) || inputId < 0 || inputId > 255
    || (state !== 0 && state !== 1) || (timestampMs === undefined) === (timestampTicks === undefined)) {
    throw invalid();
  }
  if (version !== 1) throw Error(`不支持回放版本 ${version}`);
  const timestamp = timestampMs ?? timestampTicks;
  // The JSON from a legacy 11-byte document retains its signed Int64 tick count.
  if (!Number.isSafeInteger(timestamp)
    || (timestampMs !== undefined && (timestamp < -2147483648 || timestamp > 2147483647))) throw invalid();
  return { inputId, state, time: timestamp / (timestampMs === undefined ? 10_000_000 : 1000) };
}

/** Decode mmfcapi score records or the packed six-byte format. Raw binary defaults to milliseconds. */
export function decodeReplay(data: ReplayData, unit: 'ms' | 'ticks' = 'ms'): ReplayEvent[] {
  if (data instanceof ArrayBuffer || data instanceof Uint8Array) {
    const view = data instanceof ArrayBuffer
      ? new DataView(data)
      : new DataView(data.buffer, data.byteOffset, data.byteLength);
    if (view.byteLength % RECORD_SIZE !== 0) throw Error('回放数据长度错误');
    const count = view.byteLength / RECORD_SIZE;
    checkCount(count);
    return Array.from({ length: count }, (_, index) => {
      const offset = index * RECORD_SIZE;
      const flags = view.getUint8(offset);
      const timestamp = view.getInt32(offset + 2, true);
      return decodeRecord({
        version: flags & 0x7f,
        inputId: view.getUint8(offset + 1),
        state: flags >> 7,
        ...(unit === 'ms' ? { timestampMs: timestamp } : { timestampTicks: timestamp }),
      }, index);
    });
  }
  const records = data && typeof data === 'object' && 'records' in data ? data.records : data;
  if (records === null) throw Error('没有可播放的输入记录');
  if (!Array.isArray(records)) throw Error('回放缺少 records 数组');
  checkCount(records.length);
  return Array.from(records, decodeRecord);
}

/** Build once per play. Preserve release / re-press order at the same timestamp. */
export function indexReplay(source: readonly ReplayEvent[], frameRate?: number): ReplayInputs {
  if (frameRate !== undefined && (!Number.isFinite(frameRate) || frameRate < 1 || frameRate > 1000)) {
    throw Error('回放判定帧率须在 1 到 1000 Hz 之间');
  }
  const events: ReplayEvent[] = [];
  const byInput = Array.from({ length: 256 }, (): ReplayEvent[] => []);
  const presses = Array.from({ length: 256 }, (): ReplayPress[] => []);
  for (const event of [...source].sort((a, b) => a.time - b.time)) {
    const { inputId, state, time } = event;
    const changes = byInput[inputId];
    if ((changes.at(-1)?.state ?? 0) === state) continue;
    events.push(event);
    changes.push(event);
    const spans = presses[inputId];
    if (state) spans.push({ start: time, end: Infinity });
    else spans[spans.length - 1].end = time;
  }
  return { events, byInput, presses, frameRate };
}

export class ReplayRequestError extends Error {
  constructor(readonly status: number) {
    const reason = status === 400 ? '单次游玩 ID 格式错误'
      : status === 404 ? '找不到该次游玩或没有上传回放'
        : status === 500 ? '服务端无法读取回放数据' : '回放请求失败';
    super(`${reason} (${status})`);
    this.name = 'ReplayRequestError';
  }
}

type ReplayRequest = { playRecordId: string; apiBase?: string };

export function replayApiRoot(playRecordId: string, apiBase = '/api') {
  if (!/^[0-9a-f]{24}$/i.test(playRecordId)) throw new ReplayRequestError(400);
  return apiBase.replace(/\/+$/, '');
}

/** A missing API proxy can return the host's HTML entry page with status 200. */
export async function readReplayJson(response: Response) {
  if (response.headers.get('Content-Type')?.toLowerCase().includes('text/html')) {
    throw Error('回放接口返回了网页，请检查 API 地址或反向代理设置');
  }
  try {
    return await response.json();
  } catch (cause) {
    if (cause instanceof SyntaxError) throw Error('回放接口返回了无效的 JSON');
    throw cause;
  }
}

type ScoreIdentity = { id?: string; playRecordId?: string; hasRecord?: boolean; modifications?: unknown[] };

/** A best score can mix several plays. Only an individual score names a recording. */
export function isIndividualPlay(score: ScoreIdentity | null) {
  if (typeof score?.id !== 'string' || !score.id || score.modifications != null) return false;
  // The current API uses id + hasRecord. Older builds repeat id as playRecordId.
  if (score.playRecordId == null) return typeof score.hasRecord === 'boolean';
  return typeof score.playRecordId === 'string' && score.playRecordId.toLowerCase() === score.id.toLowerCase();
}

/** Shared by the player and the score check. */
export async function lookupReplay(playRecordId: string, apiBase?: string, signal?: AbortSignal) {
  const base = replayApiRoot(playRecordId, apiBase);
  const result = await fetch(`${base}/maiscore/by-id/${playRecordId}`, { signal });
  if (!result.ok) throw new ReplayRequestError(result.status);
  const score = await readReplayJson(result);
  signal?.throwIfAborted();
  if (!isIndividualPlay(score) || score.id.toLowerCase() !== playRecordId.toLowerCase()) {
    throw Error('请从最佳成绩的 modifications 中选择一次游玩的 playRecordId');
  }
  // Older APIs omit this flag. Only an explicit false rules out a recording.
  if (score.hasRecord === false) throw new ReplayRequestError(404);
  if (!score.chartId || !score.levelHash) throw Error('成绩缺少谱面或难度信息');

  const response = await fetch(`${base}/maichart/${encodeURIComponent(score.chartId)}/info`, { signal });
  if (!response.ok) throw Error(`回放谱面加载失败 (${response.status})`);
  const { metadata, resources, levelHashes } = await readReplayJson(response);
  signal?.throwIfAborted();
  const level = Array.isArray(levelHashes) ? levelHashes.indexOf(score.levelHash) : -1;
  if (level < 0) throw Error('当前谱面没有与本次游玩匹配的难度');
  return { base, score, level, metadata, resources };
}

/** GET /api/maiscore/{scoreId}/record expects one play, never an aggregate best score. */
export async function loadReplay(source: string | ReplayRequest, signal?: AbortSignal): Promise<ReplayEvent[]> {
  let url: string;
  if (typeof source === 'string') url = source;
  else {
    const base = replayApiRoot(source.playRecordId, source.apiBase);
    url = `${base}/maiscore/${source.playRecordId}/record`;
  }
  const response = await fetch(url, { signal });
  if (!response.ok) throw new ReplayRequestError(response.status);
  const type = response.headers.get('Content-Type')?.split(';', 1)[0].trim().toLowerCase();
  const data = type === 'application/octet-stream' ? await response.arrayBuffer() : await readReplayJson(response);
  signal?.throwIfAborted();
  if (typeof source !== 'string' && (typeof data?.playRecordId !== 'string'
    || data.playRecordId.toLowerCase() !== source.playRecordId.toLowerCase())) {
    throw Error('回放与请求的游玩 ID 不一致');
  }
  // X-Record-Size describes storage (6 or 11 bytes), not the JSON time unit.
  return decodeReplay(data);
}
