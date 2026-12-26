import animations from './generated/effects.json' with { type: 'json' };
import { drawBurst } from './effects.js';
import { lanePoint, sensorPoint } from './geometry.js';
import { sensorId } from './replay';
import { upperBound } from './timeline.js';

// IORecorder distinguishes the physical A zone from its corresponding button.
const zones = [];
for (let lane = 1; lane <= 8; lane++) {
  zones.push({ id: 127 + lane, point: lanePoint(lane, 511), tint: 0xffcf60 });
  for (const area of 'ABCDE') {
    if (area === 'C' && lane !== 1) continue;
    zones.push({ id: sensorId(area, lane), point: sensorPoint(area, lane), tint: 0x75efff });
  }
}

// NoteEffectManager defaults to Outer_Only. A successful tap or A touch cancels
// that lane's feedback and suppresses new flashes for the next 416.6675 ms.
export function replayFeedback(replay, notes) {
  const lanes = Array.from({ length: 8 }, (_, i) => ({ point: lanePoint(i + 1), hits: [], presses: [] }));
  for (const n of notes) {
    if (n.kind === 'slide' || n.kind === 'touchHold' || (n.kind === 'touch' && n.area !== 'A')) continue;
    const { grade, time } = n.judgement;
    if (grade > 0 && grade < 14) lanes[n.lane - 1].hits.push(time);
  }
  for (const lane of lanes) lane.hits.sort((a, b) => a - b);
  for (const { state, inputId, time } of replay.events) {
    const index = inputId < 128 ? inputId : inputId - 128;
    if (state && index < 8) lanes[index].presses.push(time);
  }
  const markers = zones.filter(({ id }) => replay.presses[id].length)
    .map(({ id, point, tint }) => ({ point, tint, presses: replay.presses[id] }));
  return { lanes, markers };
}

const startTime = (press) => press.start;
const identity = (time) => time;

export function drawReplayInputs(layer, feedback, time) {
  for (const { point, hits, presses } of feedback.lanes) {
    const start = presses[upperBound(presses, time, identity) - 1];
    if (start == null) continue;
    const frame = (time - start) * animations.fps;
    if (frame >= animations.feedback.length) continue;
    const hit = hits[upperBound(hits, time, identity) - 1];
    if (hit == null || start - hit >= 0.4166675) drawBurst(layer, animations.feedback, frame, point);
  }
  for (const { point, tint, presses } of feedback.markers) {
    const press = presses[upperBound(presses, time, startTime) - 1];
    if (press && time < press.end) {
      // Keep the middle clear so contacts do not obscure the star or TouchHold.
      layer.draw('circlemiss', point.x, point.y, 0, 0.28, 0.28, 1, tint);
      layer.draw('circlemiss', point.x, point.y, 0, 0.09, 0.09, 1, 0xffffff);
    }
  }
}
