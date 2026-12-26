import { describe, expect, it } from 'vitest';
import tables from '../../src/core/generated/slideTables.json';
import { slideTable } from '../../src/core/slideTables.js';

// Reference cases from MajdataPlay GamePlay/Utils/SlideTablesTests.
describe('Game slide judge tables', () => {
  it('preserves all 41 predefined queues and the three WiFi branches', () => {
    expect(Object.keys(tables)).toHaveLength(42);
    for (const [code, table] of Object.entries(tables)) {
      expect(slideTable(code), code).toEqual(table);
      expect(table.slideConst, code).toBeGreaterThan(0);
      expect(table.queues, code).toHaveLength(code === 'wifi' ? 3 : 1);
      for (const queue of table.queues) {
        expect(queue[0].sensors, code).toEqual([0]);
        expect(queue.at(-1)?.last, code).toBe(true);
        let previous = -1;
        for (const area of queue) {
          expect(area.finish, code).toBeGreaterThanOrEqual(area.on);
          expect(area.on, code).toBeGreaterThan(previous);
          previous = area.on;
        }
      }
    }
  });

  it('keeps the mandatory head of a short curve and alternatives on a straight line', () => {
    expect(slideTable('1Q9K2')).toEqual({
      slideConst: 0.465,
      queues: [[
        { sensors: [0], on: 0, finish: 3, skippable: false, last: false },
        { sensors: [1], on: 5, finish: 7, skippable: true, last: true },
      ]],
    });
    expect(slideTable('8K2')?.queues[0][1]).toEqual({
      sensors: [0, 8], on: 6, finish: 9, skippable: false, last: false,
    });
  });

  it('mirrors about A1 before rotating, including side orbits and repeated commands', () => {
    const circle = slideTable('3P9K5')!;
    expect(circle.slideConst).toBe(0.078);
    expect(circle.queues[0].flatMap((a) => a.sensors)).toEqual([2, 1, 0, 7, 6, 5, 4]);
    expect(slideTable('1P33K4')).toEqual(tables['1P3P3K4']);
    expect(slideTable('8Q77K5')?.queues[0].flatMap((a) => a.sensors))
      .toEqual([7, 15, 16, 12, 5, 6, 15, 16, 12, 4]);
    expect(slideTable('1B37K5')?.queues[0].flatMap((a) => a.sensors))
      .toEqual([0, 9, 10, 16, 14, 13, 4]);
  });

  it('rotates WiFi alternatives without rotating C or mutating the source', () => {
    const wifi = slideTable('wifi', 3)!;
    expect(wifi.slideConst).toBe(0.16287);
    expect(wifi.queues.map((queue) => queue.map((a) => a.sensors))).toEqual([
      [[2], [9], [8], [7, 24]],
      [[2], [10], [16], [6, 14]],
      [[2], [11], [12], [5, 23]],
    ]);
    expect(slideTable('wifi', 1)?.queues[0][3].sensors).toEqual([5, 22]);
  });

  it('defers custom shapes to the generated judge queue', () => {
    expect(slideTable('1B46K1')).toBeNull();
    expect(slideTable('1A4Q0K7')).toBeNull();
  });
});
