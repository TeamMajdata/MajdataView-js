import { firstSample, frameWindow, gameNoteTime, type ReplayJudgement } from './replay';

type Note = { kind: string; time: number; end: number; mine?: boolean };
const f32 = Math.fround;
// NoteDrop.Autoplay uses this literal even when Game runs faster than 60 Hz.
const lead = f32(0.016667);
const mineWindow = f32(frameWindow(3) / 1000);
const frames = (count: number) => f32(count * f32(1 / 60));

/** Game's Enable autoplay for a single Tap, Star, Touch, Hold or TouchHold. */
export function autoNote(n: Note, fps: number): ReplayJudgement {
  const target = gameNoteTime(n);
  const elapsed = (at: number) => f32(at - target);
  const threshold = n.kind === 'touch' ? 0 : mineWindow;
  // TouchHoldDrop also calls Autoplay for mines. MineHeadCheck takes
  // precedence only if the first eligible update is already past Timing.
  const headTime = n.mine && n.kind !== 'touchHold'
    ? firstSample(target + threshold, fps, (at) => elapsed(at) > threshold)
    : firstSample(target - lead, fps, (at) => elapsed(at) >= -lead);
  if (n.kind !== 'hold' && n.kind !== 'touchHold') return { time: headTime, grade: 7 };

  const length = f32(n.end - n.time);
  const next = (Math.round(headTime * fps) + 1) / fps;
  const avoided = n.mine && f32(headTime) > target;
  // ForceEndCheck runs after MineHeadCheck but before Autoplay. Even a
  // zero-length autoplay hold must therefore survive its head frame.
  const arrival = firstSample(n.end, fps, (at) => elapsed(at) >= length);
  const time = Math.max(avoided ? headTime : next, arrival);
  const result: ReplayJudgement = { time, grade: 7, headTime, headGrade: 7, held: [] };
  if (n.mine) {
    if (avoided && headTime < time) result.held = [{ start: headTime, end: time }];
    return result;
  }

  // BodyCheck requests the riser on the next update. The head feedback
  // waits for GetRemainingTime() < Length, but a very slow update may
  // have already reached the checked body before Autoplay ran.
  if (n.kind === 'touchHold' && next < time) result.riserStart = next;
  const skipHead = frames(n.kind === 'hold' ? 6 : 15), skipTail = frames(12);
  const inBody = length > f32(skipHead + skipTail) && f32(headTime) >= f32(target + skipHead)
    && f32(headTime) <= f32(f32(target + length) - skipTail);
  const feedback = firstSample(target, fps, (at) => f32(length - elapsed(at)) < length);
  const start = inBody ? headTime : Math.max(next, feedback);
  if (start < time) result.held = [{ start, end: time }];
  return result;
}
