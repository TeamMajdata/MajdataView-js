// SlideDataBuilder compares each accumulated step to an arc boundary. One
// ulp can move the next arrow by a full step, or reverse a nearly zero chord.
// Keep the same double-precision operations across JS engines. These helpers
// only cover Game's bounded angles, coordinates and positive tangent ratios.

// Error of a * b using Dekker's split. Recover the low bits of the product
// and sum before rounding the multiply-add, as on ARM64.
function productError(a, b, product = a * b) {
  const x = 134217729 * a, y = 134217729 * b;
  const ah = x - (x - a), al = a - ah;
  const bh = y - (y - b), bl = b - bh;
  return ((ah * bh - product) + ah * bl + al * bh) + al * bl;
}

function fma(a, b, c) {
  const p = a * b, sum = p + c;
  const error = Math.abs(p) >= Math.abs(c) ? (p - sum) + c : (c - sum) + p;
  return sum + (productError(a, b, p) + error);
}

// System.Numerics.Complex.Magnitude scales by the larger component.
export function magnitude(x, y) {
  const a = Math.abs(x), b = Math.abs(y), m = Math.max(a, b);
  if (!m) return 0;
  const q = Math.min(a, b) / m;
  return m * Math.sqrt(1 + q * q);
}

const halfPi = Math.PI / 2, halfPiLow = 6.123233995736766e-17;

// Split atan(1/2), atan(1/4), atan(1/8) into high and low parts. Rotating
// by these angles leaves a slope below 1/8 for the short atan expansion.
const rotations = [
  [1 / 2, 0.4636476090008061, 2.2698777452961687e-17],
  [1 / 4, 0.24497866312686414, 1.0698755618734451e-17],
  [1 / 8, 0.12435499454676144, -3.1253241424539383e-18],
];

export function slideAtan2(y, x) {
  if (!x || !y) return Math.atan2(y, x);
  const ax = Math.abs(x), ay = Math.abs(y), vertical = ay > ax;
  const quadrant = vertical ? 1 : x < 0 ? 2 : 0;
  const sign = vertical === (x < 0) ? 1 : -1;
  let angle = quadrant * halfPi, tail = quadrant * halfPiLow;
  let n = Math.min(ax, ay), d = Math.max(ax, ay), error = 0;
  for (const [k, turn, low] of rotations) {
    if (n < k * d) continue;
    const next = d + k * n;
    error += (d - next) + k * n;
    n -= k * d;
    d = next;
    const a = angle + sign * turn;
    tail += (angle - a) + sign * turn + sign * low;
    angle = a;
  }
  const t = n / d, q = t * t;
  const correction = ((n - t * d) - productError(t, d) - t * error) / d;
  let p = 1 / 21;
  for (let i = 19; i >= 3; i -= 2) p = 1 / i - q * p;
  const result = angle + sign * t;
  tail += (angle - result) + sign * t + sign * (correction / (1 + q) - t * q * p);
  return Math.sign(y) * (result + tail);
}

// acos(x) via complementary and half angles. Both keep the squared asin
// argument at or below 0.3, even for very short chords.
export function slideAcos(x) {
  const half = x >= 0.4;
  const u = half ? (1 - x) / 2 : x * x;
  const y = half ? Math.sqrt(u) : x;
  let p = 0;
  for (let k = 31; k >= 1; k--) {
    const odd = 2 * k - 1;
    p = odd * odd / (2 * k * (2 * k + 1)) * (1 + u * p);
  }
  if (!half) return halfPi - (x + x * u * p);
  if (y === 0) return 0;
  const delta = ((u - y * y) - productError(y, y)) / (2 * y * Math.sqrt(1 - u));
  return 2 * (y + (y * u * p + delta));
}

// For |z| <= π/4 approximate sin(z) = z + z³ P(z²), cos(z) = 1 + z² Q(z²).
// P is a least-squares fit to ARM64 sin over the octant, weighted in ulps.
// Q is a Chebyshev interpolation of (cos(√s) - 1) / s on [0, 0.788²].
const sine = [
  -0.1666666666666663, 0.00833333333332212, -0.00019841269829592125,
  2.7557313622600855e-6, -2.5050747993045095e-8, 1.5896245465180537e-10,
];
const cosine = [
  -0.5, 0.04166666666666664, -0.0013888888888880502, 2.4801587293482175e-5,
  -2.7557315493192924e-7, 2.087587518213091e-9, -1.1367319711128152e-11,
];

function polynomial(coefficients, x) {
  let p = coefficients.at(-1);
  for (let i = coefficients.length - 2; i >= 0; i--) p = fma(x, p, coefficients[i]);
  return p;
}

export function slideUnit(angle) {
  // Reduce to the nearest quarter turn, breaking exact ties towards even.
  const turns = angle * (2 / Math.PI);
  let k = Math.round(turns);
  if (k - turns === 0.5 && (k & 1)) k--;
  const u = angle - k * halfPi;
  const z = fma(-k, halfPiLow, u);
  const low = (u - z) - k * halfPiLow + productError(-k, halfPiLow) + k * 1.4973849048591698e-33;
  const q = z * z;
  const p = q * polynomial(sine, q);
  const s = k === 0 ? fma(z, p, z) : z + fma(z, p, low);
  const square = fma(z, z, 2 * z * low);
  const c = fma(square, polynomial(cosine, square), 1);
  switch (k & 3) {
    case 0: return { x: c, y: s };
    case 1: return { x: -s, y: c };
    case 2: return { x: -c, y: -s };
    default: return { x: s, y: -c };
  }
}
