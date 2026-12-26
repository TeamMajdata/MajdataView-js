// Read the modern judge queues in Assets/Scripts/Scenes/Game/Utils/SlideTables.cs.
// The same table serves all rotations and, where appropriate, the mirrored slide.
import { readFileSync, writeFileSync } from 'node:fs';

const output = new URL('../src/core/generated/slideTables.json', import.meta.url);
const groupStarts = { A: 0, B: 8, D: 17, E: 25 };

// BuildSlideArea takes a sensor or a list of alternatives, one or two arrow
// counts, then optional isSkippable and isLast flags.
function parseArea(args) {
  const sensors = [];
  const values = args.replace(/SensorArea\.(C|[ABDE][1-8])\b/g, (_, id) => {
    sensors.push(id === 'C' ? 16 : groupStarts[id[0]] + Number(id[1]) - 1);
    return '';
  }).replace(/^(?:new|stackalloc)\s+SensorArea\[\]\s*\{[,\s]*\}/, '');
  const match = values.match(/^\s*,\s*(\d+)(?:,\s*(\d+))?(?:,\s*(true|false))?(?:,\s*(true|false))?\s*$/);
  if (!sensors.length || !match) throw Error('Unknown BuildSlideArea: ' + args);
  const [, on, finish = on, skippable, last] = match;
  return { sensors, on: Number(on), finish: Number(finish), skippable: skippable !== 'false', last: last === 'true' };
}

function parseTable(body, code) {
  const slideConst = Number(body.match(/\bConst\s*=\s*([\d.]+)f/)?.[1]);
  const queues = [];
  const names = code === 'wifi' ? ['Left', 'Center', 'Right'] : ['JudgeQueue'];
  for (const [, name, args] of body.matchAll(/\b(JudgeQueue|Left|Center|Right)\s*=|BuildSlideArea\(([^()]*)\)/g)) {
    if (name) {
      if (name !== names[queues.length]) throw Error('Unexpected queue order: ' + code);
      queues.push([]);
    } else {
      queues.at(-1).push(parseArea(args.trim()));
    }
  }
  if (!(slideConst > 0) || queues.length !== names.length ||
      queues.some((queue) => queue.length < 2 || !queue.at(-1).last) ||
      queues.flat().length !== body.match(/\bBuildSlideArea\b/g)?.length) {
    throw Error('Invalid slide table: ' + code);
  }
  return { slideConst, queues };
}

export function generateSlideTables(filename) {
  const source = readFileSync(filename, 'utf8').replace(/\/\/[^\n]*/g, '');
  const tables = {};
  for (const [body] of source.matchAll(/new StaticSlideTable\(\)\s*\{[^;]*?\bClassicConst\s*=[^}]+\}/g)) {
    const code = body.match(/\bSlideCode\s*=\s*"([^"]+)"/)?.[1];
    if (!code || tables[code]) throw Error('Missing or duplicate slide code: ' + code);
    tables[code] = parseTable(body, code);
  }
  const wifi = source.match(/\bWIFISLIDE_JUDGE_QUEUE\s*=\s*new StaticWifiTable\s*\{[^;]+\};/)?.[0];
  if (!wifi || !Object.keys(tables).length ||
      Object.keys(tables).length !== source.match(/new StaticSlideTable\(\)/g)?.length) {
    throw Error('Expected the predefined slide and WiFi tables in ' + filename);
  }
  tables.wifi = parseTable(wifi, 'wifi');
  writeFileSync(output, JSON.stringify(tables) + '\n');
}
