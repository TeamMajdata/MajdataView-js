import { firstSample, gameNoteTime, sensorId } from './replay';

const f32 = Math.fround;

// HoldDrop ignores the first 6 frames, TouchHoldDrop the first 15. Both
// ignore the last 12. A short hold can miss the entire body-check window.
export function holdBodyTime(n, fps) {
  if (n.mine) return Infinity;
  if (n.judgement?.bodyTime !== undefined) return n.judgement.bodyTime ?? Infinity;
  const lead = n.kind === 'touchHold' ? 15 : 6;
  if (!fps) return n.end > n.time + (lead + 12) / 60 ? n.time + lead / 60 : Infinity;
  const target = gameNoteTime(n), length = f32(n.end - n.time);
  const head = f32(lead * f32(1 / 60)), tail = f32(12 * f32(1 / 60));
  if (length <= f32(head + tail)) return Infinity;
  const from = f32(target + head), to = f32(f32(target + length) - tail);
  const first = firstSample(from, fps, (at) => at >= from);
  return f32(first) <= to ? first : Infinity;
}

// Each lane and each sensor has one HoldEffectDisplayer. Play while active
// keeps the original tint. Any release or End resets it, even if a different
// note started the ripple. A later press can start the same instance again.
export function bindHoldEffects(entries, fps) {
  const slots = new Map();
  for (const entry of entries) {
    const { n } = entry;
    if (n.kind !== 'hold' && n.kind !== 'touchHold') continue;
    const lane = n.kind === 'hold';
    // Use physical button IDs so A1 and the outer key 1 stay independent.
    const key = lane ? 127 + n.lane : sensorId(n.area, n.lane);
    if (!slots.has(key)) slots.set(key, []);
    const events = slots.get(key);
    const end = n.judgement?.time ?? n.end;
    const start = n.mine ? n.judgement?.headTime ?? n.time + (lane ? 3 / 60 : 0) : n.time;
    const spans = n.judgement?.held ?? [{ start, end }];
    entry.rings = [];
    entry.bodyTime = holdBodyTime(n, fps);
    for (const span of spans) {
      if (span.start < end) events.push({ time: span.start, entry, on: true });
      if (span.end < end) events.push({ time: span.end, entry, on: false });
    }
    // On entering the body the note calls Play again even if the early head
    // already requested it. Another hold may have reset the effect since.
    if (entry.bodyTime < end) {
      const time = entry.bodyTime;
      const on = spans.some((s) => s.start <= time && time < s.end);
      events.push({ time, entry, on });
    }
    events.push({ time: end, entry, on: false });
  }
  for (const events of slots.values()) {
    events.sort((a, b) => a.time - b.time || a.entry.index - b.entry.index);
    let active;
    for (const { time, entry, on } of events) {
      if (on && !active) {
        active = { start: time, end: Infinity };
        entry.rings.push(active);
      } else if (!on && active) {
        active.end = time;
        active = null;
      }
    }
  }
}
