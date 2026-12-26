import { describe, expect, it } from 'vitest';
import paths from '../../src/core/generated/paths.json';
import { lanePoint, sensorPoint, slideShape } from '../../src/core/geometry.js';
import { slidePath } from '../../src/core/slidePath.js';

type Bar = { x: number; y: number; angle: number };
type Area = { sensors: number[]; on: number; finish: number; skippable: boolean };

describe('Game disc coordinates', () => {
  it('places sensor hits at the NoteHelper radius, offset by half a key for D/E', () => {
    expect(sensorPoint('A', 2)).toEqual(lanePoint(2, 400));
    expect(sensorPoint('B', 2)).toEqual(lanePoint(2, 220));
    expect(sensorPoint('D', 2)).toEqual(lanePoint(1.5, 410));
    expect(sensorPoint('E', 2)).toEqual(lanePoint(1.5, 310));
    expect(sensorPoint('C', 8).x).toBeCloseTo(0);
  });
});

describe('Game slide geometry', () => {
  // Visible arrow counts from Game's ExtendSlideHelper (72f365c26).
  // Columns are clockwise key offsets 0..7, with zero denoting invalid shapes.
  const counts = {
    '-': [0, 0, 13, 18, 19, 18, 13, 0],
    v: [19, 19, 19, 19, 0, 19, 19, 19],
    '<': [63, 55, 47, 39, 31, 23, 15, 7],
    '>': [63, 7, 15, 23, 31, 39, 47, 55],
    '^': [0, 7, 15, 23, 0, 23, 15, 7],
    s: [0, 0, 0, 0, 29, 0, 0, 0],
    z: [0, 0, 0, 0, 29, 0, 0, 0],
    p: [33, 30, 27, 24, 21, 42, 39, 36],
    q: [33, 36, 39, 42, 21, 24, 27, 30],
    pp: [35, 28, 21, 49, 49, 48, 46, 41],
    qq: [35, 41, 46, 48, 49, 49, 21, 28],
    V3: [0, 0, 0, 0, 28, 32, 34, 32],
    V7: [0, 32, 34, 32, 28, 0, 0, 0],
  };
  it.each(Object.entries(counts))('matches every start and end lane of shape %s', (family, expected) => {
    for (let start = 1; start <= 8; start++) {
      const via = family[0] === 'V' ? (start + Number(family[1]) - 2) % 8 + 1 : undefined;
      let mark = via ? 'V' : family;
      if (start >= 3 && start <= 6) {
        if (mark === '<') mark = '>';
        else if (mark === '>') mark = '<';
      }
      for (const [diff, count] of expected.entries()) {
        const end = (start - 1 + diff) % 8 + 1;
        const id = start + mark + (via ?? '') + end;
        if (!count) {
          expect(() => slideShape(start, mark, end, via), id).toThrow();
          continue;
        }
        const shape = slideShape(start, mark, end, via);
        expect(shape.bars, id).toHaveLength(count);
        expect(shape.bars.every((p: Bar) => [p.x, p.y, p.angle].every(Number.isFinite)), id).toBe(true);
        expect(shape.end.x, id).toBeCloseTo(lanePoint(end).x, 6);
        expect(shape.end.y, id).toBeCloseTo(lanePoint(end).y, 6);
      }
    }
  });

  // Game's ExtendSlideDrop hides the 20th arrow for a standalone 1v1 (17.52px
  // before the end). The old prefab in the slide test scene keeps that arrow.
  it('supports the same-lane V (1v1) on every lane', () => {
    for (let lane = 1; lane <= 8; lane += 1) {
      const shape = slideShape(lane, 'v', lane);
      expect(shape.bars, `${lane}v${lane}`).toHaveLength(19);
      const start = lanePoint(lane);
      const first = shape.bars[0];
      const last = shape.bars[shape.bars.length - 1];
      // 第一根和最后一根都在同一条线上（出去再回来），中间要经过圆心附近
      expect(Math.hypot(first.x - start.x, first.y - start.y), `${lane}v${lane} first`).toBeLessThan(80);
      expect(Math.hypot(last.x - start.x, last.y - start.y), `${lane}v${lane} last`).toBeLessThan(80);
      const closest = Math.min(...shape.bars.map((bar: Bar) => Math.hypot(bar.x, bar.y)));
      expect(closest, `${lane}v${lane} through the centre`).toBeLessThan(40);
    }
  });

  it('keeps the wifi shape special', () => {
    const shape = slideShape(1, 'w', 5);
    expect(shape.wifi).toBe(true);
    expect(paths.Slide_Wifi.bars).toHaveLength(11);
    expect(shape.bars[0]).toMatchObject({ x: 157.8, y: -389.4, sx: -1, sy: 1 });
    expect(shape.just).toMatchObject({ x: -161, y: 387 });
    expect(shape.just.angle).toBeCloseTo(-2.747664 + Math.PI);
    expect(shape.ends).toHaveLength(3);
    for (const point of shape.ends) expect(Number.isFinite(point.x) && Number.isFinite(point.y)).toBe(true);
  });

  it('caches a shape by start, mark, end and via', () => {
    expect(slideShape(1, '-', 3)).toBe(slideShape(1, '-', 3));
    expect(slideShape(1, '-', 3)).not.toBe(slideShape(1, '-', 5));
  });

  // Middle visible arrow and SlideOK from ExtendSlideHelper (72f365c26),
  // converted from Unity units/degrees to pixels/radians with y down.
  it.each([
    ['1-3', 13, 309.922767, -138.704598, -1.963495, 365.012074, -5.707256, 1.178097, 'str_r'],
    ['1p6', 42, 140.816367, 117.949355, -3.88686, -298.505282, 38.731158, -0.785398, 'str_l'],
    ['1q8', 30, -21.93111, 182.374132, -0.008593, -183.688045, -238.462186, -4.712389, 'str_l'],
    ['1pp4', 49, 443.459558, 1.075519, -4.601275, 97.129709, 257.632542, 1.134886, 'str_r'],
    ['1qq6', 49, -314.333773, -312.812757, -4.038105, -250.854802, 113.492644, -0.349488, 'str_l'],
    ['1V74', 32, -356.994605, -97.220474, -2.356194, 38.731158, 298.505282, 0.785398, 'str_r'],
    ['1s5', 29, -10.636088, -4.405612, -2.748894, -38.731158, 298.505282, -0.785398, 'str_l'],
    ['4z8', 29, -10.636088, 4.405612, -3.534292, -38.731158, -298.505282, -5.497787, 'str_l'],
    ['1>2', 7, 339.411259, -339.411259, -2.405282, 326.683331, -326.683331, -5.497787, 'curv_r'],
    ['2<1', 7, 339.411259, -339.411259, -5.4487, 326.683331, -326.683331, -5.497787, 'curv_l'],
  ] as const)('places the arrows and result of %s', (id, count, x, y, angle, jx, jy, ja, style) => {
    const turn = id[1] === 'V';
    const shape = slideShape(Number(id[0]), turn ? 'V' : id.slice(1, -1), Number(id.at(-1)), turn ? Number(id[2]) : undefined);
    expect(shape.bars).toHaveLength(count);
    expect(shape.stars).toHaveLength(count + 2);
    const bar = shape.bars[Math.floor(count / 2)];
    expect(bar.x).toBeCloseTo(x, 3);
    expect(bar.y).toBeCloseTo(y, 3);
    expect(bar.angle).toBeCloseTo(angle, 5);
    expect(shape.just.x).toBeCloseTo(jx, 3);
    expect(shape.just.y).toBeCloseTo(jy, 3);
    expect(shape.just.angle).toBeCloseTo(ja, 5);
    expect(shape.justStyle).toBe(style);
  });

  it('leaves a gap at each arc joint while the star still visits the joint', () => {
    for (let i = 1; i <= 8; i++) {
      const j = i % 8 + 1, k = j % 8 + 1;
      const path = slidePath(i, [{ shape: slideShape(i, '^', j) }, { shape: slideShape(j, '^', k) }]);
      expect(path.bars).toHaveLength(14);
      expect(path.stars).toHaveLength(17);
      expect(path.stars[8].x).toBeCloseTo(lanePoint(j).x);
      expect(path.stars[8].y).toBeCloseTo(lanePoint(j).y);
      expect(path.bars[7].distance - path.bars[6].distance).toBeCloseTo(Math.PI * 30);
      expect(path.slideConst).toBeCloseTo(0.23210096);
      expect(path.queues[0].map((a: Area) => [a.sensors, a.on, a.finish, a.skippable])).toEqual([
        [[i - 1], 2, 3, true], [[j - 1], 7, 10, false], [[k - 1], 16, 16, true],
      ]);
    }
  });

  it('retains a conditional arrow before a joint but never at the end of a slide', () => {
    const first = slideShape(1, 'q', 8);
    const last = slideShape(8, '-', 4);
    const path = slidePath(1, [{ shape: first }, { shape: last }]);
    expect(path.bars).toHaveLength(50);
    expect(path.bars[30]).toEqual(first.conditional);
    expect(path.stars).toHaveLength(53);
    expect(path.slideConst).toBeCloseTo(0.05773562, 7);
    expect(path.queues[0].map((a: Area) => a.finish)).toEqual([4, 9, 12, 15, 18, 21, 26, 34, 38, 43, 46, 53]);
    expect(first.bars).toHaveLength(30);
    expect(last.bars).toHaveLength(19);
  });

  it('rejects impossible turns, ambiguous short arcs, opposite small v and connected WiFi', () => {
    expect(() => slideShape(1, 'V', 4, 3)).toThrow();
    expect(() => slideShape(1, '^', 1)).toThrow();
    expect(() => slideShape(1, '^', 5)).toThrow();
    expect(() => slideShape(1, 'v', 5)).toThrow();
    expect(() => slidePath(1, [{ shape: slideShape(1, 'w', 5) }, { shape: slideShape(5, '-', 1) }])).toThrow('WiFi');
  });
});
