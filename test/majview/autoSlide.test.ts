import { describe, expect, it } from 'vitest';
import { autoSlide } from '../../src/core/replaySlide';
import { compileChart } from '../../src/core/simai.js';
import { hiddenArrows, slideProgress } from '../../src/core/slideMotion.js';

function sample(token: string, fps = 60) {
  const chart = compileChart({ first: 1, inote_1: '(120){4}' + token + ',' }, 0);
  const n = chart.notes.find((note) => note.kind === 'slide');
  const judgement = autoSlide(n, fps);
  return { ...n, judgement };
}

describe('Game automatic slide updates', () => {
  // Frame number, cumulative hidden bars and End from SingleSlideBase/WifiDrop.
  it.each([
    ['1-5[2:1]', [[102, 4], [115, 7], [127, 12], [139, 16], [150, 19]], 151],
    ['1-4q7[0.5##0.1]', [[92, 4], [93, 27], [94, 36], [95, 45], [96, 60]], 97],
    ['1w5[2:1]', [[105, 2], [115, 5], [132, 9], [150, 11]], 151],
    ['1-3[0##0.001]', [[62, 13]], 63],
  ] as const)('advances the queue in frame order on %s', (token, events, end) => {
    const n = sample(token);
    expect(n.judgement.slideProgress).toEqual(events.map(([f, hidden]) => ({ time: f / 60, hidden })));
    expect(n.judgement.time).toBe(end / 60);
    expect(n.judgement.grade).toBe(7);
    // Rewind into the preceding interval from each transition.
    for (let i = events.length - 1; i >= 0; i--) {
      const at = events[i][0] / 60;
      expect(hiddenArrows(n, at, slideProgress(n, at))).toBe(events[i][1]);
      expect(hiddenArrows(n, at - 1 / 60, 0)).toBe(events[i - 1]?.[1] ?? 0);
    }
  });

  it('keeps the guide at the end for a frame after all bars have cleared', () => {
    for (const fps of [60, 120, 240]) {
      const n = sample('1-5[2:1]', fps);
      expect(n.judgement.slideProgress.at(-1)).toEqual({ time: 2.5, hidden: 19 });
      expect(n.judgement.time).toBe((2.5 * fps + 1) / fps);
      expect(n.judgement.slideStart).toBe((1.5 * fps + 2) / fps);
    }
    expect(sample('1-3[0##0.001]').judgement.slideStart).toBeUndefined();
  });

  it('applies the mine countdown and the WiFi completion override separately', () => {
    for (const [token, hidden, end] of [['1-5m[2:1]', 19, 152], ['1w5m[2:1]', 11, 151]] as const) {
      const n = sample(token);
      expect(n.judgement.slideProgress.at(-1)).toEqual({ time: 141 / 60, hidden });
      expect(n.judgement.time).toBe(end / 60);
      expect(n.judgement.slideStart).toBeUndefined();
    }
  });

  it('times out a zero-duration slide without turning its undefined progress into an early hit', () => {
    const n = sample('1-5[0##0]');
    expect(n.judgement).toMatchObject({ grade: 0, time: 97 / 60, slideProgress: [] });
  });
});
