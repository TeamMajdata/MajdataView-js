import type { ReplayInputs } from './replay';
import { autoNote } from './autoNotes';
import { judgeNotes } from './replayNotes';
import { autoSlide, judgeSlide } from './replaySlide';
import type { compileChart } from './simai.js';

// The original chart times still drive approach animations, answer sounds and the
// editor timeline. Only the note results and input indicators depend on this play.
export function withReplay(chart: ReturnType<typeof compileChart>, replay: ReplayInputs) {
  const results = judgeNotes(chart.notes, replay);
  const notes = chart.notes.map((n) => ({
    ...n,
    judgement: n.kind === 'slide' ? judgeSlide(n, replay) : results.get(n)!,
  }));
  return { ...chart, notes, replay };
}

// Autoplay shares the presentation and score timeline with replay. Keep the
// chart's original start/end times for movement, beat markers and Answer.
export function withAutoplay(chart: ReturnType<typeof compileChart>, fps = 60) {
  if (!Number.isFinite(fps) || fps < 1 || fps > 1000) fps = 60;
  const notes = chart.notes.map((n) => ({
    ...n,
    judgement: n.kind === 'slide' ? autoSlide(n, fps) : autoNote(n, fps),
  }));
  return { ...chart, notes, autoplayFrameRate: fps };
}
