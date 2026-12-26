import { firstSample, frameWindow, gameMilliseconds, gameNoteTime, sensorId, type ReplayInputs, type ReplayJudgement, type ReplayPress } from './replay';
import { addReleaseFrames, sampleNoteFrames, type NoteFrame } from './replayNoteFrames';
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
  slideHead?: boolean;
  slideOrder?: number;
};

const FRAME = 1 / 60;
const EPS = 1e-9;
const touch = (n: Note) => n.kind === 'touch' || n.kind === 'touchHold';
const hold = (n: Note) => n.kind === 'hold' || n.kind === 'touchHold';
const slideHead = (n: Note) => n.slideHead || n.kind === 'star';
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

function headGroups(notes: readonly Note[]) {
  const groups = new Map<Note, { members: Note[]; hits: number; grade: number; fast: boolean }>();
  for (const members of touchGroups(notes)) {
    const group = { members, hits: 0, grade: 0, fast: false };
    for (const n of members) groups.set(n, group);
  }
  return groups;
}

function judgeHeads(notes: readonly Note[], inputs: ReplayInputs) {
  const hits = new Map<Note, ReplayJudgement>();
  const groups = headGroups(notes);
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
      const at = f32(time), target = gameNoteTime(n), diff = f32(at - target);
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

function holdGrade(head: number, fast: boolean, fraction: number) {
  const row = fraction >= 1 ? 0 : fraction >= 0.67 ? 1 : fraction >= 0.33 ? 2 : fraction >= 0.05 ? 3 : 4;
  const rank = HOLD_BANDS[row][Math.abs(7 - head)];
  return 7 + (fast ? rank : -rank);
}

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
    grade = holdGrade(head.grade, head.time < n.time, covered / (to - from) + EPS);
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

type FrameHead = { time: number; grade: number; fast: boolean; direct: boolean };
type BodyGroup = { size: number; pressed: number };
const gameFrames = (count: number) => f32(count * f32(FRAME));

// HoldDrop / TouchHoldDrop check only the middle of the body. Keep the head
// and the last sampled body state separate: a missed head can still recover.
function sampledHold(n: Note, fps: number, group?: BodyGroup) {
  const isTouch = touch(n), target = gameNoteTime(n), length = f32(n.end - n.time);
  const ignoreHead = gameFrames(isTouch ? 15 : 6), ignoreTail = gameFrames(12);
  const duration = f32(length - f32(ignoreHead + ignoreTail));
  const from = f32(target + ignoreHead), to = f32(f32(target + length) - ignoreTail);
  const open = firstSample(from, fps, (at) => at >= from);
  const close = firstSample(to, fps, (at) => at > to);
  const finish = firstSample(n.end, fps, (at) => f32(at - target) >= length);
  const feedback = firstSample(n.time, fps, (at) => f32(length - f32(at - target)) < length);
  const step = f32(1 / fps), held: ReplayPress[] = [];
  let active: number | undefined, headShown = false, registered = false, releasing = false;
  let state: 'idle' | 'pressed' | 'released' = 'idle';
  let bodyTime: number | null = null;
  let released = 0, pending = 0;

  function stop(time: number) {
    if (active !== undefined && time > active) held.push({ start: active, end: time });
    active = undefined;
  }
  function register(frame: NoteFrame, on: boolean) {
    if (!group || registered === on) return;
    registered = on;
    group.pressed += on ? 1 : -1;
    frame.wake(); // Group members earlier in the pool see the change next frame.
  }

  return (frame: NoteFrame, head?: FrameHead): ReplayJudgement | undefined => {
    const time = frame.time;
    const on = !!frame.down[sensor(n)] || (!isTouch && !!frame.down[button(n)]);
    const checking = duration > 0 && time >= open && time < close;
    if (head?.time === time && head.grade) {
      register(frame, true);
      if (n.mine || (isTouch && head.direct)) active ??= time;
    }
    if (head?.grade && !headShown && !n.mine && !(isTouch && checking)) {
      if (time >= feedback) {
        active ??= time;
        headShown = true;
      } else frame.wake(feedback);
    }
    if (!n.mine && duration > 0) {
      frame.wake(open);
      frame.wake(close);
      if (releasing) released = addReleaseFrames(released, step, frame.skipped);
      releasing = false;
      if (checking) {
        register(frame, on);
        if (on || (group && group.pressed * 2 > group.size)) {
          active ??= time;
          state = 'pressed';
          pending = 0;
        } else if (head && state !== 'released' && pending <= gameFrames(2)) {
          pending = f32(pending + step);
          frame.wake();
        } else {
          // Longer interruptions count in full, including the initial grace.
          released = f32(f32(released + pending) + step);
          pending = 0;
          if (state !== 'released') stop(time);
          state = 'released';
          releasing = true;
        }
        if (state !== 'idle') bodyTime ??= time;
      }
    }
    const collision = n.mine && (on || head?.direct);
    if (!head || (!collision && time < finish)) {
      frame.wake(finish);
      return;
    }
    stop(time);
    if (group) {
      register(frame, false);
      group.size--;
      frame.wake();
    }
    let grade = head.grade;
    if (n.mine) {
      if (on && grade === 7) grade = 0;
    } else if (duration > 0) {
      if (state === 'released' || (state === 'idle' && !grade)) released = f32(released + step);
      grade = holdGrade(grade, head.fast, f32(f32(duration - released) / duration));
    }
    const result: ReplayJudgement = { time, grade, headGrade: head.grade, headTime: head.time, held };
    // The head can be displaying rings while the first body checks still
    // return early for release grace. No material change occurs until then.
    if (!n.mine && duration > 0 && open < close && bodyTime !== open) result.bodyTime = bodyTime;
    return result;
  };
}

function judgeSampled<T extends Note>(notes: T[], inputs: ReplayInputs, fps: number) {
  const results = new Map<T, ReplayJudgement>();
  const heads = headGroups(notes);
  const bodies = new Map<Note, BodyGroup>();
  for (const members of touchGroups(notes.filter(hold))) {
    const group = { size: members.length, pressed: 0 };
    for (const n of members) bodies.set(n, group);
  }
  const counts = new Uint32Array(8 + 33), current = new Uint32Array(8 + 33);
  sampleNoteFrames(notes, inputs.events, fps, (n) => {
    const isTouch = touch(n), target = gameNoteTime(n), zone = sensor(n);
    const queue = isTouch ? 8 + zone : zone, index = counts[queue]++;
    const group = heads.get(n), body = hold(n) ? sampledHold(n, fps, bodies.get(n)) : undefined;
    const late = isTouch ? TOUCH_WINDOW : TAP_WINDOW;
    const window = n.mine && !isTouch ? MINE_WINDOW : TAP_WINDOW;
    const from = f32(target - window), to = f32(target + (isTouch ? late : window));
    const limit = n.mine ? (isTouch ? 0 : MINE_WINDOW) : late;
    const timeout = firstSample(target + limit, fps, (at) => f32(at - target) > limit);
    let head: FrameHead | undefined;

    return (frame) => {
      const time = frame.time, at = f32(time);
      if (!head) {
        // TooLateCheck sees the frame clock before Check sees the physical click.
        // A mine advances its queue even when an earlier head remains unjudged.
        if (f32(at - target) > late) head = { time, grade: 0, fast: false, direct: false };
        else if (group?.grade) head = { time, grade: group.grade, fast: group.fast, direct: false };
        else if (index <= current[queue] && at >= from && at <= to) {
          let click = isTouch ? frame.click(zone) : frame.click(button(n), from, to) ?? frame.click(zone, from, to);
          while (isTouch && click !== undefined && gameMilliseconds(click - target) < -TOUCH_BANDS[0]) {
            click = frame.click(zone);
          }
          if (click !== undefined) {
            const grade = headGrade(n, f32(click - target)), fast = click < target;
            head = { time, grade, fast, direct: true };
            if (group && ++group.hits * 2 > group.members.length) {
              group.grade = grade;
              group.fast = fast;
              frame.wake();
            }
          }
        }
        if (!head && n.mine && time >= timeout) head = { time, grade: 7, fast: false, direct: false };
        if (head) current[queue]++;
        else frame.wake(timeout);
      }
      const result = body ? body(frame, head) : head && { time, grade: head.grade };
      if (!result) return false;
      results.set(n, { ...result, order: results.size });
      return true;
    };
  });
  return results;
}

/** Precompute Game's default modern judgments on the music clock for frame-independent seeking. */
export function judgeNotes<T extends Note>(notes: readonly T[], inputs: ReplayInputs): Map<T, ReplayJudgement> {
  // NoteLoader queues ordinary notes first. All heads of a folded path
  // take consecutive slots, even when other slides separate them in Simai.
  const targets = notes.filter((n) => n.kind !== 'slide')
    .sort((a, b) => a.time - b.time || Number(slideHead(a)) - Number(slideHead(b))
      || (a.slideOrder ?? 0) - (b.slideOrder ?? 0));
  if (inputs.frameRate) return judgeSampled(targets, inputs, inputs.frameRate);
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
