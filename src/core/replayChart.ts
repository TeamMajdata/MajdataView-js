import type { ReplayInputs } from './replay';
import { judgeNotes } from './replayNotes';
import { judgeSlide } from './replaySlide';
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
