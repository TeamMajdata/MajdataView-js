import { clamp } from './geometry.js';
import { firstSample, gameNoteTime, gameSlideStart } from './replay';
import { upperBound } from './timeline.js';

const f32 = Math.fround;
const fadeStart = (n, speed) => f32(gameNoteTime(n) - f32(f32(3.926913) / Math.abs(f32(speed))));
const fullOpacityTime = (n) => f32(gameNoteTime(n) - f32(0.05));

// BreakMaterial starts on the first update strictly after this boundary.
export function slideFadeComplete(n, time) {
  return f32(time) > fullOpacityTime(n);
}

// SlideBase.SlideBarFadeIn checks the start first. At very high HS the start
// can be *after* the usual completion at 50 ms before the head.
export function slideFadeIn(n, time, speed) {
  const start = fadeStart(n, speed);
  const now = f32(time);
  if (now < start) return 0;
  const complete = fullOpacityTime(n);
  if (now > complete) return 1;
  const duration = clamp(f32(complete - start), 0, f32(0.2));
  const cutoff = f32(start + duration);
  const max = n.slidePath.wifi ? 1 : 0.5;
  // If the two boundaries round to the same Single, Game has no positive
  // alpha on that frame. The next update will switch to full opacity.
  if (!duration) return 0;
  if (now > cutoff) return max;
  return max * clamp(f32(1 - f32(f32(cutoff - now) / duration)));
}

// TapDrop rotates even on the first scaling frame. Reverse taps enter
// Running immediately when NotePool admits them, 150 ms before AppearTiming.
function firstSpinFrame(n, speed, rate, fps) {
  const head = gameNoteTime(n);
  const initial = f32(1 - f32(rate * f32(1.225)));
  const outer = f32(4.8);
  const lead = f32(f32(initial + f32(outer * rate)) / f32(Math.abs(speed) * rate));
  if (speed < 0) {
    const appear = f32(head - Math.max(lead, f32(0.15)));
    return firstSample(appear - 0.15, fps, (at) => f32(at - appear) > f32(-0.15));
  }
  return firstSample(head - lead, fps, (at) => {
    const distance = f32(f32(f32(at - head) * speed) + outer);
    return f32(f32(distance * rate) + initial) >= 0;
  });
}

// NoteLoader.UpdateStarRotateSpeed uses the number of visible arrows plus
// one (20 for WiFi). A standalone $$ star instead rotates at 440 deg/s.
export function starSpin(n, elapsed, speed, appearRate, fps) {
  if (!speed) return 0;
  let velocity = 440;
  if (n.kind === 'star' || (n.slideHead && n.spinLength != null && n.spinPeriod != null)) {
    const motion = f32(f32(n.spinLength * f32(0.47)) / f32(f32(n.spinPeriod) * 1000));
    const ratio = f32(motion / f32(0.0034803742562305));
    velocity = Math.min(1080, f32(f32(68.54838709677419) * ratio));
  } else if (!n.rotate) return 0;
  if (fps) {
    const first = firstSpinFrame(n, f32(speed), f32(appearRate), fps);
    const frames = Math.max(0, (n.time + elapsed - first) * fps + 1);
    return frames * f32(velocity * f32(1 / fps)) * Math.PI / 180;
  }
  const lead = (4.8 - 1.225 + 1 / appearRate) / Math.abs(speed);
  const age = elapsed + (speed < 0 ? Math.max(lead, 0.15) + 0.15 : lead);
  return Math.max(0, age) * velocity * Math.PI / 180;
}

export function slideProgress(n, time) {
  const now = f32(time), start = gameSlideStart(n);
  if (now < start) return 0;
  const length = f32(n.end - n.travel);
  if (!(length > 0)) return 1;
  if (now === start) return 0;
  // GetRemainingTimeWithoutOffset subtracts from the rounded arrival.
  // The rounding order matters for both pose and erase boundaries.
  const left = Math.max(0, f32(f32(start + length) - now));
  return clamp(f32(f32(length - left) / length));
}

export function guideAlpha(n, time) {
  const now = f32(time), head = gameNoteTime(n), start = gameSlideStart(n);
  if (now <= head) return 0;
  return now >= start ? 1 : clamp(f32(1 - f32(f32(start - now) / f32(start - head))));
}

// An exact U-turn has two equally short arcs. Recover the Z rotations that
// ExtendSlideDrop passes to Quaternion.Euler, including its 18° star offset.
// The sign of the Single quaternion dot product decides which arc Slerp uses.
function halfAngle(angle) {
  let degrees = -angle * 180 / Math.PI;
  if (degrees < 0 || degrees > 360) degrees = (degrees % 360 + 360) % 360;
  return f32(f32(f32(degrees) + 18) * f32(Math.PI / 180)) / 2;
}

function rotationDelta(a, b) {
  const delta = Math.atan2(Math.sin(b - a), Math.cos(b - a));
  if (Math.PI - Math.abs(delta) > 1e-6) return delta;
  const u = halfAngle(a), v = halfAngle(b);
  const dot = f32(f32(Math.cos(u)) * f32(Math.cos(v))) + f32(f32(Math.sin(u)) * f32(Math.sin(v)));
  return Math.sign(u - v) * (dot < 0 ? -Math.PI : Math.PI);
}

// Unity SlerpUnclamped normalizes a linear quaternion blend for nearby
// poses (dot > 0.95). For Z-only rotations the quaternion is a half-angle
// unit vector, so atan2 gives the interpolated direction without a 3D mesh.
function interpolateRotation(a, b, t) {
  if (!t || a === b) return a;
  const delta = rotationDelta(a, b);
  const dot = Math.cos(delta / 2);
  if (dot <= 0.95) return a + delta * t;
  return a + 2 * Math.atan2(t * Math.sin(delta / 2), 1 - t + t * dot);
}

// SingleSlideBase moves by pose index, including the two endpoints and every
// joint. The angular interpolation takes the shorter arc, as Quaternion.Slerp does.
export function guidePose(path, progress, branch = 0) {
  if (path.wifi) {
    const a = path.start, b = path.ends[branch];
    return { x: a.x + (b.x - a.x) * progress, y: a.y + (b.y - a.y) * progress, angle: b.angle };
  }
  const poses = path.stars;
  const position = f32((poses.length - 1) * progress);
  const index = Math.min(Math.floor(position), poses.length - 2);
  const t = position - index;
  const a = poses[index], b = poses[index + 1];
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    angle: interpolateRotation(a.angle, b.angle, t) - Math.PI / 10,
  };
}

export function hiddenArrows(n, time, progress) {
  const path = n.slidePath;
  if (n.judgement) {
    // An untouched replay slide keeps its arrows until judgement. The star
    // still follows the chart clock, even when all areas were finished early.
    const events = n.judgement.slideProgress;
    if (!events?.length) return 0;
    const i = upperBound(events, time, (e) => e.time);
    return events[i - 1]?.hidden ?? 0;
  }
  if (n.mine) {
    const judgeTime = f32(gameSlideStart(n) + f32(f32(n.end - n.travel) * f32(1 - f32(path.slideConst))));
    if (f32(time) >= judgeTime) return path.bars.length;
  }
  return autoHiddenArrows(path, progress);
}

// SlideBarFadeIn enables every renderer before the sensor pass. Bars erased
// before its final update reappear on the next fade update. HideBar never
// revisits them, so they remain a separate visible prefix until End.
export function restoredArrows(n, time, speed, fps) {
  const events = n.judgement?.slideProgress;
  if (!fps || !events?.length) return 0;
  const start = fadeStart(n, speed), complete = fullOpacityTime(n);
  const first = f32(events[0].time);
  if (first >= start && first > complete) return 0;
  const end = upperBound(events, time, (event) => {
    const at = f32(event.time);
    if (at >= start && at > complete) return Infinity;
    return (Math.round(event.time * fps) + 1) / fps;
  });
  return events[end - 1]?.hidden ?? 0;
}

export function autoHiddenArrows(path, progress) {
  if (progress >= 1) return path.bars.length;
  if (path.wifi) {
    // WifiDrop.Autoplay returns before the first of its four area boundaries.
    return progress > 0.7 ? 9 : progress > 0.4 ? 5 : progress >= 0.25 ? 2 : 0;
  }
  const queue = path.queues[0];
  return queue[Math.floor(f32(progress * queue.length)) - 1]?.finish ?? 0;
}

// StarOver and BreakStarOver have zero-slope alpha keys on frames 0, 2, 17,
// 25 at 60 fps. BreakStarOver alternates brightness every two frames.
const smooth = (t) => t * t * (3 - 2 * t);
export function slideResultAlpha(age) {
  const frame = age * 60;
  return smooth(clamp(Math.min(frame / 2, (25 - frame) / 8)));
}

export function slideResultBrightness(age) {
  const t = (age * 30) % 2;
  return 0.9 + 0.7 * smooth(t <= 1 ? t : 2 - t);
}

// SlideOK.PlayResult puts lower grades in front of higher grades.
export function slideResultPriority(grade = 7) {
  const rank = Math.abs(grade - 7);
  return rank === 0 ? 0 : rank <= 2 ? 1 : rank <= 5 ? 2 : rank === 6 ? 3 : 4;
}

export function slideResultTexture(style, grade, skin) {
  const base = 'just_' + style;
  const side = grade < 7 ? '_late_' : '_fast_';
  const rank = Math.abs(grade - 7);
  if (rank === 7) {
    const key = (grade === 0 ? 'miss_' : 'toofast_') + style;
    return skin[key] ? key : 'judge_text_miss';
  }
  if (rank > 2) {
    const key = base + side + (rank === 6 ? 'gd' : 'gr');
    return skin[key] ? key : rank === 6 ? 'judge_text_good' : 'judge_text_great';
  }
  if (rank && skin[base + side + 'p']) return base + side + 'p';
  // DisplayCriticalPerfect defaults to false. Older atlases have only "just".
  return skin[base + '_p'] ? base + '_p' : base;
}
