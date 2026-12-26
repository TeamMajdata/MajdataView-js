import { clamp, lanePoint, slidePoint } from './geometry.js';
import { slideTable } from './slideTables.js';

// Classic is the Game scene's default connection style. Restart the arrow
// spacing in every segment, keeping the joint as a star pose only.
function connect(segments) {
  const first = segments[0].shape;
  const last = segments.at(-1).shape;
  const bars = [], stars = [first.start], parts = [];
  let length = 0, code = '';
  for (let i = 0; i < segments.length; i++) {
    const s = segments[i].shape;
    if (s.wifi) throw Error('WiFi cannot be part of a connected slide');
    const final = i === segments.length - 1;
    code += final ? s.code : s.code.slice(0, -2) + 'A';
    parts.push(...s.parts);
    const arrows = !final && s.conditional ? [...s.bars, s.conditional] : s.bars;
    for (const bar of arrows) {
      const p = { ...bar, distance: length + bar.distance };
      bars.push(p);
      stars.push(p);
    }
    length += s.length;
    stars.push({ ...s.end, distance: length });
  }
  return { ...last, code, start: first.start, bars, stars, parts, length, roundedEnd: false };
}

const singles = new WeakMap();
export function slidePath(start, segments) {
  const single = segments.length === 1;
  const shape = single ? segments[0].shape : connect(segments);
  if (single && singles.has(shape)) return singles.get(shape);
  // The full chain may itself be a known slide, e.g. 1-7-5 has the table of 1V75.
  const table = slideTable(shape.code, start) ?? generatedTable(shape);
  const path = { ...shape, ...table };
  if (single) singles.set(shape, path);
  return path;
}

// SlideDataBuilder samples the entire path, including the joints. These circles
// are used to find the nearest sensors, not to position touch notes.
const centers = Array.from({ length: 8 }, (_, i) => [lanePoint(i + 1, 440), lanePoint(i + 1, 210)]);
function sensorAt({ x, y }) {
  if (x * x + y * y < 55 ** 2) return 16;
  for (let i = 0; i < centers.length; i++) {
    const [a, b] = centers[i];
    if ((x - a.x) ** 2 + (y - a.y) ** 2 < 80 ** 2) return i;
    if ((x - b.x) ** 2 + (y - b.y) ** 2 < 45 ** 2) return i + 8;
  }
  return null;
}

function nearestSensors({ length, parts }) {
  const samples = Math.round(length / 10);
  const nodes = [];
  let current = null, enter = 0, part = 0, offset = 0;
  for (let i = 0; i < samples; i++) {
    const distance = length * i / samples;
    // Geometry keeps lengths in Unity units until the path is sampled.
    const units = distance / 100;
    while (units > offset + parts[part].length) offset += parts[part++].length;
    const sensor = sensorAt(slidePoint(parts[part], units - offset));
    if (current === sensor) continue;
    if (current !== null) nodes.push({ sensor: current, distance: (enter + distance) / 2 });
    current = sensor;
    enter = distance;
  }
  nodes[0].distance = 0;
  nodes.push({ sensor: current, distance: length });
  return nodes;
}

// Fractions of the distance between consecutive sensor centers at which
// pressing and releasing an area advances the arrows. Some crossings insert
// an intermediate area accepting either of two sensors.
function crossing(from, to) {
  if (from === 16) return [[0.4, 0.7, [from]]];
  if (to === 16) return [[0.3, 0.6, [from]]];
  const diff = (16 + to - from) % 8;
  const gap = Math.min(diff, 8 - diff);
  const step = diff < 4 ? 1 : -1;
  const mid = (from + step + 8) % 8;
  const mid2 = (mid + step + 8) % 8;
  if (from < 8 && to < 8) {
    if (gap === 1) return [[0.32, 0.68, [from]]];
    if (gap === 2) return [[0.2, 0.38, [from]], [0.62, 0.8, [mid, mid + 8]]];
  } else if (from >= 8 && to >= 8) {
    if (gap === 1) return [[0.35, 0.65, [from]]];
    if (gap === 2) return [[0.22, 0.4, [from]], [0.6, 0.78, [mid + 8, 16]]];
    if (gap === 3) return [[0.15, 0.28, [from]], [0.43, 0.57, [mid + 8, 16]], [0.72, 0.85, [mid2 + 8, 16]]];
  } else if (from < 8) {
    if (gap === 0) return [[0.5, 0.8, [from]]];
    if (gap === 1) return [[0.45, 0.77, [from]]];
    if (gap === 3) return [[0.2, 0.34, [from]], [0.54, 0.67, [from + 8, mid + 8]], [0.8, 0.9, [mid2 + 8, 16]]];
  } else {
    if (gap === 0) return [[0.2, 0.5, [from]]];
    if (gap === 1) return [[0.23, 0.55, [from]]];
    if (gap === 3) return [[0.1, 0.2, [from]], [0.33, 0.46, [mid + 8, 16]], [0.66, 0.8, [to + 8, mid2 + 8]]];
  }
  throw Error('Unsupported slide sensor crossing ' + from + ' to ' + to);
}

function generatedTable(path) {
  const nodes = nearestSensors(path);
  const { length, bars, stars } = path;
  // Straight exits have a shorter final window when coming from another A.
  const tail = path.parts.at(-1).center ? 175 : nodes.at(-2).sensor < 8 ? 130 : 159;
  const judgeDistance = length - tail;
  // Star poses have equal travel time but may be unevenly spaced.
  let next = stars.length - 1;
  while (next > 1 && stars[next - 1].distance >= judgeDistance) next--;
  const start = stars[next - 1].distance;
  const offset = clamp((judgeDistance - start) / (stars[next].distance - start));
  const slideConst = 1 - (next - 1 + offset) / (stars.length - 1);

  let cursor = 0, previous = 0;
  function advance(distance) {
    const cutoff = previous + 0.33 * (distance - previous);
    while (cursor < bars.length && bars[cursor].distance <= cutoff) cursor++;
    previous = distance;
    return cursor;
  }
  const queue = [];
  for (let i = 1; i < nodes.length; i++) {
    const a = nodes[i - 1], b = nodes[i];
    const span = b.distance - a.distance;
    const areas = crossing(a.sensor, b.sensor);
    for (let j = 0; j < areas.length; j++) {
      const [push, release, sensors] = areas[j];
      const final = i === nodes.length - 1 && j === areas.length - 1;
      const on = Math.max(2, advance(a.distance + span * push));
      const finish = Math.min(bars.length - 4, advance(final ? judgeDistance : a.distance + span * release));
      queue.push({ sensors, on, finish, skippable: true, last: false });
    }
  }
  const count = bars.length + 2 + Number(Boolean(path.conditional || path.roundedEnd));
  queue.push({ sensors: [nodes.at(-1).sensor], on: count, finish: count, skippable: true, last: true });
  if (queue.length <= 3) queue[queue.length - 2].skippable = false;
  return { queues: [queue], slideConst };
}
