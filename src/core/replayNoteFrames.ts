import { firstSample, frameAtOrAfter, type ReplayEvent } from './replay';
import { noteSpeed, touchDuration } from './timeline.js';

/** The final held state and the consumable press edges of one Game update. */
export class NoteFrame {
  readonly down = new Uint8Array(256);
  private readonly clicks = new Map<number, { times: number[]; cursor: number }>();
  private event = 0;
  private index = 0;
  time = 0;
  skipped = 0;
  next = Infinity;

  constructor(private readonly events: readonly ReplayEvent[], private readonly fps: number) {}

  advance(time: number) {
    const index = Math.round(time * this.fps);
    this.skipped = index - this.index - 1;
    this.index = index;
    this.time = time;
    this.next = Infinity;
    this.clicks.clear();
    while (this.event < this.events.length) {
      const e = this.events[this.event];
      const at = frameAtOrAfter(e.time, this.fps);
      if (at > index) {
        this.next = at / this.fps;
        break;
      }
      this.event++;
      this.down[e.inputId] = e.state;
      if (!e.state || at < index) continue;
      let queue = this.clicks.get(e.inputId);
      if (!queue) {
        queue = { times: [], cursor: 0 };
        this.clicks.set(e.inputId, queue);
      }
      queue.times.push(Math.fround(e.time));
    }
  }

  // NoteManager consumes out-of-window timestamps, then tries the next one.
  click(id: number, from = -Infinity, to = Infinity) {
    const queue = this.clicks.get(id);
    while (queue && queue.cursor < queue.times.length) {
      const at = queue.times[queue.cursor++];
      if (at >= from && at <= to) return at;
    }
  }

  wake(time = (this.index + 1) / this.fps) {
    if (time > this.time && time < this.next) this.next = time;
  }
}

type TimedNote = { kind: string; time: number; speed?: number };
type Visit = (frame: NoteFrame) => boolean;
const f32 = Math.fround;
const poolOf: Record<string, number> = { tap: 0, star: 0, hold: 1, touch: 2, touchHold: 3 };

// Game adds DeltaTime to a float each released body frame. Within a binary
// exponent the rounded increment is constant, so we can skip the rest of
// that interval in one operation without moving a 5%, 33% or 67% boundary.
export function addReleaseFrames(seconds: number, step: number, count: number) {
  while (count > 0) {
    seconds = f32(seconds + step);
    count--;
    const increment = f32(seconds + step) - seconds;
    if (!increment) break;
    const boundary = 2 ** (Math.floor(Math.log2(seconds)) + 1);
    const skip = Math.min(count, Math.floor((boundary - seconds) / increment));
    seconds += increment * skip;
    count -= skip;
  }
  return seconds;
}

// The recording has no scroll settings. Use Game's default 7.5 speeds for
// NoteLoader's appearance order, independently of the viewer's display speed.
// Match CreateTap's float operations. A one-frame change in admission can
// reverse which slots two simultaneous notes reuse and who consumes a click.
const appearRate = f32(0.265);
const scaledDistance = f32(f32(1 - f32(appearRate * f32(1.225))) + f32(f32(4.8) * appearRate));
function appearance(n: TimedNote) {
  const speed = Math.abs(f32(n.speed ?? 1));
  const lead = n.kind.startsWith('touch') ? touchDuration(7.5 * speed)
    : f32(scaledDistance / f32(f32(noteSpeed(7.5) * speed) * appearRate));
  return f32(f32(n.time) - Math.max(lead, f32(0.15)));
}

/** GamePlayManager updates the active slots before admitting new notes. A
 * completed slot is the next one rented, so members of a Touch group can
 * be visited in a different order from the chart. Jump over idle frames. */
export function sampleNoteFrames<T extends TimedNote>(
  notes: T[], events: ReplayEvent[], fps: number, create: (note: T) => Visit,
) {
  if (!notes.length) return;
  // SettingDefaults.Debug on desktop, in NoteManager.OnPreUpdate order.
  const pools = [96, 96, 64, 64].map((capacity) => ({
    capacity, cursor: 0, free: [] as number[], slots: [] as (Visit | undefined)[],
    pending: [] as { appear: number; spawn: number; visit: Visit }[],
  }));
  const frame = new NoteFrame(events, fps);
  const start = (Math.floor((notes[0].time - 2) * fps) + 1) / fps;
  for (const n of notes) {
    const appear = appearance(n);
    const spawn = appear < start ? start : firstSample(appear - 0.15, fps, (at) => f32(at - appear) > f32(-0.15));
    pools[poolOf[n.kind]].pending.push({ appear, spawn, visit: create(n) });
  }
  for (const pool of pools) pool.pending.sort((a, b) => a.appear - b.appear);
  frame.next = start;
  let remaining = notes.length;
  while (remaining && Number.isFinite(frame.next)) {
    frame.advance(frame.next);
    for (const { slots, free } of pools) {
      for (let i = 0; i < slots.length; i++) {
        if (!slots[i]?.(frame)) continue;
        remaining--;
        slots[i] = undefined;
        free.push(i);
      }
    }
    for (const pool of pools) {
      const { pending, slots, free, capacity } = pool;
      while (pool.cursor < pending.length && (free.length || slots.length < capacity)) {
        const { spawn, visit } = pending[pool.cursor];
        if (spawn > frame.time) {
          frame.wake(spawn);
          break;
        }
        slots[free.pop() ?? slots.length] = visit;
        pool.cursor++;
        frame.wake();
      }
    }
  }
  if (remaining) throw Error('回放判定时间超出可采样范围');
}
