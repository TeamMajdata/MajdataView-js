// MajdataPlay IORecorder v1 uses physical zones (with C merged), on the music clock.
// mmfcapi db5e19e switched the wire timestamp from TimeSpan ticks to milliseconds.
type InputFields = { version: number; inputId: number; state: number };
export type GameIORecord = InputFields & (
  | { timestampMs: number; timestampTicks?: never }
  | { timestampTicks: number; timestampMs?: never }
);
export type ReplayData =
  | readonly GameIORecord[]
  | { records: readonly GameIORecord[] | null }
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
}

export interface ReplayJudgement {
  /** Time of the final result on the chart clock, in seconds. */
  time: number;
  /** MajdataPlay JudgeGrade, from Miss (0) through Perfect (7) to TooFast (14). */
  grade: number;
  headTime?: number;
  headGrade?: number;
  held?: ReplayPress[];
  slideStart?: number;
  slideProgress?: { time: number; hidden: number }[];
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
  if (!Number.isInteger(timestamp) || timestamp < -2147483648 || timestamp > 2147483647) throw invalid();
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
export function indexReplay(source: readonly ReplayEvent[]): ReplayInputs {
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
  return { events, byInput, presses };
}

/** Read an explicit host URL. The score lookup endpoint itself only returns score metadata. */
export async function loadReplay(url: string, signal?: AbortSignal): Promise<ReplayEvent[]> {
  const response = await fetch(url, { signal });
  if (!response.ok) throw Error(`回放请求失败 (${response.status})`);
  const type = response.headers.get('Content-Type')?.split(';', 1)[0].trim().toLowerCase();
  const data = type === 'application/octet-stream' ? await response.arrayBuffer() : await response.json();
  signal?.throwIfAborted();
  return decodeReplay(data);
}
