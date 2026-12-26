import {
  firstSample, frameAtOrAfter, frameWindow, gameMilliseconds, gameNoteTime, gameSlideStart,
  type ReplayEvent, type ReplayInputs, type ReplayJudgement,
} from './replay';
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
function advance(queue: Queue, held: Uint8Array, framed: boolean): number | undefined {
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
    const entering = (area.skippable || seen.size > 0) && next?.sensors.some((sensor) => held[sensor]);
    if (finished || (area.last && seen.size)) hidden = area.finish;
    else if (!entering) return seen.size ? area.on : hidden;
    queue.index++;
    seen.clear();
    // After a release with no touch in the next area, Game breaks out of
    // SensorCheck. A held sensor two areas ahead is checked on the next frame.
    if (framed && !entering) break;
  }
  return hidden;
}

const remaining = (queue: Queue) => queue.areas.length - queue.index;

// WifiDrop.GetIndex tests IsEmpty() on the outer array, which always has
// three entries. Even when all branches finish, it hides only nine bars
// until the next SlideCheck clears the last two.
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

function gameTiming(note: SlideNote) {
  const start = gameSlideStart(note);
  const length = f32(note.end - note.travel);
  const ratio = f32(note.slidePath.slideConst);
  return {
    start, length,
    arrival: f32(start + length),
    target: f32(start + f32(length * f32(1 - ratio))),
    wait: f32(length * ratio),
  };
}

type GameTiming = ReturnType<typeof gameTiming>;

// SlideCheck tests the timer before subtracting DeltaTime, so End runs one
// frame after it reaches zero. A plain ceil(wait * fps) misses cases where
// repeated Single subtractions leave a small positive remainder. Inside each
// power-of-two interval the rounded decrement is constant after the first
// step (including ties to even), so skip directly to the interval boundary.
function resultTime(time: number, wait: number, fps?: number) {
  if (!fps) return time + wait;
  const dt = f32(1 / fps);
  let remaining = f32(wait), frames = 1;
  while (remaining > 0) {
    const next = f32(remaining - dt);
    // An implausibly long note may exceed Single's timer resolution. Use
    // its nominal duration instead of stalling when subtracting a frame.
    if (next === remaining) return frameAtOrAfter(time + wait, fps) / fps;
    frames++;
    remaining = next;
    if (next <= dt) continue;
    const decrement = next - f32(next - dt);
    if (!decrement) continue;
    const lower = 2 ** Math.floor(Math.log2(next));
    const skip = Math.max(0, Math.ceil((next - lower) / decrement) - 1);
    frames += skip;
    remaining -= skip * decrement;
  }
  return (Math.round(time * fps) + frames) / fps;
}

function finishSlide(note: SlideNote, time: number, timing: GameTiming, fps?: number) {
  const diff = gameMilliseconds(f32(time) - timing.target);
  const error = Math.abs(diff);
  const extra = Math.min(gameMilliseconds(timing.wait) / 4, maxExtra);
  // Game's default Modern judgement folds Perfect 2/3 into Perfect.
  const perfectWindow = f32(perfect + extra);
  let grade = 7;
  // Mine conversion happens before folding. A low update rate can turn an
  // early trigger into a late grade on the following frame.
  if (note.mine) grade = fps && diff > f32(perfectWindow * f32(0.333333)) ? 0 : 14;
  else if (error > perfectWindow) {
    const band = error <= great1 ? 3 : error <= great2 ? 4 : error <= great3 ? 5 : 6;
    grade += diff < 0 ? band : -band;
  }
  // The guide star stays until End() emits the score, break sound and SlideOK.
  // WifiDrop leaves ConnectInfo.StartTiming at zero.
  const start = note.slidePath.wifi ? 0 : fps ? timing.start : note.travel;
  const early = fps ? f32(start - f32(time)) : start - time;
  const wait = fps ? timing.wait : (note.end - note.travel) * note.slidePath.slideConst;
  const delay = early > 0 ? early / 2 : diff >= good ? 0.05 : wait;
  return { time: resultTime(time, delay, fps), grade };
}

// Calculate only the frames on which the autoplay queue can advance.
// Queue advances and arrow changes have separate thresholds on a WiFi.
function autoplaySteps(note: SlideNote, timing: GameTiming, fps?: number) {
  if (!(timing.length > 0)) return [];
  const { wifi, queues } = note.slidePath;
  const count = queues[0].length;
  const { length, arrival } = timing;
  const steps = wifi
    ? [0.25, 0.4, 0.5, 0.7, 0.75]
    : Array.from({ length: count - 1 }, (_, i) => (i + 1) / count);
  return steps.map((progress) => {
    const threshold = note.travel + (note.end - note.travel) * progress;
    const area = Math.floor(count * progress + EPS);
    const time = fps ? firstSample(threshold, fps, (at) => {
      const left = Math.max(0, f32(arrival - at));
      const p = f32(f32(length - left) / length);
      return wifi && (progress === 0.4 || progress === 0.7) ? p > progress : f32(p * count) >= area;
    }) : threshold;
    return { time, index: area - Number(wifi), hidden: autoHiddenArrows(note.slidePath, progress + EPS) };
  });
}

// Game's automatic play runs before
// the movement update and only starts on the frame after entering Running.
export function autoSlide(note: SlideNote, fps: number): ReplayJudgement {
  const timing = gameTiming(note);
  const { arrival, length, target, wait } = timing;
  const { wifi, bars } = note.slidePath;
  const nextFrame = (time: number) => (Math.round(time * fps) + 1) / fps;
  const start = Math.max(gameNoteTime(note), timing.start);
  const enabled = nextFrame(firstSample(start, fps, (at) => at > start));
  const cutoff = f32(arrival + f32(good / 1000));
  const timeout = firstSample(cutoff, fps, (at) => at > cutoff);

  // A zero-length path never gets a finite autoplay fraction and times out.
  const reached = length === 0 ? Infinity : firstSample(arrival, fps, (at) =>
    f32(length - Math.max(0, f32(arrival - at))) >= length);
  const complete = Math.max(enabled, reached);
  const clear = note.mine ? firstSample(target, fps, (at) => at >= target) : complete;

  // MineCheck drives the same progression before Running. On a frame that
  // crosses several areas, SingleSlideBase hides the *old* front area once,
  // while WifiDrop uses the furthest threshold reached on that frame.
  const steps = autoplaySteps(note, timing, fps);
  const slideProgress: { time: number; hidden: number }[] = [];
  for (let i = 0; i < steps.length;) {
    const step = steps[i++];
    const time = note.mine ? step.time : Math.max(enabled, step.time);
    if (time >= clear || time >= timeout) break;
    while (i < steps.length && steps[i].time <= time) i++;
    const hidden = Math.min(bars.length, (wifi ? steps[i - 1] : step).hidden);
    if (hidden > (slideProgress.at(-1)?.hidden ?? 0)) slideProgress.push({ time, hidden });
  }
  // The timeout is checked in OnPreUpdate, before Autoplay and MineCheck.
  if (timeout <= clear) {
    const grade = note.slidePath.queues.some((q) => q.length > 1) ? 0 : 1;
    return { time: timeout, grade, slideProgress };
  }
  if (slideProgress.at(-1)?.hidden !== bars.length) slideProgress.push({ time: clear, hidden: bars.length });
  let time = nextFrame(complete);
  if (note.mine) {
    // Only WiFi keeps calling Autoplay on mines. Reaching the end of the
    // path can zero the countdown before it would otherwise finish.
    const afterWait = resultTime(clear, wait, fps);
    time = wifi ? Math.min(afterWait, time) : afterWait;
  }
  // A very short slide can jump to completion without ever requesting SFX.
  const slideStart = !note.mine && enabled < complete ? enabled : undefined;
  return { time, grade: 7, slideStart, slideProgress };
}

// Seek once per sensor in the path. No work is needed for unrelated notes
// or button clicks, even if this slide spans most of the recording.
function slideSensors(queues: Queue[], inputs: ReplayInputs, open: number) {
  const ids = new Set<number>();
  for (const queue of queues) {
    for (const area of queue.areas) for (const id of area.sensors) ids.add(id);
  }
  const held = new Uint8Array(33);
  const cursors = Array.from(ids, (id) => {
    const events = inputs.byInput[id];
    const index = lowerBound(events, open, eventTime);
    if (index) held[id] = events[index - 1].state;
    return { id, events, index };
  });
  function sample(time: number) {
    let next = Infinity;
    for (const cursor of cursors) {
      // SlideBase reads the final held state once per frame, even when a
      // release/re-press within that frame supplied another tap click.
      const { id, events } = cursor;
      while (events[cursor.index]?.time <= time) held[id] = events[cursor.index++].state;
      next = Math.min(next, events[cursor.index]?.time ?? Infinity);
    }
    return next;
  }
  return { held, sample };
}

/** Replay a slide once on the media clock. A slide observes held sensors,
 * including touches that hit other notes, without consuming their press edges. */
export function judgeSlide(note: SlideNote, inputs: ReplayInputs): ReplayJudgement {
  const fps = inputs.frameRate;
  const { bars, queues: table, slideConst, wifi } = note.slidePath;
  const queues = table.map((areas) => ({ areas, index: 0, seen: new Set<number>() }));
  const open = fps
    ? firstSample(note.time - 0.05, fps, (at) => f32(at - gameNoteTime(note)) >= f32(-0.05))
    : note.time - 0.05;
  const timing = gameTiming(note);
  const target = note.end - (note.end - note.travel) * slideConst;
  const mineEnd = fps && note.mine ? firstSample(timing.target, fps, (at) => at >= timing.target) : Infinity;
  // SlideCheck rounds the start and length separately before testing timeout.
  // Keep this comparison distinct from the exact media time used for seeking.
  const cutoff = f32(timing.arrival + f32(good / 1000));
  const timeout = fps ? firstSample(cutoff, fps, (at) => at > cutoff) : note.end + GOOD_WINDOW;
  const { held, sample } = slideSensors(queues, inputs, open);

  let slideStart: number | undefined;
  const slideProgress: { time: number; hidden: number }[] = [];
  function hide(time: number, count: number) {
    const hidden = Math.min(count, bars.length);
    const previous = slideProgress.at(-1);
    if (hidden <= (previous?.hidden ?? 0)) return;
    if (previous?.time === time) previous.hidden = hidden;
    else slideProgress.push({ time, hidden });
  }

  const steps = note.mine ? autoplaySteps(note, timing, fps) : [];
  let stepIndex = 0;
  function autoplay(time: number) {
    let step = steps[stepIndex];
    if (!step || step.time > time) return false;
    stepIndex++;
    while (steps[stepIndex]?.time <= time) step = steps[stepIndex++];
    if (wifi || !fps) hide(time, step.hidden);
    let changed = false;
    for (const queue of queues) {
      if (queue.index >= step.index) continue;
      if (!wifi && fps) hide(time, queue.areas[queue.index].finish);
      queue.index = step.index;
      queue.seen.clear();
      changed = true;
    }
    return changed;
  }

  let time = open;
  const limit = fps ? timeout : note.mine ? target : Infinity;
  while (time < limit && f32(time) <= cutoff) {
    if (!fps) autoplay(time);
    const nextEvent = sample(time);
    let progress: number | undefined, changed = false;
    for (const queue of queues) {
      const before = queue.index;
      progress = advance(queue, held, !!fps) ?? progress;
      changed ||= queue.index !== before;
    }
    const nextFrame = fps ? (Math.round(time * fps) + 1) / fps : time;
    if (time >= mineEnd) {
      // MineCheck runs after SensorCheck and awards an avoided mine on the
      // target frame, even if the last area was pressed on this very frame.
      hide(time, bars.length);
      return { time: resultTime(time, timing.wait, fps), grade: 7, slideProgress };
    }
    if (progress !== undefined) {
      if (!note.mine) slideStart ??= time;
      hide(time, wifi ? wifiProgress(queues) : progress);
      if (queues.every((queue) => !remaining(queue))) {
        // OnPreUpdate sees completion before it tests timeout, but only on
        // the frame following the last OnUpdate sensor check.
        hide(nextFrame, bars.length);
        return { ...finishSlide(note, nextFrame, timing, fps), slideStart, slideProgress };
      }
    }
    // Skip all intervening frames. A queue change can expose an already
    // held sensor on the next frame without another input event.
    if (fps && autoplay(time)) changed = true;
    const nextInput = fps && Number.isFinite(nextEvent) ? frameAtOrAfter(nextEvent, fps) / fps : nextEvent;
    const next = Math.min(nextInput, steps[stepIndex]?.time ?? Infinity, mineEnd, fps && changed ? nextFrame : Infinity);
    if (!(next > time)) break;
    time = next;
  }
  if (note.mine && !fps) {
    hide(target, bars.length);
    return { time: note.end, grade: 7, slideProgress };
  }
  // TooLateJudge grants LateGood if only the final area is missing.
  const grade = queues.some((queue) => remaining(queue) > 1) ? 0 : 1;
  return { time: timeout, grade, slideStart, slideProgress };
}
