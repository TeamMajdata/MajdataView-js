import { drawHoldEffect, drawJudgement, heldAt } from './effects.js';
import { laneAngle, lanePoint } from './geometry.js';
import { drawBreak, drawShine, exTint, NOTE_APPEAR_RATE, variant } from './noteStyle.js';
import { firstSample } from './replay';
import { starSpin } from './slideMotion.js';
import { holdSpan } from './timeline.js';

const f32 = Math.fround;
const inner = f32(1.225), outer = f32(4.8);
const rate = f32(NOTE_APPEAR_RATE), initial = f32(1 - f32(rate * inner));
const lead = (speed) => f32(f32(initial + f32(outer * rate)) / f32(f32(speed) * rate));
const admitted = (time, appear) => f32(f32(time) - appear) > f32(-0.15);
const distance = (elapsed, speed) => f32(f32(elapsed * speed) + outer);
const endsAt = (n) => n.judgement?.time ?? n.end;
const isHead = (n) => n.kind === 'star' || !!n.slideHead;

// NoteHelper.GetTapPosition builds each outer anchor in single precision.
// Running and Arrived scale that vector, including at very high reverse HS.
const anchors = Array.from({ length: 8 }, (_, i) => {
  const a = f32((3 - 2 * i) * 0.125 * f32(Math.PI));
  return { x: f32(f32(Math.cos(a)) * outer), y: -f32(f32(Math.sin(a)) * outer) };
});
function notePosition(lane, radius) {
  if (radius === 122.5) return lanePoint(lane, radius);
  const point = anchors[lane - 1], ratio = f32(f32(radius / 100) / outer);
  return { x: f32(point.x * ratio) * 100, y: f32(point.y * ratio) * 100 };
}

/** NoteLoader links consecutive ring notes after folding. A repeated lane
 * skips the link and starts another binding. EachLineBinding follows a Tap
 * in preference to a Hold and ends when any member leaves the pool. */
export function bindEachLines(notes) {
  const points = new Map(), bindings = new Map();
  for (const n of notes) {
    if (n.mine || n.each === false || n.kind === 'slide' || n.kind.startsWith('touch')) continue;
    if (!points.has(n.time)) points.set(n.time, []);
    points.get(n.time).push(n);
  }
  for (const group of points.values()) {
    group.sort((a, b) => Number(isHead(a)) - Number(isHead(b)));
    for (let i = 0; i + 1 < group.length; i++) {
      let provider = group[i], until = endsAt(provider);
      const links = [];
      while (i + 1 < group.length) {
        const a = group[i], b = group[i + 1];
        const delta = (b.lane - a.lane + 8) % 8;
        if (!delta) break;
        const start = delta >= 4 ? b.lane : a.lane;
        links.push({ key: 'eachline' + Math.min(delta, 8 - delta), angle: (start - 1) * Math.PI / 4 });
        if (provider.kind === 'hold' && b.kind !== 'hold') provider = b;
        until = Math.min(until, endsAt(b));
        i++;
      }
      if (links.length) bindings.set(provider, { links, until });
    }
  }
  return bindings;
}

function drawLines(board, n, time, speed, angle, radius, scaling, star) {
  // Game uses the ordinary guide for a mine, including the slide guide on stars.
  const each = n.each && (!n.mine || (!star && n.kind !== 'hold'));
  const key = n.brk ? 'break' : each ? 'each' : star ? 'starline' : 'normal';
  let scale = Math.abs(f32(f32(radius / 100) / outer));
  board.lines.draw(key, 0, 0, angle, scaling && n.kind === 'hold' ? 0.2552 : scale);
  const binding = board.eachLinks?.get(n);
  if (!binding || time >= binding.until) return;
  // Unlike the notes, CreateEachLine uses signed HS for the pool admission time.
  if (speed < 0) {
    const appear = f32(f32(n.time) - lead(speed));
    if (!admitted(time, appear)) return;
    // If a reverse Tap has already crossed the inner circle on this line's
    // first frame, EachLineDrop stays in Scaling even as the Tap runs on.
    if (n.kind !== 'hold' && radius < 122.5) {
      const fps = board.chart?.replay?.frameRate;
      const first = fps ? firstSample(appear - 0.15, fps, (at) => admitted(at, appear)) : appear - 0.15;
      const start = distance(f32(f32(first) - f32(n.time)), f32(speed));
      if (f32(f32(start * rate) + initial) <= f32(0.3)) return;
      if (start < inner) scale = 122.5 / 480;
    }
  }
  for (const link of binding.links) {
    (board.eachLines ?? board.lines).draw(link.key, 0, 0, link.angle, scale);
  }
}

function drawTap(board, n, time, speed, angle, radius, scale, star) {
  const p = notePosition(n.lane, radius);
  const base = star ? 'star' : 'tap';
  const style = variant(n);
  const suffix = !n.double ? style : n.mine ? (n.brk ? '_break_double_mine' : '_double_mine') : style + '_double';
  const rotating = n.rotate || (isHead(n) && n.spinLength != null && n.spinPeriod != null);
  const rotation = angle + (rotating
    ? starSpin(n, time - n.time, speed, NOTE_APPEAR_RATE, board.chart?.replay?.frameRate) : 0);
  if (n.brk) drawBreak(board.notes, base + suffix, p.x, p.y, rotation, scale, scale, 1, time);
  else board.notes.draw(base + suffix, p.x, p.y, rotation, scale);
  if (n.ex) {
    board.notes.draw(base + (n.double ? '_ex_double' : '_ex'), p.x, p.y, rotation, scale, scale, 1, exTint(n));
  }
}

// HoldDrop.Arrived moves the whole sprite with the tail. Its sliced height
// and end marker retain the last Running frame even when the head is late.
function holdPose(n, time, speed, elapsed, head, scaling, factor, fps) {
  if (scaling) return { center: 122.5, radius: 122.5, size: 142, endVisible: false };
  const length = f32(n.end - n.time);
  const tail = distance(f32(elapsed - length), speed) * 100;
  if (elapsed >= length) {
    let size = 140, endVisible = true;
    if (fps) {
      const target = f32(n.time);
      const arrival = firstSample(n.end, fps, (at) => f32(at - target) >= length);
      const prev = f32(f32(arrival - 1 / fps) - target);
      const a = distance(prev, speed), b = distance(f32(prev - length), speed);
      size = a < inner ? 142 : 140 + (Math.min(outer, a) - Math.max(inner, b)) * 100 / factor;
      endVisible = b >= inner;
    }
    return { center: tail, radius: tail, size, endVisible };
  }
  const span = holdSpan(time, n, speed, head * 100, tail);
  const size = 140 + (span.size - 140) / factor;
  return { center: (span.head + span.tail) / 2, radius: span.head, size, endVisible: span.endVisible };
}

function bodyStarted(n, time, fps) {
  if (!fps) return time >= n.time + 6 / 60 && n.end > n.time + 18 / 60;
  const target = f32(n.time), length = f32(n.end - n.time);
  const head = f32(6 * f32(1 / 60)), tail = f32(12 * f32(1 / 60));
  if (length <= f32(head + tail)) return false;
  const from = f32(target + head), to = f32(f32(target + length) - tail);
  const first = firstSample(from, fps, (at) => at >= from);
  return first <= time && f32(first) <= to;
}

function drawHold(board, n, time, angle, scale, pose) {
  const { center, size, endVisible } = pose;
  const held = heldAt(n, time);
  const body = n.mine ? held : bodyStarted(n, time, board.chart?.replay?.frameRate);
  const base = 'hold' + variant(n);
  const state = held ? base + '_on' : 'hold_off';
  const key = body && board.skin.holdSlices[state] ? state : base;
  const unit = lanePoint(n.lane, 1), p = notePosition(n.lane, center);
  // Hold_End sits below the sliced body, which in turn sits below the EX outline.
  if (endVisible) {
    const end = n.brk ? 'hold_break_end' : n.each && !n.mine ? 'hold_each_end' : 'hold_end';
    const r = (68.25 - size / 2) * scale;
    board.notes.draw(end, p.x + unit.x * r, p.y + unit.y * r, angle, scale);
  }
  // CustomSkin supplies 58 px top and bottom borders. Only the middle stretches.
  const offset = scale * (size - 58) / 2;
  const brightness = body && held ? 0.95 + Math.abs(Math.sin(time * 12.5)) * 0.5 : 1;
  function drawSlice(texture, r, sy, ex) {
    const x = p.x + unit.x * r, y = p.y + unit.y * r;
    if (ex) board.notes.draw(texture, x, y, angle, scale, sy, 1, exTint(n));
    else if (body && held) drawShine(board.notes, texture, x, y, angle, scale, sy, 1, brightness);
    else if (!body && n.brk) drawBreak(board.notes, texture, x, y, angle, scale, sy, 1, time);
    else board.notes.draw(texture, x, y, angle, scale, sy);
  }
  function drawBody(name, ex) {
    const parts = board.skin.holdSlices[name];
    if (!parts) return;
    drawSlice(name + 'Top', offset, scale, ex);
    drawSlice(name + 'Middle', 0, scale * (size - 116) / parts.middle, ex);
    drawSlice(name + 'Bottom', -offset, scale, ex);
  }
  drawBody(key, false);
  if (n.ex) drawBody('hold_ex', true);
  if (held) drawHoldEffect(board.effects, lanePoint(n.lane), time - n.time, n.judgement?.headGrade);
}

/** Reconstruct the TapDrop / HoldDrop update at an absolute chart time. */
export function drawLaneNote(board, n, time, speed, entry) {
  if (time >= endsAt(n)) {
    drawJudgement(board, n, lanePoint(n.lane), time, entry);
    return;
  }
  const hold = n.kind === 'hold';
  const angle = laneAngle(n.lane);
  const elapsed = f32(f32(time) - f32(n.time));
  const scroll = f32(hold ? Math.abs(speed) : speed);
  if (scroll < 0) {
    const appear = f32(f32(n.time) - Math.max(lead(-scroll), f32(0.15)));
    if (!admitted(time, appear)) return;
  }
  const head = distance(elapsed, scroll);
  // Reverse taps start in Running. As they cross the inner circle they keep
  // their full size and can travel through the centre before a late miss.
  const scaling = scroll > 0 && head < inner;
  const growth = scaling ? f32(f32(head * rate) + initial) : 1;
  const factor = (hold ? board.settings?.HoldScale : board.settings?.TapScale) ?? 1;
  const scale = growth * factor;
  if (scale <= 0) return;
  const pose = hold ? holdPose(n, time, scroll, elapsed, head, scaling, factor, board.chart?.replay?.frameRate) : null;
  const radius = pose ? pose.radius : scaling ? 122.5 : head * 100;
  const headStar = n.kind === 'star' || (n.slideHead && n.spinLength != null && n.spinPeriod != null);
  const star = headStar || n.star;
  if (growth > f32(0.3)) drawLines(board, n, time, speed, angle, radius, scaling, star);
  if (pose) drawHold(board, n, time, angle, scale, pose);
  else drawTap(board, n, time, speed, angle, radius, scale, star);
}
