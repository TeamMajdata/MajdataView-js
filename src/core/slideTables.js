import tables from './generated/slideTables.json' with { type: 'json' };

// SlideCodeShape rotates side circles with their D sectors, leaving the centre
// circle (0) and the outer ring (9) alone. Mirroring about A1 swaps P and Q.
function mirror(code) {
  return code.replace(/([ABKPQ])(\d)/g, (_, command, key) => {
    const orbit = command === 'P' || command === 'Q';
    if (orbit) command = command === 'P' ? 'Q' : 'P';
    if (key === '0' || key === '9') return command + key;
    return command + (((orbit ? 10 : 9) - Number(key)) % 8 + 1);
  });
}

function transformSensor(sensor, rotation, mirrored) {
  if (sensor === 16) return sensor; // C
  const group = sensor < 8 ? 0 : sensor < 16 ? 8 : sensor < 25 ? 17 : 25;
  let index = sensor - group;
  // D and E straddle the A1 axis, so D1 mirrors to D2, while A1 stays put.
  if (mirrored) index = (group >= 17 ? 1 : 0) - index;
  return group + ((index + rotation + 8) % 8);
}

/**
 * Prefer Play's predefined queues over generated geometry. A connected path
 * can also match a known shape, e.g. 1-7-5 draws the same turn as 1V75.
 * @returns {typeof tables.wifi | null}
 */
export function slideTable(code, start = code === 'wifi' ? 1 : Number(code[0])) {
  const rotation = start - 1;
  const normalized = code
    .replace(/([ABPQ])(\d)(\d)/g, '$1$2$1$3')
    .replace(/[1-8]/g, (key) => String(((Number(key) - 1 - rotation + 8) % 8) + 1));
  const mirrored = !Object.hasOwn(tables, normalized);
  const key = mirrored ? mirror(normalized) : normalized;
  if (!Object.hasOwn(tables, key)) return null;
  const { queues, slideConst } = tables[key];
  return {
    slideConst,
    queues: queues.map((queue) => queue.map((area) => ({
      ...area,
      sensors: area.sensors.map((sensor) => transformSensor(sensor, rotation, mirrored)),
    }))),
  };
}
