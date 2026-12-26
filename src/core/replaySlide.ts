import { frameWindow, gameMilliseconds, type ReplayEvent, type ReplayInputs, type ReplayJudgement } from './replay';
import { autoHiddenArrows } from './slideMotion.js';
import { lowerBound } from './timeline.js';

type SlideArea = {
  sensors: readonly number[];
  on: number;
  finish: number;
  skippable: boolean;
  last: boolean;
};

type SlideNote = {
  time: number;
  travel: number;
  end: number;
  mine?: boolean;
  slidePath: {
    queues: readonly (readonly SlideArea[])[];
    slideConst: number;
    bars: readonly unknown[];
    wifi: boolean;
  };
};

// The path may be cached and shared by many slides. Keep the state of the
// current area in the replay, separate from its immutable judge table.
type Queue = { areas: readonly SlideArea[]; index: number; seen: Set<number> };

// SlideBase.SensorCheck: an intermediate area finishes when any of its
// previously pressed sensors is released. The last one only needs a press.
// Overlapping presses can advance through several adjacent areas at once.
function advance(queue: Queue, held: Uint8Array): number | undefined {
  const { areas, seen } = queue;
  let hidden: number | undefined;
  while (queue.index < areas.length) {
    const area = areas[queue.index];
    let finished = false;
    for (const sensor of area.sensors) {
      if (held[sensor]) seen.add(sensor);
      else if (seen.has(sensor)) finished = true;
    }
    const next = areas[queue.index + 1];
    const canSkip = area.skippable || seen.size > 0;
    if (finished || (area.last && seen.size)) hidden = area.finish;
    else if (!canSkip || !next?.sensors.some((sensor) => held[sensor])) {
      return seen.size ? area.on : hidden;
    }
    queue.index++;
    seen.clear();
  }
  return hidden;
}

const remaining = (queue: Queue) => queue.areas.length - queue.index;

// WifiDrop.GetIndex uses the least advanced branch. Once the middle is done
// and the two sides only need the end zones, it hides two more arrows.
function wifiProgress(queues: Queue[]) {
  const slowest = queues.reduce((a, b) => remaining(a) >= remaining(b) ? a : b);
  if (!remaining(queues[1]) && remaining(slowest) <= 1) return 9;
  return slowest.areas[slowest.index].finish;
}

const GOOD_WINDOW = 36 / 60;
const EPS = 1e-9;
const eventTime = (event: ReplayEvent) => event.time;

// Keep Game's float comparisons on grade and tail boundaries. At exactly
// 350 or 600 ms, rounding only the final difference can change the result.
const f32 = Math.fround;
const [perfect, maxExtra, great1, great2, great3, good] = [14, 22, 21, 25, 29, 36].map(frameWindow);

function finishSlide(note: SlideNote, time: number, wait: number) {
  const length = f32(note.end - note.travel);
  const ratio = f32(note.slidePath.slideConst);
  const target = f32(f32(note.travel) + f32(length * f32(1 - ratio)));
  const diff = gameMilliseconds(f32(time) - target);
  const error = Math.abs(diff);
  const extra = Math.min(gameMilliseconds(length * ratio) / 4, maxExtra);
  // Game's default Modern judgement folds Perfect 2/3 into Perfect.
  let grade = 7;
  if (note.mine) grade = 14;
  else if (error > f32(perfect + extra)) {
    const band = error <= great1 ? 3 : error <= great2 ? 4 : error <= great3 ? 5 : 6;
    grade += diff < 0 ? band : -band;
  }
  // The guide star stays until End() emits the score, break sound and SlideOK.
  // WifiDrop leaves ConnectInfo.StartTiming at zero.
  const start = note.slidePath.wifi ? 0 : note.travel;
  const delay = time < start ? (start - time) / 2 : diff >= good ? 0.05 : wait;
  return { time: time + delay, grade };
}

// SlideBase.MineCheck advances mines automatically up to their judge frame.
// Queue advances and arrow changes have separate thresholds on a WiFi.
function mineSteps(note: SlideNote) {
  if (!note.mine) return [];
  const { wifi, queues } = note.slidePath;
  const count = queues[0].length;
  const steps = wifi
    ? [0.25, 0.4, 0.5, 0.7, 0.75]
    : Array.from({ length: count - 1 }, (_, i) => (i + 1) / count);
  return steps.map((progress) => ({
    time: note.travel + (note.end - note.travel) * progress,
    index: Math.floor(count * progress + EPS) - Number(wifi),
    hidden: autoHiddenArrows(note.slidePath, progress + EPS),
  }));
}

/** Replay a slide once on the media clock. A slide observes held sensors,
 * including touches that hit other notes, without consuming their press edges. */
export function judgeSlide(note: SlideNote, inputs: ReplayInputs): ReplayJudgement {
  const { bars, queues: table, slideConst, wifi } = note.slidePath;
  const queues = table.map((areas) => ({ areas, index: 0, seen: new Set<number>() }));
  const open = note.time - 0.05;
  const length = note.end - note.travel;
  const wait = length * slideConst;
  const target = note.end - wait;
  // SlideCheck rounds the start and length separately before testing timeout.
  // Keep this comparison distinct from the exact media time used for seeking.
  const arrival = f32(f32(note.travel) + f32(length));
  const cutoff = f32(arrival + f32(good / 1000));
  const held = new Uint8Array(33);
  for (let id = 0; id < held.length; id++) {
    const changes = inputs.byInput[id];
    const i = lowerBound(changes, open, eventTime);
    if (i) held[id] = changes[i - 1].state;
  }

  let slideStart: number | undefined;
  const slideProgress: { time: number; hidden: number }[] = [];
  function hide(time: number, count: number) {
    const hidden = Math.min(count, bars.length);
    const previous = slideProgress.at(-1);
    if (hidden <= (previous?.hidden ?? 0)) return;
    if (previous?.time === time) previous.hidden = hidden;
    else slideProgress.push({ time, hidden });
  }

  const steps = mineSteps(note);
  let stepIndex = 0;
  let eventIndex = lowerBound(inputs.events, open, eventTime);
  let time = open;
  while (Number.isFinite(time) && (note.mine ? time < target : f32(time) <= cutoff)) {
    const step = steps[stepIndex];
    if (step && step.time <= time) {
      for (const queue of queues) {
        if (queue.index < step.index) {
          queue.index = step.index;
          queue.seen.clear();
        }
      }
      hide(time, step.hidden);
      stepIndex++;
    }
    // SlideBase reads held sensors once per frame. A release/re-press pair
    // at one timestamp supplies another click to TapDrop, but the sensor
    // stayed down as far as the slide is concerned.
    while (inputs.events[eventIndex]?.time === time) {
      const event = inputs.events[eventIndex++];
      if (event.inputId < held.length) held[event.inputId] = event.state;
    }
    let progress: number | undefined;
    for (const queue of queues) progress = advance(queue, held) ?? progress;
    if (progress !== undefined) {
      if (!note.mine) slideStart ??= time;
      if (queues.every((queue) => !remaining(queue))) {
        hide(time, bars.length);
        return { ...finishSlide(note, time, wait), slideStart, slideProgress };
      }
      hide(time, wifi ? wifiProgress(queues) : progress);
    }
    time = Math.min(inputs.events[eventIndex]?.time ?? Infinity, steps[stepIndex]?.time ?? Infinity);
  }
  if (note.mine) {
    hide(target, bars.length);
    return { time: note.end, grade: 7, slideProgress };
  }
  // TooLateJudge grants LateGood if only the final area is missing.
  const grade = queues.some((queue) => remaining(queue) > 1) ? 0 : 1;
  return { time: note.end + GOOD_WINDOW, grade, slideStart, slideProgress };
}
