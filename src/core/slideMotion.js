import { clamp } from './geometry.js';
import { upperBound } from './timeline.js';

// SlideBase.SlideBarFadeIn checks the start first. At very high HS the start
// can be *after* the usual completion at 50 ms before the head.
export function slideFadeIn(n, time, speed) {
  const start = n.time - 3.926913 / Math.abs(speed);
  if (time < start) return 0;
  const complete = n.time - 0.05;
  if (time > complete) return 1;
  const duration = clamp(complete - start, 0, 0.2);
  const max = n.slidePath.wifi ? 1 : 0.5;
  return duration ? max * clamp((time - start) / duration) : max;
}

// TapDrop rotates the head from the frame on which it starts to scale.
// NoteLoader estimates velocity from the number of visible arrows plus one.
export function starSpin(n, elapsed, speed, appearRate) {
  if (!speed) return 0;
  const age = elapsed + (4.8 - 1.225 + 1 / appearRate) / Math.abs(speed);
  const velocity = n.kind === 'star'
    ? Math.min(1080, 68.54838709677419 * n.spinLength * 0.47 / (n.spinPeriod * 1000 * 0.0034803742562305))
    : 440;
  return Math.max(0, age) * velocity * Math.PI / 180;
}

export function slideProgress(n, time) {
  if (time < n.travel) return 0;
  return n.end > n.travel ? clamp((time - n.travel) / (n.end - n.travel)) : 1;
}

export function guideAlpha(n, time) {
  if (time <= n.time) return 0;
  return time >= n.travel ? 1 : (time - n.time) / (n.travel - n.time);
}

// SingleSlideBase moves by pose index, including the two endpoints and every
// joint. The angular interpolation takes the shorter arc, as Quaternion.Slerp does.
export function guidePose(path, progress, branch = 0) {
  if (path.wifi) {
    const a = path.start, b = path.ends[branch];
    return { x: a.x + (b.x - a.x) * progress, y: a.y + (b.y - a.y) * progress, angle: b.angle };
  }
  const poses = path.stars;
  const position = (poses.length - 1) * progress;
  const index = Math.min(Math.floor(position), poses.length - 2);
  const t = position - index;
  const a = poses[index], b = poses[index + 1];
  const delta = b.angle - a.angle;
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    angle: a.angle + t * Math.atan2(Math.sin(delta), Math.cos(delta)) - Math.PI / 10,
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
  if (n.mine && progress >= 1 - path.slideConst) return path.bars.length;
  return autoHiddenArrows(path, progress);
}

export function autoHiddenArrows(path, progress) {
  if (progress >= 1) return path.bars.length;
  if (path.wifi) {
    // WifiDrop.Autoplay returns before the first of its four area boundaries.
    return progress > 0.7 ? 9 : progress > 0.4 ? 5 : progress >= 0.25 ? 2 : 0;
  }
  const queue = path.queues[0];
  return queue[Math.floor(progress * queue.length) - 1]?.finish ?? 0;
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
