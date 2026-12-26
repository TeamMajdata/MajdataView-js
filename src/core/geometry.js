import paths from './generated/paths.json' with { type: 'json' };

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
// WiFi still uses a prefab. Work in the disc's own pixels (clockwise, y down).
const radius = 480;
const spacing = (2 * Math.PI * radius) / 64;
const middleRadius = radius * Math.sin(Math.PI / 8);
const sideRadius = radius * Math.cos(Math.PI / 8) / 2;
const origin = { x: 0, y: 0 };
const wrap = (lane) => (lane + 7) % 8 + 1;
const upper = (lane) => [7, 8, 1, 2].includes(lane);
const polar = (center, r, angle) => ({ x: center.x + r * Math.cos(angle), y: center.y + r * Math.sin(angle) });

function line(a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  return { a, b, length: Math.hypot(dx, dy), direction: Math.atan2(dy, dx) };
}

function arc(center, r, angle, sweep) {
  return { center, r, angle, sweep, length: r * Math.abs(sweep) };
}

// Sample by path distance. The skin's unrotated arrow points to the left.
export function slidePoint(part, distance) {
  const t = distance / part.length;
  if (part.center) {
    const angle = part.angle + t * part.sweep;
    const direction = angle + Math.sign(part.sweep) * Math.PI / 2;
    return { ...polar(part.center, part.r, angle), angle: direction - Math.PI };
  }
  const { a, b } = part;
  return { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y), angle: part.direction - Math.PI };
}

// p/q and pp/qq consist of two tangents and a circular arc. When the tangent
// points coincide the path makes a whole turn (notably 5q8 and 8p5).
function loop(a, b, center, r, sign, extraTurn) {
  const tangent = (p, side) => {
    const dx = p.x - center.x, dy = p.y - center.y;
    return Math.atan2(dy, dx) + side * Math.acos(r / Math.hypot(dx, dy));
  };
  const enter = tangent(a, sign), leave = tangent(b, -sign);
  const turn = 2 * Math.PI;
  const delta = ((leave - enter) * sign + 2 * turn) % turn;
  const sweep = delta < 0.002 || turn - delta < 0.002 ? turn : delta;
  return [
    line(a, polar(center, r, enter)),
    arc(center, r, enter, sign * (sweep + (extraTurn ? turn : 0))),
    line(polar(center, r, leave), b),
  ];
}

function pathParts(start, mark, end, via) {
  const a = lanePoint(start), b = lanePoint(end);
  const diff = (end - start + 8) % 8;
  switch (mark) {
    case '-':
      if (diff < 2 || diff > 6) break;
      return { code: '', parts: [line(a, b)] };
    case 'v':
      if (diff === 4) break;
      return { code: 'C', parts: [line(a, origin), line(origin, b)] };
    case 'V': {
      const turn = (via - start + 8) % 8;
      if (!(turn === 2 && diff >= 4 || turn === 6 && diff >= 1 && diff <= 4)) break;
      const p = lanePoint(via);
      return { code: 'A' + via, parts: [line(a, p), line(p, b)] };
    }
    case 's':
    case 'z': {
      if (diff !== 4) break;
      const delta = mark === 's' ? -2 : 2;
      const i = wrap(start + delta), j = wrap(start - delta);
      // The slide's B nodes lie inside the touch notes.
      const r = radius * Math.tan(Math.PI / 8);
      const p = lanePoint(i, r), q = lanePoint(j, r);
      return { code: 'B' + i + 'B' + j, parts: [line(a, p), line(p, q), line(q, b)] };
    }
    case 'p':
    case 'q':
    case 'pp':
    case 'qq': {
      const ccw = mark[0] === 'p';
      const side = mark.length === 2;
      const circle = side ? wrap(start + (ccw ? 2 : -1)) : 0;
      const center = side ? lanePoint(circle - 0.5, sideRadius) : origin;
      const extra = side && (ccw ? [3, 4] : [4, 5]).includes(diff);
      const code = ((ccw ? 'P' : 'Q') + circle).repeat(extra ? 2 : 1);
      return { code, parts: loop(a, b, center, side ? sideRadius : middleRadius, ccw ? -1 : 1, extra) };
    }
    case '<':
    case '>':
    case '^': {
      if (mark === '^' && (diff === 0 || diff === 4)) break;
      const cw = mark === '^' ? diff < 4 : (mark === '>') === upper(start);
      const sweep = (cw ? diff || 8 : diff - 8) * eighth;
      return { code: cw ? 'Q9' : 'P9', parts: [arc(origin, radius, laneAngle(start) - Math.PI / 2, sweep)] };
    }
  }
  throw Error('Invalid slide ' + start + mark + (via ?? '') + end);
}

function regularShape(start, mark, end, via) {
  const { code, parts } = pathParts(start, mark, end, via);
  const length = parts.reduce((sum, part) => sum + part.length, 0);
  const first = { ...slidePoint(parts[0], 0), distance: 0 };
  const tail = parts.at(-1);
  const last = { ...slidePoint(tail, tail.length), distance: length };
  const bars = [];
  let index = 0, offset = 0;
  // A rounding error at the end of an arc must never introduce a joint arrow.
  for (let distance = spacing; distance < length - 0.01; distance += spacing) {
    while (distance > offset + parts[index].length) offset += parts[index++].length;
    const part = parts[index];
    const p = slidePoint(part, distance - offset);
    if (part.center) {
      // SlideDataBuilder orients curved arrows along the preceding chord.
      const prev = bars.at(-1) ?? first;
      p.angle = Math.atan2(p.y - prev.y, p.x - prev.x) - Math.PI;
    }
    bars.push({ ...p, distance });
  }
  // Only a non-final segment keeps the arrow within half a step of its end.
  const conditional = length - bars.at(-1).distance <= spacing / 2 ? bars.pop() : null;
  const justRight = tail.center ? tail.sweep > 0 : end <= 4;
  // ExtendSlideHelper places SlideOK by the final tangent or at radius 462.
  const just = tail.center
    ? { ...polar(origin, 462, (end - (justRight ? 3 : 2)) * eighth), angle: (end - (justRight ? 9 : 8)) * eighth }
    : { ...polar(last, 205, last.angle), angle: last.angle + (justRight ? Math.PI : 0) };
  return {
    code: start + code + 'K' + end, parts, length, bars, conditional,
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
  const key = [start, mark, end, via].join(':');
  if (!cache.has(key)) cache.set(key, mark === 'w' ? wifiShape(start, end) : regularShape(start, mark, end, via));
  return cache.get(key);
}
