import paths from './generated/paths.json' with { type: 'json' };
import { slideCode } from './slideCode.js';

const eighth = Math.PI / 4;
export const clamp = (value, min = 0, max = 1) => Math.min(max, Math.max(min, value));
export const laneAngle = (lane) => (lane - 0.5) * eighth;
export function lanePoint(lane, radius = 480) {
  const angle = laneAngle(lane);
  return { x: Math.sin(angle) * radius, y: -Math.cos(angle) * radius };
}
export function sensorPoint(area, lane) {
  const radii = { A: 400, B: 220, C: 0, D: 410, E: 310 };
  return lanePoint(area === 'D' || area === 'E' ? lane - 0.5 : lane, radii[area]);
}

// NoteLoader translates Simai to a parametric path in the Game scene. Only
// WiFi still uses a prefab. Calculate arc lengths in Game's 4.8-unit disc
// so that rounding at transitions does not move an arrow by a whole step.
const radius = 4.8;
const spacing = radius * Math.PI / 32;
const verticalLimit = Math.sin(Math.PI / 8);
const middleRadius = radius * Math.cos(3 * Math.PI / 8);
const sideRatio = Math.cos(Math.PI / 8) / 2;
const sideRadius = radius * sideRatio;
const origin = { x: 0, y: 0 };
const upper = (lane) => [7, 8, 1, 2].includes(lane);
const pixels = ({ x, y, angle }) => ({ x: x * 100, y: y * 100, angle });
const polar = (center, r, angle) => ({ x: center.x + r * Math.cos(angle), y: center.y + r * Math.sin(angle) });
const node = (id, r = radius) => polar(origin, r, Math.PI * (id / 4 - 5 / 8));

function line(a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  return { a, b, length: Math.hypot(dx, dy), direction: Math.atan2(dy, dx) };
}

function arc(center, r, angle, sweep) {
  return { center, r, angle, sweep, length: r * Math.abs(sweep) };
}

// Sample by path distance. The skin's unrotated arrow points to the left.
export function slidePoint(part, distance) {
  return pixels(sample(part, distance / part.length));
}

function sample(part, t) {
  if (part.center) {
    const angle = part.angle + t * part.sweep;
    const direction = angle + Math.sign(part.sweep) * Math.PI / 2;
    // Resolve nearly vertical vectors against the vertical axis. On a
    // U-turn two adjacent samples can describe the same point to float
    // precision, so a last-bit difference can change the chord direction.
    const x = Math.cos(angle);
    const y = Math.abs(x) < verticalLimit ? Math.cos(angle - Math.PI / 2) : Math.sin(angle);
    return { x: part.center.x + part.r * x, y: part.center.y + part.r * y, angle: direction - Math.PI };
  }
  const { a, b } = part;
  return { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y), angle: part.direction - Math.PI };
}

function phase(p, center, innerRadius = 0) {
  const x = p.x - center.x, y = p.y - center.y;
  // At a transfer into the outer ring the circle centres are one key
  // apart. Resolve near-diagonal directions relative to 45 degrees so the
  // last smooth step lands on the same side of the joint as in Game.
  const ax = Math.abs(x), ay = Math.abs(y);
  if (innerRadius && x > 2 * ay) return Math.asin(y / innerRadius);
  if (center !== origin && ax * 2 > ay && ay * 2 > ax) {
    const offset = Math.atan(2 * ay / (ay + ax) - 1);
    return Math.sign(y) * (x >= 0 ? eighth + offset : 3 * eighth - offset);
  }
  // Keep the sign of zero for a horizontal chord through C. Unity's
  // coordinate system has the opposite y direction.
  if (x >= 0 || center !== origin) return -Math.atan2(center.y - p.y, x);
  // Reduce left-side ring angles against their nearest axis. A last-bit
  // difference at an exact key changes whether a force-aligned joint has an arrow.
  if (Math.abs(y) > Math.abs(x)) return Math.sign(y) * (Math.PI / 2 - Math.atan(x / Math.abs(y)));
  return Math.atan(y / x) + (y < 0 ? -Math.PI : Math.PI);
}
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const turn = 2 * Math.PI;
// Preserve both endpoints of the principal interval, as IEEERemainder does.
const wrapAngle = (angle) => Math.abs(angle) <= Math.PI ? angle : angle - turn * Math.round(angle / turn);

function circle(id, sign) {
  const center = id === 0 || id === 9 ? origin : polar(origin, sideRadius, Math.PI * (id / 4 - 3 / 4));
  const r = id === 0 ? middleRadius : id === 9 ? radius : sideRadius;
  return { id, sign, center, r };
}

// Cut into a circle along the tangent following its travel direction, or
// leave it along the reverse tangent. Nodes already on the circle need no line.
function tangent(p, orbit, sign) {
  const d = distance(p, orbit.center);
  if (Math.abs(d - orbit.r) < 0.1) return null;
  if (d < orbit.r) throw Error('Slide Code node inside orbit ' + orbit.id);
  // Use the half-angle to avoid subtracting two nearly equal squares.
  const cos = orbit.r / d;
  const delta = 2 * Math.atan2(Math.sqrt(1 - cos), Math.sqrt(1 + cos));
  const angle = p.x >= orbit.center.x
    ? -Math.atan2(orbit.center.y - p.y, p.x - orbit.center.x)
    : phase(p, orbit.center);
  return wrapAngle(angle + sign * delta);
}

// At the left edge, reduce the sine around ±π, retaining the low part
// lost when π is represented as a double. It matters when a later transfer
// adjusts the step to end exactly at the next arc.
function tangentPoint({ center, r }, angle) {
  if (Math.abs(angle) < 3 * eighth) return polar(center, r, angle);
  const d = Math.PI - Math.abs(angle);
  const sine = Math.sign(angle) * (Math.sin(d) + Math.cos(d) * Math.sin(Math.PI));
  return { x: center.x + r * Math.cos(angle), y: center.y + r * sine };
}

// The transfer circle is internally tangent to both a side circle and the
// rim. Its centre is on the radius one key beyond the side circle's centre.
const rimGap = 1 - sideRatio;
const separation = (rimGap ** 2 + sideRatio ** 2 - 2 * rimGap * sideRatio * Math.cos(eighth)) /
  (2 * rimGap - 2 * sideRatio * Math.cos(eighth));
const transferDistance = radius - radius * (sideRatio + separation);
const transferAngle = Math.acos((separation ** 2 + sideRatio ** 2 - (rimGap - separation) ** 2) /
  (2 * sideRatio * separation));

function pathParts(code) {
  const parts = [];
  let point = node(Number(code[0]));
  let orbit = null;
  function lineTo(target) {
    if (distance(point, target) < 0.000001) return;
    parts.push(line(point, target));
    point = target;
  }
  function arcTo(circle, end, skipZero = false) {
    const { center, sign } = circle;
    const r = distance(point, center);
    let start = phase(point, center, circle.id < 9 ? r : 0);
    end = wrapAngle(end);
    const delta = end - start;
    // Equal tangent points normally imply one full loop, e.g. 5q8 or 8p5.
    if (Math.abs(wrapAngle(delta)) < 0.002) {
      if (skipZero) return;
      end = start + sign * turn;
    } else if (sign * delta < 0) start -= sign * turn;
    const sweep = end - start;
    parts.push(arc(center, r, start, sweep));
    point = polar(center, r, start + sweep);
  }
  function transfer(a, b) {
    if (a.sign !== b.sign) throw Error('Slide Code orbit direction mismatch');
    if (a.id === b.id) {
      // A full revolution leaves the original tangent point untouched.
      parts.push(arc(a.center, distance(point, a.center), phase(point, a.center), a.sign * turn));
    } else if (a.id === 9 || b.id === 9) {
      const out = b.id === 9;
      const side = out ? a : b;
      if (side.id === 0) throw Error('Cannot transfer between orbits 0 and 9');
      const base = Math.PI * (side.id / 4 - 3 / 4);
      const direction = out ? side.sign : -side.sign;
      const outerAngle = base + direction * eighth;
      const center = polar(origin, transferDistance, outerAngle);
      const innerAngle = base - direction * transferAngle;
      arcTo(a, out ? innerAngle : outerAngle, !out);
      arcTo({ center, sign: side.sign }, out ? outerAngle : innerAngle);
      if (out) parts.at(-1).smoothAlign = true;
    } else {
      // External common tangent between two side circles or one and the centre.
      const dx = b.center.x - a.center.x, dy = b.center.y - a.center.y;
      const diff = distance(point, a.center) - b.r;
      let angle;
      if (Math.abs(diff) < 0.0001) {
        angle = Math.atan2(-a.sign * dx, a.sign * dy);
      } else {
        const sign = diff > 0 ? -1 : 1;
        const cos = Math.abs(diff) / Math.hypot(dx, dy);
        const start = Math.atan2(-sign * dy, -sign * dx);
        angle = wrapAngle(start + a.sign * sign * Math.acos(cos));
      }
      arcTo(a, angle);
      lineTo(polar(b.center, b.r, angle));
    }
  }
  for (let i = 1; i < code.length; i++) {
    const command = code[i];
    const id = command === 'C' ? 0 : Number(code[++i]);
    if (command === 'P' || command === 'Q') {
      const next = circle(id, command === 'P' ? -1 : 1);
      if (orbit) transfer(orbit, next);
      else {
        const angle = tangent(point, next, next.sign);
        if (angle !== null) lineTo(tangentPoint(next, angle));
        else if (id === 9 && parts.length) parts.at(-1).forceAlign = true;
      }
      orbit = next;
    } else {
      // B nodes lie inside the touch notes. K is a final A node.
      const target = command === 'C' ? origin : node(id, command === 'B' ? middleRadius / Math.cos(Math.PI / 8) : radius);
      if (orbit) {
        const angle = tangent(target, { ...orbit, r: distance(point, orbit.center) }, -orbit.sign);
        arcTo(orbit, angle ?? phase(target, orbit.center));
        orbit = null;
        // An arc ending on the rim goes straight into the next part.
        // Replacing its computed endpoint by an ideal node changes its radius.
        if (angle === null) continue;
      }
      lineTo(target);
    }
  }
  if (!parts.length) throw Error('Empty Slide Code path ' + code);
  return parts;
}

function regularShape(code, end) {
  const parts = pathParts(code);
  const length = parts.reduce((sum, part) => sum + part.length, 0);
  if (!(length > 0) || !Number.isFinite(length)) throw Error('Invalid slide length ' + code);
  let prev = sample(parts[0], 0);
  const first = { ...pixels(prev), distance: 0 };
  const tail = parts.at(-1);
  const last = { ...slidePoint(tail, tail.length), distance: length * 100 };
  const bars = [];
  let index = 0, offset = 0, roundedEnd = false;
  // ParametricSlidePath first normalizes against the entire path, then
  // converts the fraction into the local parameter of each part.
  let accumulated = 0;
  const fractions = parts.map((part) => (accumulated += part.length) / length);
  let stepIndex = 0, boundary = parts[0].length, step = spacing;
  for (let distance = 0; ; ) {
    let next = distance + step;
    if (stepIndex + 1 < parts.length && next >= boundary) {
      const current = parts[stepIndex], following = parts[++stepIndex];
      step = spacing;
      // Re-entering the judgment circle starts the spacing at the join.
      // A transfer arc instead adjusts the step to land on the join.
      if (following.smoothAlign) {
        const gap = boundary + following.length - distance;
        step = gap / Math.round(gap / spacing);
        next = distance + step;
      }
      if (current.forceAlign) next = boundary + step;
      boundary += following.length;
    }
    if (!(next > distance)) throw Error('Invalid arrow spacing ' + code);
    distance = next;
    if (distance >= length - 0.0001) {
      // A generated point rounding just short of the end counts towards
      // the raw judge table. It never creates an arrow or a star pose.
      roundedEnd = distance < length;
      break;
    }
    const t = distance / length;
    while (t > fractions[index]) offset = fractions[index++];
    const part = parts[index];
    const p = sample(part, (t - offset) / (fractions[index] - offset));
    if (part.center) {
      // SlideDataBuilder orients curved arrows along the preceding chord.
      p.angle = Math.atan2(p.y - prev.y, p.x - prev.x) - Math.PI;
    }
    bars.push({ ...pixels(p), distance: distance * 100 });
    prev = p;
  }
  // Only a non-final segment keeps the arrow within half a step of its end.
  if (!bars.length) throw Error('Slide path is too short ' + code);
  const gap = length - bars.at(-1).distance / 100;
  const conditional = gap <= spacing / 2 ? bars.pop() : null;
  const justRight = tail.center ? tail.sweep > 0 : end <= 4;
  // ExtendSlideHelper places SlideOK by the final tangent or at radius 462.
  const just = tail.center
    ? { ...polar(origin, 462, (end - (justRight ? 3 : 2)) * eighth), angle: (end - (justRight ? 9 : 8)) * eighth }
    : { ...polar(last, 205, last.angle), angle: last.angle + (justRight ? Math.PI : 0) };
  return {
    code, parts, length: length * 100, bars, conditional, roundedEnd,
    start: first, end: last, stars: [first, ...bars, last], ends: [],
    just, justRight, justStyle: (tail.center ? 'curv_' : 'str_') + (justRight ? 'r' : 'l'), wifi: false,
  };
}

function wifiShape(start, end) {
  if ((end - start + 8) % 8 !== 4) throw Error('Invalid end lane for w');
  const rotation = (start - 1) * eighth;
  const cos = Math.cos(rotation), sin = Math.sin(rotation);
  function transform([x, y, angle, sx = 1, sy = 1]) {
    return { x: cos * x - sin * y, y: sin * x + cos * y, angle: rotation + angle, sx, sy };
  }
  const bars = paths.Slide_Wifi.bars.map(transform);
  const just = transform(paths.Slide_Wifi.just);
  const justRight = upper(end);
  if (!justRight) just.angle += Math.PI;
  const ends = [end - 1, end, end + 1].map((lane, i) => ({
    ...lanePoint(lane), angle: rotation + Math.PI + i * Math.PI / 8,
  }));
  return {
    code: 'wifi', bars, start: lanePoint(start), end: lanePoint(end), stars: [], ends,
    just, justRight, justStyle: justRight ? 'wifi_u' : 'wifi_d', wifi: true,
  };
}

const cache = new Map();
export function slideShape(start, mark, end, via) {
  const key = mark === 'w' ? start + 'w' + end : slideCode(start, mark, end, via);
  // There are infinitely many custom codes. Only cache the bounded set of
  // standard Simai shapes globally, so editing a chart cannot leak paths.
  if (mark.endsWith('K')) return regularShape(key, end);
  if (!cache.has(key)) cache.set(key, mark === 'w' ? wifiShape(start, end) : regularShape(key, end));
  return cache.get(key);
}
