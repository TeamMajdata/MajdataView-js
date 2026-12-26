import { frameWindow, gameMilliseconds, sensorId, type ReplayInputs, type ReplayJudgement, type ReplayPress } from './replay';
import { lowerBound } from './timeline.js';

type Note = {
  kind: string;
  time: number;
  end: number;
  lane: number;
  area?: string;
  mine?: boolean;
  ex?: boolean;
  each?: boolean;
};

const FRAME = 1 / 60;
const EPS = 1e-9;
const touch = (n: Note) => n.kind === 'touch' || n.kind === 'touchHold';
const hold = (n: Note) => n.kind === 'hold' || n.kind === 'touchHold';
const sensor = (n: Note) => sensorId(touch(n) ? n.area! : 'A', n.lane);
const button = (n: Note) => 128 + n.lane - 1;
const pressEnd = (p: ReplayPress) => p.end;

// Game/NoteLoader.TOUCH_GROUPS. A and B share a spoke, D and E sit between spokes.
function adjacent(a: Note, b: Note): boolean {
  const left = a.area!, right = b.area!;
  if (left > right) return adjacent(b, a);
  const step = (b.lane - a.lane + 8) % 8;
  if (left === right) return left === 'C' || step === 0 || (left === 'B' && (step === 1 || step === 7));
  switch (left + right) {
    case 'AB': case 'DE': return step === 0;
    case 'AD': case 'AE': case 'BE': return step <= 1;
    case 'BC': return true;
    default: return false;
  }
}

/** Touch heads group with TouchHold heads. Bodies form a separate graph of holds only. */
function touchGroups(notes: readonly Note[]) {
  const points = new Map<number, Set<Note>>();
  for (const n of notes) {
    if (!touch(n) || n.mine || n.each === false) continue;
    if (!points.has(n.time)) points.set(n.time, new Set());
    points.get(n.time)!.add(n);
  }
  const groups: Note[][] = [];
  for (const pending of points.values()) {
    for (const first of pending) {
      pending.delete(first);
      const group = [first];
      for (const n of group) {
        for (const other of pending) {
          if (adjacent(n, other)) {
            pending.delete(other);
            group.push(other);
          }
        }
      }
      if (group.length > 1) groups.push(group);
    }
  }
  return groups;
}

// NoteDrop / TouchDrop. Windows include both endpoints. Touch has no Fast grades.
const f32 = Math.fround;
const TAP_BANDS = [1, 2, 3, 4, 5, 6].map(frameWindow);
const TOUCH_BANDS = [9, 10.5, 12, 13, 14, 15].map(frameWindow);
const [MINE_WINDOW, TAP_WINDOW, TOUCH_WINDOW] = [3, 9, 18].map((frames) => f32(frameWindow(frames) / 1000));

function deadline(n: Note) {
  if (n.mine) return touch(n) ? n.time : n.time + 3 * FRAME;
  return n.time + (touch(n) ? 18 : 9) * FRAME;
}

function headGrade(n: Note, diff: number) {
  const error = Math.abs(gameMilliseconds(diff));
  const bands = touch(n) ? TOUCH_BANDS : TAP_BANDS;
  let rank = 0;
  if (touch(n) || !n.ex) {
    while (rank < bands.length && error > bands[rank]) rank++;
  }
  const grade = 7 + (diff < 0 ? rank : -rank);
  return n.mine ? (grade >= 7 ? 14 : 0) : grade;
}

function judgeHeads(notes: readonly Note[], inputs: ReplayInputs) {
  const hits = new Map<Note, ReplayJudgement>();
  const groups = new Map<Note, { members: Note[]; hits: number }>();
  for (const members of touchGroups(notes)) {
    const group = { members, hits: 0 };
    for (const n of members) groups.set(n, group);
  }
  const lanes = Array.from({ length: 8 }, (): Note[] => []);
  const sensors = Array.from({ length: 33 }, (): Note[] => []);
  // The next head in each NoteManager queue is at the end for constant-time removal.
  for (let i = notes.length - 1; i >= 0; i--) {
    const n = notes[i];
    (touch(n) ? sensors[sensor(n)] : lanes[n.lane - 1]).push(n);
  }
  function consume(queue: Note[], time: number) {
    while (queue.length) {
      const n = queue.at(-1)!;
      // TooLateCheck compares a delta, JudgableRange compares absolute
      // endpoints. These round differently at exactly 150 or 300 ms.
      const at = f32(time), target = f32(n.time), diff = f32(at - target);
      const early = n.mine && !touch(n) ? MINE_WINDOW : TAP_WINDOW;
      const late = n.mine ? (touch(n) ? 0 : MINE_WINDOW) : (touch(n) ? TOUCH_WINDOW : TAP_WINDOW);
      if (hits.has(n) || at > f32(target + late) || (!n.mine && diff > late)) {
        queue.pop();
        continue;
      }
      if (at < f32(target - early) || (touch(n) && gameMilliseconds(diff) < -TOUCH_BANDS[0])) return false;
      queue.pop();
      const grade = headGrade(n, diff);
      hits.set(n, { time, grade });
      const group = groups.get(n);
      if (group && ++group.hits > group.members.length / 2) {
        // The press crossing the strict majority supplies the remaining heads' grade.
        for (const other of group.members) if (!hits.has(other)) hits.set(other, { time, grade });
      }
      return true;
    }
    return false;
  }
  // A press can only judge one head. At the same timestamp, Game tries ring buttons
  // before A sensors, leaving an unused A press available to a touch on that sensor.
  const events = inputs.events;
  for (let i = 0; i < events.length;) {
    const time = events[i].time;
    let end = i;
    while (end < events.length && events[end].time === time) {
      const { state, inputId } = events[end++];
      if (state && inputId >= 128 && inputId < 136) consume(lanes[inputId - 128], time);
    }
    for (; i < end; i++) {
      const { state, inputId } = events[i];
      if (!state || inputId >= sensors.length) continue;
      if (inputId < lanes.length && consume(lanes[inputId], time)) continue;
      consume(sensors[inputId], time);
    }
  }
  for (const n of notes) if (!hits.has(n)) hits.set(n, { time: deadline(n), grade: n.mine ? 7 : 0 });
  return hits;
}

/** Clip a single input's disjoint press intervals without mutating the replay index. */
function addPresses(out: ReplayPress[], presses: ReplayPress[], from: number, to: number, tail: number) {
  for (let i = lowerBound(presses, from, pressEnd); i < presses.length; i++) {
    const p = presses[i];
    if (p.start >= to) break;
    const start = Math.max(from, p.start);
    // Game stops checking the body 12 frames before the end and preserves the last state.
    if (p.end > start) out.push({ start, end: p.end >= to ? tail : p.end });
  }
}

const bodyStart = (n: Note) => n.time + (touch(n) ? 15 : 6) * FRAME;
const bodyEnd = (n: Note) => n.end - 12 * FRAME;

function holdPresses(n: Note, head: ReplayJudgement, inputs: ReplayInputs) {
  const spans: ReplayPress[] = [];
  const from = bodyStart(n), to = bodyEnd(n);
  if (from < to - EPS) {
    addPresses(spans, inputs.presses[sensor(n)], from, to, n.end);
    if (!touch(n)) addPresses(spans, inputs.presses[button(n)], from, to, n.end);
  }
  // The head turns on the effect before body checks begin, including short holds
  // with no scored body. A late head can also land within the ignored tail.
  const start = touch(n) ? head.time : Math.max(n.time, head.time);
  if (head.grade && start < n.end) {
    if (from >= to - EPS || start >= to) {
      if (!spans.some((span) => span.end === n.end)) spans.push({ start, end: n.end });
    } else if (start < from) spans.push({ start, end: from });
  }
  return spans;
}

// TouchHoldGroup uses the fraction of currently pressed members that have not ended.
// Sweep 2 * pressed - remaining, so different tail lengths change the threshold.
function majority(members: Note[], contacts: Map<Note, ReplayPress[]>) {
  const changes: { time: number; delta: number }[] = [];
  for (const n of members) {
    changes.push({ time: n.end, delta: 1 });
    for (const { start, end } of contacts.get(n)!) {
      changes.push({ time: start, delta: 2 }, { time: end, delta: -2 });
    }
  }
  changes.sort((a, b) => a.time - b.time);
  const spans: ReplayPress[] = [];
  let balance = -members.length;
  let start = 0;
  for (const { time, delta } of changes) {
    const next = balance + delta;
    if (balance <= 0 && next > 0) start = time;
    if (balance > 0 && next <= 0 && start < time) spans.push({ start, end: time });
    balance = next;
  }
  return spans;
}

// NoteLongDrop.HoldEndJudge. Rows are the body coverage bands, columns are the head's
// distance from JudgeGrade.Perfect (CP, P2, P3, G1, G2, G3, Good, Miss).
const HOLD_BANDS = [
  [0, 1, 2, 3, 3, 3, 3, 6], // 100%
  [1, 1, 2, 3, 3, 3, 3, 6], // >= 67%
  [4, 3, 3, 3, 3, 3, 3, 6], // >= 33%
  [6, 6, 6, 6, 6, 6, 6, 6], // >= 5%
  [6, 6, 6, 6, 6, 6, 6, 7],
];

function judgeHold(n: Note, head: ReplayJudgement, spans: ReplayPress[]): ReplayJudgement {
  const held: ReplayPress[] = [];
  const from = bodyStart(n), to = bodyEnd(n);
  const grace = 2 * FRAME;
  for (const span of spans.sort((a, b) => a.start - b.start)) {
    const last = held.at(-1);
    if (last && span.start <= last.end + (last.end >= head.time ? grace : 0) + EPS) {
      last.end = Math.max(last.end, span.end);
    } else held.push(span);
  }
  const last = held.at(-1);
  if (last && last.end >= head.time && last.end + grace >= to - EPS) last.end = n.end;
  let grade = head.grade;
  if (to > from + EPS) {
    let covered = 0;
    for (const span of held) covered += Math.max(0, Math.min(span.end, to) - Math.max(span.start, from));
    const fraction = covered / (to - from) + EPS;
    const row = fraction >= 1 ? 0 : fraction >= 0.67 ? 1 : fraction >= 0.33 ? 2 : fraction >= 0.05 ? 3 : 4;
    const rank = HOLD_BANDS[row][Math.abs(7 - head.grade)];
    grade = 7 + (head.time < n.time ? rank : -rank);
  }
  return { time: Math.max(n.end, head.time), grade, headTime: head.time, headGrade: head.grade, held };
}

function judgeHoldMine(n: Note, head: ReplayJudgement, inputs: ReplayInputs): ReplayJudgement {
  let { time, grade } = head;
  if (grade === 7) {
    time = Math.max(time, n.end);
    const sources = touch(n) ? [sensor(n)] : [sensor(n), button(n)];
    for (const source of sources) {
      const spans = inputs.presses[source];
      for (let i = lowerBound(spans, head.time, pressEnd); i < spans.length; i++) {
        const span = spans[i];
        if (span.start > time) break;
        if (span.end > Math.max(span.start, head.time)) {
          time = Math.max(span.start, head.time);
          grade = 0;
          break;
        }
      }
    }
  }
  // Avoiding the head lights the hold effect until the first collision or the tail.
  const held = time > head.time ? [{ start: head.time, end: time }] : [];
  return { time, grade, headTime: head.time, headGrade: head.grade, held };
}

/** Precompute Game's default modern judgments on the music clock for frame-independent seeking. */
export function judgeNotes<T extends Note>(notes: readonly T[], inputs: ReplayInputs): Map<T, ReplayJudgement> {
  // NoteLoader.NoteFolding enqueues ordinary notes before spawning the slide heads
  // of the same timing point. Keep chart order within each of those two groups.
  const targets = notes.filter((n) => n.kind !== 'slide')
    .sort((a, b) => a.time - b.time || Number(a.kind === 'star') - Number(b.kind === 'star'));
  const heads = judgeHeads(targets, inputs);
  const contacts = new Map<Note, ReplayPress[]>();
  for (const n of targets) {
    if (hold(n) && !n.mine) contacts.set(n, holdPresses(n, heads.get(n)!, inputs));
  }
  for (const group of touchGroups(targets.filter(hold))) {
    const shared = majority(group, contacts);
    for (const n of group) {
      if (bodyStart(n) < bodyEnd(n) - EPS) addPresses(contacts.get(n)!, shared, bodyStart(n), bodyEnd(n), n.end);
    }
  }
  const results = new Map<T, ReplayJudgement>();
  for (const n of targets) {
    const head = heads.get(n)!;
    if (!hold(n)) results.set(n, head);
    else if (n.mine) results.set(n, judgeHoldMine(n, head, inputs));
    else results.set(n, judgeHold(n, head, contacts.get(n)!));
  }
  return results;
}
