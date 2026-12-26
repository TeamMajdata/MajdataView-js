import { expect, it, vi } from 'vitest';
import { lanePoint, sensorPoint } from '../../src/core/geometry.js';
import { indexReplay } from '../../src/core/replay';
import { drawReplayInputs, replayFeedback } from '../../src/core/replayFeedback.js';

const layer = () => ({ draw: vi.fn(), skin: { feedback_circle: true } });

it('flashes an input on a missed note and reconstructs a held button after a seek', () => {
  const replay = indexReplay([
    { inputId: 128, state: 1, time: -0.5 },
    { inputId: 128, state: 0, time: 1 },
    { inputId: 136, state: 1, time: 0 },
  ]);
  const feedback = layer();
  const track = replayFeedback(replay, []);
  drawReplayInputs(feedback, track, 1);
  expect(feedback.draw).not.toHaveBeenCalled();
  drawReplayInputs(feedback, track, -0.5 + 7 / 60);
  const p = lanePoint(1);
  expect(feedback.draw.mock.calls[0].slice(0, 3)).toEqual(['feedback_circle', p.x, p.y]);
  expect(feedback.draw.mock.calls[0][4]).toBeCloseTo(0.35);
  feedback.draw.mockClear();
  drawReplayInputs(feedback, track, 0.9);
  expect(feedback.draw).toHaveBeenCalledTimes(2);
  expect(feedback.draw.mock.calls[1].slice(1, 3)).toEqual(Object.values(lanePoint(1, 511)));
});

it('draws all 33 touch zones and eight buttons, ignores cabinet keys and leaves no stale markers', () => {
  const replay = indexReplay(Array.from({ length: 256 }, (_, inputId) => ({ inputId, state: 1, time: 0 })));
  const feedback = layer();
  const track = replayFeedback(replay, []);
  drawReplayInputs(feedback, track, -0.1);
  expect(feedback.draw).not.toHaveBeenCalled();
  drawReplayInputs(feedback, track, 2);
  const rings = feedback.draw.mock.calls;
  expect(rings).toHaveLength(82);
  expect(rings.every(([key]) => key === 'circlemiss')).toBe(true);
  expect(rings.filter((call) => call[7] === 0xffcf60)).toHaveLength(8);
  expect(rings.filter((call) => call[7] === 0x75efff)).toHaveLength(33);
  const points = rings.filter((call) => call[7] !== 0xffffff).map(([, x, y]) => [x, y]);
  expect(points).toHaveLength(41);
  expect(points).toContainEqual(Object.values(sensorPoint('A', 1)));
  expect(points).toContainEqual(Object.values(sensorPoint('E', 8)));
  expect(points.filter(([x, y]) => x === 0 && y === 0)).toHaveLength(1);
});

it('suppresses outer flashes on successful hits but keeps the physical contact markers', () => {
  const replay = indexReplay([
    { inputId: 0, state: 1, time: 0.9 },
    { inputId: 16, state: 1, time: 0.9 },
    { inputId: 128, state: 1, time: 1.4 },
    { inputId: 0, state: 0, time: 1.41 },
    { inputId: 0, state: 1, time: 1.42 },
  ]);
  const track = replayFeedback(replay, [{ kind: 'touch', area: 'A', lane: 1, judgement: { time: 1, grade: 7 } }]);
  const frame = (time: number) => {
    const feedback = layer();
    drawReplayInputs(feedback, track, time);
    return feedback.draw.mock.calls.map(([key]) => key);
  };
  expect(frame(0.99)).toContain('feedback_circle');
  expect(frame(1)).toEqual(Array(4).fill('circlemiss'));
  expect(frame(1.41)).not.toContain('feedback_circle');
  expect(frame(1.5)).toContain('feedback_circle');
});
